const Docker = require('dockerode');
const os = require('os');
const path = require('path');
const pty = require('node-pty');

// Connect to Docker Engine
let docker = null;
try {
  if (os.platform() === 'win32') {
    docker = new Docker({ socketPath: '//./pipe/docker_engine' });
  } else {
    docker = new Docker({ socketPath: '/var/run/docker.sock' });
  }
} catch (err) {
  console.warn('[Docker] Failed to initialize Dockerode client:', err.message);
}

const IMAGE_NAME = 'nexcode-env';
const DOCKERFILE_DIR = path.join(__dirname, '..');

let isDockerAvailable = false;
const activeSessionContainers = new Map();

function isLocalExecutionMode() {
  return process.env.EXECUTION_MODE === 'local' || process.env.SKIP_DOCKER === '1';
}

/**
 * Initialize Docker connectivity and ensure nexcode-env image is built
 */
async function initDocker() {
  if (isLocalExecutionMode()) {
    isDockerAvailable = false;
    console.log('[Docker] Skipped. Local compiler execution mode is active.');
    return false;
  }

  if (!docker) {
    isDockerAvailable = false;
    return false;
  }

  try {
    await docker.ping();
    isDockerAvailable = true;
    console.log('[Docker] Docker Daemon is ONLINE and responsive.');

    // Check if nexcode-env image exists
    const images = await docker.listImages();
    const hasImage = images.some(img => 
      img.RepoTags && img.RepoTags.some(tag => tag.startsWith(IMAGE_NAME))
    );

    if (hasImage) {
      console.log(`[Docker] Found existing '${IMAGE_NAME}' sandbox image.`);
    } else {
      console.log(`[Docker] Building '${IMAGE_NAME}' image from root Dockerfile...`);
      try {
        const stream = await docker.buildImage({
          context: DOCKERFILE_DIR,
          src: ['Dockerfile']
        }, { t: IMAGE_NAME });

        await new Promise((resolve, reject) => {
          docker.modem.followProgress(stream, (err, res) => {
            if (err) return reject(err);
            resolve(res);
          });
        });
        console.log(`[Docker] Successfully built '${IMAGE_NAME}' sandbox image.`);
      } catch (buildErr) {
        console.warn(`[Docker] Auto-build failed, will fallback if needed:`, buildErr.message);
      }
    }
    return true;
  } catch (err) {
    isDockerAvailable = false;
    console.warn('[Docker] Docker Daemon is OFFLINE or unreachable. Fallback PTY active.');
    return false;
  }
}

/**
 * Spawn an interactive terminal session inside nexcode-env container or fallback PTY
 */
async function spawnContainerTerminal(sessionId, socket, sessionDir) {
  // Try Docker container first if daemon is available and local execution was not requested.
  if (!isLocalExecutionMode() && isDockerAvailable && docker) {
    try {
      // Normalize path for Docker volume mounting
      let mountPath = sessionDir;
      if (os.platform() === 'win32') {
        // e.g. C:\Users\... -> /c/Users/... or standard Windows bind
        mountPath = sessionDir.replace(/\\/g, '/');
      }

      const container = await docker.createContainer({
        Image: IMAGE_NAME,
        Cmd: ['/bin/bash'],
        Tty: true,
        OpenStdin: true,
        StdinOnce: false,
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
        WorkingDir: '/workspace',
        HostConfig: {
          Binds: [`${mountPath}:/workspace`],
          Memory: 268435456, // 256 MB RAM limit
          NanoCpus: 1000000000, // 1.0 CPU limit
          AutoRemove: true
        }
      });

      // Track active container for this session
      activeSessionContainers.set(sessionId, container);

      // Attach stream
      const stream = await container.attach({
        stream: true,
        stdin: true,
        stdout: true,
        stderr: true,
        hijack: true
      });

      // Start container
      await container.start();
      console.log(`[Docker] Container ${container.id.substring(0, 12)} spawned for session ${sessionId}`);

      // Pipe container output -> socket
      stream.on('data', (chunk) => {
        socket.emit('terminal-output', chunk.toString('utf-8'));
      });

      stream.on('end', () => {
        socket.emit('terminal-output', '\r\n[Sandbox Container Session Ended]\r\n');
      });

      // Pipe socket input -> container
      const onInput = (data) => {
        try {
          stream.write(data);
        } catch (e) {
          // ignore
        }
      };
      socket.on('terminal-input', onInput);

      // Handle resize
      const onResize = ({ cols, rows }) => {
        try {
          container.resize({ w: cols, h: rows }).catch(() => {});
        } catch (e) {
          // ignore
        }
      };
      socket.on('terminal-resize', onResize);

      // Handle direct command run
      const onRunCommand = (cmd) => {
        try {
          stream.write(cmd + '\n');
        } catch (e) {
          // ignore
        }
      };
      socket.on('run-command', onRunCommand);

      // Cleanup on disconnect
      socket.on('disconnect', async () => {
        socket.off('terminal-input', onInput);
        socket.off('terminal-resize', onResize);
        socket.off('run-command', onRunCommand);

        try {
          console.log(`[Docker] Stopping container for session ${sessionId}`);
          await container.stop({ t: 1 }).catch(() => {});
        } catch (e) {
          // ignore
        }
        activeSessionContainers.delete(sessionId);
      });

      return { type: 'docker', containerId: container.id };
    } catch (dockerErr) {
      console.warn(`[Docker] Failed to spawn container (${dockerErr.message}), falling back to local PTY.`);
    }
  }

  // --- Fallback: Scoped Node-PTY Process ---
  const shell = os.platform() === 'win32' ? 'powershell.exe' : 'bash';
  const ptyProcess = pty.spawn(shell, [], {
    name: 'xterm-256color',
    cols: 80,
    rows: 24,
    cwd: sessionDir,
    env: process.env
  });

  console.log(`[PTY] Local PTY spawned for session ${sessionId} in ${sessionDir}`);

  ptyProcess.onData((data) => {
    socket.emit('terminal-output', data);
  });

  const onInput = (data) => {
    ptyProcess.write(data);
  };
  socket.on('terminal-input', onInput);

  const onResize = ({ cols, rows }) => {
    try {
      ptyProcess.resize(cols, rows);
    } catch (e) {}
  };
  socket.on('terminal-resize', onResize);

  const onRunCommand = (cmd) => {
    ptyProcess.write(cmd + '\r');
  };
  socket.on('run-command', onRunCommand);

  socket.on('disconnect', () => {
    socket.off('terminal-input', onInput);
    socket.off('terminal-resize', onResize);
    socket.off('run-command', onRunCommand);
    try {
      ptyProcess.kill();
    } catch (e) {}
  });

  return { type: 'pty', pid: ptyProcess.pid };
}

/**
 * Kill any lingering container for a session
 */
async function cleanupSessionContainers(sessionId) {
  if (activeSessionContainers.has(sessionId)) {
    const container = activeSessionContainers.get(sessionId);
    try {
      await container.stop({ t: 1 }).catch(() => {});
      await container.remove({ force: true }).catch(() => {});
      console.log(`[Docker] Cleaned up container for session: ${sessionId}`);
    } catch (err) {
      // ignore
    }
    activeSessionContainers.delete(sessionId);
  }
}

/**
 * Get Docker system status
 */
function getDockerStatus() {
  return {
    isDockerAvailable,
    executionMode: isLocalExecutionMode() ? 'local' : 'docker',
    imageName: IMAGE_NAME,
    cpuLimit: '1.0 vCPU',
    memoryLimit: '256 MB',
    timeoutLimit: '10s'
  };
}

module.exports = {
  initDocker,
  spawnContainerTerminal,
  cleanupSessionContainers,
  getDockerStatus
};
