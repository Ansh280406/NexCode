const fs = require('fs');
const os = require('os');
const path = require('path');
const Docker = require('dockerode');

const EXECUTION_TIMEOUT_MS = 10000;
const DEFAULT_MAX_CODE_BYTES = 256 * 1024;
const DEFAULT_MAX_INPUT_BYTES = 64 * 1024;
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;
const DEFAULT_MAX_CONCURRENT_EXECUTIONS = 4;
const IMAGE_NAME = 'nexcode-env';

let docker = null;
try {
  if (os.platform() === 'win32') {
    docker = new Docker({ socketPath: '//./pipe/docker_engine' });
  } else {
    docker = new Docker({ socketPath: '/var/run/docker.sock' });
  }
} catch (err) {
  console.warn('[DockerService] Docker client initialization failed:', err.message);
}

let activeExecutions = 0;

class ExecutionServiceError extends Error {
  constructor(message, statusCode, code, executionTime = 0) {
    super(message);
    this.name = 'ExecutionServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.executionTime = executionTime;
  }
}

function readPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getLimits() {
  return {
    maxCodeBytes: readPositiveInteger(process.env.EXECUTION_MAX_CODE_BYTES, DEFAULT_MAX_CODE_BYTES),
    maxInputBytes: readPositiveInteger(process.env.EXECUTION_MAX_INPUT_BYTES, DEFAULT_MAX_INPUT_BYTES),
    maxOutputBytes: readPositiveInteger(process.env.EXECUTION_MAX_OUTPUT_BYTES, DEFAULT_MAX_OUTPUT_BYTES),
    maxConcurrentExecutions: readPositiveInteger(
      process.env.EXECUTION_MAX_CONCURRENCY,
      DEFAULT_MAX_CONCURRENT_EXECUTIONS
    )
  };
}

function validateRequest(language, code, input) {
  const normalizedLanguage = typeof language === 'string' ? language.trim().toLowerCase() : '';
  const normalizedCode = typeof code === 'string' ? code : '';
  const normalizedInput = input === undefined || input === null
    ? ''
    : typeof input === 'string' ? input : null;
  const supportedLanguages = new Set(['c', 'cpp', 'java', 'python']);
  const limits = getLimits();

  if (!supportedLanguages.has(normalizedLanguage)) {
    throw new ExecutionServiceError(
      'Language must be one of: c, cpp, java, python',
      400,
      'UNSUPPORTED_LANGUAGE'
    );
  }
  if (!normalizedCode.trim()) {
    throw new ExecutionServiceError('Code is required', 400, 'CODE_REQUIRED');
  }
  if (Buffer.byteLength(normalizedCode, 'utf8') > limits.maxCodeBytes) {
    throw new ExecutionServiceError('Code exceeds the execution size limit', 413, 'CODE_TOO_LARGE');
  }
  if (normalizedInput === null || Buffer.byteLength(normalizedInput, 'utf8') > limits.maxInputBytes) {
    throw new ExecutionServiceError('Input exceeds the execution size limit', 413, 'INPUT_TOO_LARGE');
  }

  return { code: normalizedCode, input: normalizedInput, language: normalizedLanguage };
}

function getJavaSourceDetails(code) {
  const publicClass = code.match(
    /\bpublic\s+(?:(?:abstract|final|sealed)\s+)*class\s+([A-Za-z_][A-Za-z0-9_]*)/
  );
  const fallbackClass = code.match(/\bclass\s+([A-Za-z_][A-Za-z0-9_]*)/);
  const className = publicClass?.[1] || fallbackClass?.[1] || 'Main';
  const packageMatch = code.match(
    /^\s*package\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*;/m
  );
  const qualifiedClassName = packageMatch ? `${packageMatch[1]}.${className}` : className;
  return { className, qualifiedClassName };
}

function getExecutionPlan(language, code) {
  if (language === 'c') {
    return {
      fileName: 'main.c',
      dockerBash: 'gcc -O2 -pipe main.c -o /workspace/program && /workspace/program < /workspace/input.txt'
    };
  }
  if (language === 'cpp') {
    return {
      fileName: 'main.cpp',
      dockerBash: 'g++ -std=c++20 -O2 -pipe main.cpp -o /workspace/program && /workspace/program < /workspace/input.txt'
    };
  }
  if (language === 'java') {
    const { className, qualifiedClassName } = getJavaSourceDetails(code);
    return {
      fileName: `${className}.java`,
      dockerBash: `javac -encoding UTF-8 -d /workspace ${className}.java && java -cp /workspace ${qualifiedClassName} < /workspace/input.txt`
    };
  }
  return {
    fileName: 'main.py',
    dockerBash: 'python3 -I -B /workspace/main.py < /workspace/input.txt'
  };
}

function elapsedMilliseconds(startedAt) {
  return Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
}

/**
 * Execute in isolated Docker Container (Ubuntu 22.04 + GCC/Java/Python)
 */
async function runDockerExecution({ temporaryDirectory, bashScript, startedAt }) {
  const limits = getLimits();
  const bindPath = temporaryDirectory.replace(/\\/g, '/');

  let container = null;
  let timedOut = false;
  let outputExceeded = false;
  let stdout = '';
  let stderr = '';
  let outputBytes = 0;

  try {
    container = await docker.createContainer({
      Image: IMAGE_NAME,
      Cmd: ['/bin/bash', '-c', bashScript],
      WorkingDir: '/workspace',
      Tty: false,
      OpenStdin: false,
      HostConfig: {
        Binds: [`${bindPath}:/workspace`],
        Memory: 268435456, // 256MB RAM
        MemorySwap: 268435456,
        NanoCpus: 1000000000, // 1.0 CPU
        NetworkMode: 'none',
        PidsLimit: 128,
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true']
      }
    });

    const stream = await container.attach({
      stream: true,
      stdout: true,
      stderr: true
    });

    function appendOutput(isErr, chunk) {
      const remaining = Math.max(0, limits.maxOutputBytes - outputBytes);
      const retained = chunk.subarray(0, remaining);
      outputBytes += chunk.length;
      if (isErr) {
        stderr += retained.toString('utf8');
      } else {
        stdout += retained.toString('utf8');
      }
      if (outputBytes > limits.maxOutputBytes && !outputExceeded) {
        outputExceeded = true;
        container.kill().catch(() => {});
      }
    }

    docker.modem.demuxStream(
      stream,
      { write: (chunk) => appendOutput(false, chunk) },
      { write: (chunk) => appendOutput(true, chunk) }
    );

    await container.start();

    const timeout = setTimeout(() => {
      timedOut = true;
      if (container) {
        container.kill().catch(() => {});
      }
    }, EXECUTION_TIMEOUT_MS);

    let waitResult;
    try {
      waitResult = await container.wait();
    } finally {
      clearTimeout(timeout);
    }

    const exitCode = typeof waitResult?.StatusCode === 'number' ? waitResult.StatusCode : null;

    if (timedOut) {
      stderr = 'Execution timed out after 10 seconds.';
    } else if (outputExceeded) {
      stderr = 'Execution stopped because output exceeded the configured limit.';
    }

    return {
      code: timedOut
        ? 'EXECUTION_TIMEOUT'
        : outputExceeded
          ? 'OUTPUT_LIMIT_EXCEEDED'
          : exitCode === 0
            ? 'EXECUTION_COMPLETED'
            : 'EXECUTION_FAILED',
      output: stdout,
      error: stderr,
      exitCode,
      executionTime: elapsedMilliseconds(startedAt)
    };
  } catch (err) {
    console.warn('[DockerExecution] Container execution failed:', err.message);
    throw err;
  } finally {
    if (container) {
      try {
        await container.remove({ force: true }).catch(() => {});
      } catch {
        // Best-effort cleanup; the container may already be gone.
      }
    }
  }
}

async function executeCode(language, code, input = '') {
  const request = validateRequest(language, code, input);
  const limits = getLimits();
  if (activeExecutions >= limits.maxConcurrentExecutions) {
    throw new ExecutionServiceError(
      'The execution service is busy; try again shortly',
      429,
      'EXECUTION_CAPACITY_REACHED'
    );
  }

  activeExecutions += 1;
  const startedAt = process.hrtime.bigint();
  let temporaryDirectory;

  try {
    temporaryDirectory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nexcode-exec-'));
    const plan = getExecutionPlan(request.language, request.code);
    await fs.promises.writeFile(path.join(temporaryDirectory, plan.fileName), request.code, 'utf8');
    await fs.promises.writeFile(path.join(temporaryDirectory, 'input.txt'), request.input, 'utf8');

    if (!docker) {
      throw new ExecutionServiceError(
        'The container execution engine is unavailable',
        500,
        'CONTAINER_ENGINE_UNAVAILABLE',
        elapsedMilliseconds(startedAt)
      );
    }

    try {
      return await runDockerExecution({
        temporaryDirectory,
        bashScript: plan.dockerBash,
        startedAt
      });
    } catch (dockerError) {
      console.error('[Execution] Docker execution failed:', dockerError.message);
      throw new ExecutionServiceError(
        'The container execution engine is unavailable',
        500,
        'CONTAINER_ENGINE_UNAVAILABLE',
        elapsedMilliseconds(startedAt)
      );
    }
  } catch (error) {
    if (error instanceof ExecutionServiceError) {
      error.executionTime = elapsedMilliseconds(startedAt);
      throw error;
    }
    throw new ExecutionServiceError(
      error.message || 'Code execution failed to start',
      503,
      'EXECUTION_UNAVAILABLE',
      elapsedMilliseconds(startedAt)
    );
  } finally {
    try {
      if (temporaryDirectory) {
        await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
      }
    } catch (cleanupError) {
      console.error('[Execution] Temporary resource cleanup failed:', cleanupError.message);
    } finally {
      activeExecutions -= 1;
    }
  }
}

module.exports = {
  EXECUTION_TIMEOUT_MS,
  ExecutionServiceError,
  executeCode,
  validateRequest
};
