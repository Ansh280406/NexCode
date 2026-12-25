const Docker = require('dockerode');
const os = require('os');
const path = require('path');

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

class SandboxUnavailableError extends Error {
  constructor() {
    super('The Docker sandbox is unavailable');
    this.name = 'SandboxUnavailableError';
    this.code = 'SANDBOX_UNAVAILABLE';
  }
}

/**
 * Initialize Docker connectivity and ensure nexcode-env image is built
 */
async function initDocker() {
  if (!docker) {
    isDockerAvailable = false;
    return false;
  }

  try {
    await docker.ping();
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
        throw new Error(`Unable to build '${IMAGE_NAME}': ${buildErr.message}`);
      }
    }
    isDockerAvailable = true;
    return true;
  } catch (err) {
    isDockerAvailable = false;
    console.warn(`[Docker] Sandbox unavailable: ${err.message}`);
    return false;
  }
}

/**
 * Spawn an interactive terminal session inside the nexcode-env container.
 */
async function spawnContainerTerminal(sessionId, socket, sessionDir) {
  if (!isDockerAvailable || !docker) {
    throw new SandboxUnavailableError();
  }

  let container;
  try {
    const mountPath = os.platform() === 'win32'
      ? sessionDir.replace(/\\/g, '/')
      : sessionDir;

    container = await docker.createContainer({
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
        Memory: 268435456,
        MemorySwap: 268435456,
        NanoCpus: 1000000000,
        NetworkMode: 'none',
        PidsLimit: 128,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
        AutoRemove: true
      }
    });
    activeSessionContainers.set(sessionId, container);

    const stream = await container.attach({
      stream: true,
      stdin: true,
      stdout: true,
      stderr: true,
      hijack: true
    });

    await container.start();
    console.log(`[Docker] Container ${container.id.substring(0, 12)} spawned for session ${sessionId}`);

    stream.on('data', (chunk) => {
      socket.emit('terminal-output', chunk.toString('utf-8'));
    });
    stream.on('end', () => {
      socket.emit('terminal-output', '\r\n[Sandbox Container Session Ended]\r\n');
    });

    const onInput = (data) => {
      if (typeof data === 'string' || Buffer.isBuffer(data)) stream.write(data);
    };
    const onResize = ({ cols, rows } = {}) => {
      if (Number.isInteger(cols) && Number.isInteger(rows)) {
        container.resize({ w: cols, h: rows }).catch(() => {});
      }
    };
    const onRunCommand = (command) => {
      if (typeof command === 'string') stream.write(`${command}\n`);
    };

    socket.on('terminal-input', onInput);
    socket.on('terminal-resize', onResize);
    socket.on('run-command', onRunCommand);
    socket.on('disconnect', async () => {
      socket.off('terminal-input', onInput);
      socket.off('terminal-resize', onResize);
      socket.off('run-command', onRunCommand);
      await container.stop({ t: 1 }).catch(() => {});
      activeSessionContainers.delete(sessionId);
    });

    return { type: 'docker', containerId: container.id };
  } catch (error) {
    activeSessionContainers.delete(sessionId);
    try {
      if (container) await container.remove({ force: true });
    } catch {
      // Best-effort cleanup; AutoRemove may already have removed it.
    }
    console.error(`[Docker] Failed to start sandbox for session ${sessionId}:`, error.message);
    throw new SandboxUnavailableError();
  }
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
    } catch {
      // Best-effort cleanup; the container may already be gone.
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
    executionMode: 'docker',
    imageName: IMAGE_NAME,
    cpuLimit: '1.0 vCPU',
    memoryLimit: '256 MB',
    timeoutLimit: '10s'
  };
}

module.exports = {
  SandboxUnavailableError,
  initDocker,
  spawnContainerTerminal,
  cleanupSessionContainers,
  getDockerStatus
};
