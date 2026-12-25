const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const EXECUTION_TIMEOUT_MS = 10000;
const MAX_CODE_BYTES = 256 * 1024;
const MAX_INPUT_BYTES = 64 * 1024;
const MAX_OUTPUT_BYTES = 1024 * 1024;

class RunnerError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'RunnerError';
    this.code = code;
  }
}

function elapsedMilliseconds(startedAt) {
  return Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
}

function validateJob(job) {
  if (!job || typeof job !== 'object' || Array.isArray(job)) {
    throw new RunnerError('Execution job is invalid', 'INVALID_JOB');
  }

  const language = typeof job.language === 'string'
    ? job.language.trim().toLowerCase()
    : '';
  const code = typeof job.code === 'string' ? job.code : '';
  const input = job.input === undefined || job.input === null
    ? ''
    : typeof job.input === 'string' ? job.input : null;

  if (!['c', 'cpp', 'java', 'python'].includes(language)) {
    throw new RunnerError(
      'Language must be one of: c, cpp, java, python',
      'UNSUPPORTED_LANGUAGE'
    );
  }
  if (!code.trim()) {
    throw new RunnerError('Code is required', 'CODE_REQUIRED');
  }
  if (Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES) {
    throw new RunnerError('Code exceeds the execution size limit', 'CODE_TOO_LARGE');
  }
  if (input === null || Buffer.byteLength(input, 'utf8') > MAX_INPUT_BYTES) {
    throw new RunnerError('Input exceeds the execution size limit', 'INPUT_TOO_LARGE');
  }

  return { language, code, input };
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

  return {
    className,
    qualifiedClassName: packageMatch
      ? `${packageMatch[1]}.${className}`
      : className
  };
}

function getExecutionPlan(language, code, workingDirectory) {
  const programPath = path.join(workingDirectory, 'program');

  if (language === 'c') {
    return {
      fileName: 'main.c',
      compile: { command: 'gcc', args: ['main.c', '-O2', '-pipe', '-o', programPath] },
      run: { command: programPath, args: [] }
    };
  }
  if (language === 'cpp') {
    return {
      fileName: 'main.cpp',
      compile: {
        command: 'g++',
        args: ['main.cpp', '-std=c++20', '-O2', '-pipe', '-o', programPath]
      },
      run: { command: programPath, args: [] }
    };
  }
  if (language === 'java') {
    const { className, qualifiedClassName } = getJavaSourceDetails(code);
    return {
      fileName: `${className}.java`,
      compile: {
        command: 'javac',
        args: ['-encoding', 'UTF-8', '-d', workingDirectory, `${className}.java`]
      },
      run: {
        command: 'java',
        args: ['-cp', workingDirectory, qualifiedClassName]
      }
    };
  }

  return {
    fileName: 'main.py',
    compile: null,
    run: { command: 'python3', args: ['-I', '-B', 'main.py'] }
  };
}

function terminateProcess(child) {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function runProcess({ command, args, input, workingDirectory, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: workingDirectory,
      detached: true,
      env: {
        HOME: workingDirectory,
        LANG: 'C.UTF-8',
        PATH: process.env.PATH || '',
        TEMP: workingDirectory,
        TMP: workingDirectory,
        TMPDIR: workingDirectory
      },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    let outputBytes = 0;
    let timedOut = false;
    let outputExceeded = false;
    let settled = false;

    function collectOutput(target, chunk) {
      const remaining = Math.max(0, MAX_OUTPUT_BYTES - outputBytes);
      const retained = chunk.subarray(0, remaining);
      outputBytes += chunk.length;
      if (target === 'stdout') stdout += retained.toString('utf8');
      else stderr += retained.toString('utf8');

      if (outputBytes > MAX_OUTPUT_BYTES && !outputExceeded) {
        outputExceeded = true;
        terminateProcess(child);
      }
    }

    child.stdout.on('data', (chunk) => collectOutput('stdout', chunk));
    child.stderr.on('data', (chunk) => collectOutput('stderr', chunk));

    const timeout = setTimeout(() => {
      timedOut = true;
      terminateProcess(child);
    }, Math.max(1, timeoutMs));

    child.once('error', (error) => {
      clearTimeout(timeout);
      if (settled) return;
      settled = true;
      reject(new RunnerError(
        `Unable to start required runtime: ${command}`,
        error.code === 'ENOENT' ? 'RUNTIME_NOT_FOUND' : 'RUNTIME_START_FAILED'
      ));
    });

    child.once('close', (exitCode) => {
      clearTimeout(timeout);
      if (settled) return;
      settled = true;

      if (timedOut) stderr = 'Execution timed out after 10 seconds.';
      else if (outputExceeded) {
        stderr = 'Execution stopped because output exceeded the configured limit.';
      }

      resolve({
        output: stdout,
        error: stderr,
        exitCode: Number.isInteger(exitCode) ? exitCode : null,
        stopped: timedOut || outputExceeded
      });
    });

    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function executeJob(rawJob) {
  const job = validateJob(rawJob);
  const startedAt = process.hrtime.bigint();
  const workingDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'nexcode-runner-')
  );

  try {
    const plan = getExecutionPlan(job.language, job.code, workingDirectory);
    await fs.promises.writeFile(
      path.join(workingDirectory, plan.fileName),
      job.code,
      'utf8'
    );

    if (plan.compile) {
      const compilation = await runProcess({
        ...plan.compile,
        input: '',
        workingDirectory,
        timeoutMs: EXECUTION_TIMEOUT_MS - elapsedMilliseconds(startedAt)
      });
      if (compilation.exitCode !== 0 || compilation.stopped) {
        return {
          code: compilation.stopped ? 'EXECUTION_STOPPED' : 'COMPILATION_FAILED',
          output: compilation.output,
          error: compilation.error,
          exitCode: compilation.exitCode,
          executionTime: elapsedMilliseconds(startedAt)
        };
      }
    }

    const remainingTime = EXECUTION_TIMEOUT_MS - elapsedMilliseconds(startedAt);
    if (remainingTime <= 0) {
      return {
        code: 'EXECUTION_TIMEOUT',
        output: '',
        error: 'Execution timed out after 10 seconds.',
        exitCode: null,
        executionTime: elapsedMilliseconds(startedAt)
      };
    }

    const execution = await runProcess({
      ...plan.run,
      input: job.input,
      workingDirectory,
      timeoutMs: remainingTime
    });

    return {
      code: execution.stopped
        ? 'EXECUTION_STOPPED'
        : execution.exitCode === 0
          ? 'EXECUTION_COMPLETED'
          : 'EXECUTION_FAILED',
      output: execution.output,
      error: execution.error,
      exitCode: execution.exitCode,
      executionTime: elapsedMilliseconds(startedAt)
    };
  } finally {
    await fs.promises.rm(workingDirectory, { recursive: true, force: true });
  }
}

function getRequiredEnvironment(name) {
  const value = process.env[name];
  if (!value) throw new RunnerError(`${name} is required`, 'CONFIGURATION_ERROR');
  return value;
}

async function readJob(jobUrl) {
  const response = await fetch(jobUrl, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    throw new RunnerError('Unable to retrieve the execution job', 'JOB_DOWNLOAD_FAILED');
  }

  const body = await response.text();
  if (Buffer.byteLength(body, 'utf8') > MAX_CODE_BYTES + MAX_INPUT_BYTES + 4096) {
    throw new RunnerError('Execution job exceeds the size limit', 'INVALID_JOB');
  }
  return JSON.parse(body);
}

async function writeResult(resultUrl, result) {
  const response = await fetch(resultUrl, {
    method: 'PUT',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      'x-amz-server-side-encryption': 'AES256'
    },
    body: JSON.stringify(result),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    throw new RunnerError('Unable to store the execution result', 'RESULT_UPLOAD_FAILED');
  }
}

function errorResult(error) {
  return {
    code: error instanceof RunnerError ? error.code : 'RUNNER_ERROR',
    output: '',
    error: error instanceof RunnerError
      ? error.message
      : 'The execution task failed unexpectedly',
    exitCode: null,
    executionTime: 0
  };
}

const INFRASTRUCTURE_FAILURE_CODES = new Set([
  'CONFIGURATION_ERROR',
  'JOB_DOWNLOAD_FAILED',
  'RESULT_UPLOAD_FAILED',
  'RUNNER_ERROR',
  'RUNTIME_NOT_FOUND',
  'RUNTIME_START_FAILED'
]);

function logExecutionEvent(result, language = 'unknown') {
  console.log(JSON.stringify({
    event: 'nexcode_execution',
    status: INFRASTRUCTURE_FAILURE_CODES.has(result.code)
      ? 'infrastructure_failure'
      : 'completed',
    code: result.code,
    language: ['c', 'cpp', 'java', 'python'].includes(language)
      ? language
      : 'unknown',
    executionTime: result.executionTime
  }));
}

async function main() {
  // This mode is only for local image verification before publishing to ECR.
  if (process.env.EXECUTION_JOB_JSON) {
    const result = await executeJob(JSON.parse(process.env.EXECUTION_JOB_JSON));
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }

  const jobUrl = getRequiredEnvironment('EXECUTION_JOB_URL');
  const resultUrl = getRequiredEnvironment('EXECUTION_RESULT_URL');
  delete process.env.EXECUTION_JOB_URL;
  delete process.env.EXECUTION_RESULT_URL;

  let result;
  let language = 'unknown';
  try {
    const job = await readJob(jobUrl);
    language = typeof job?.language === 'string'
      ? job.language.trim().toLowerCase()
      : 'unknown';
    result = await executeJob(job);
  } catch (error) {
    result = errorResult(error);
  }

  await writeResult(resultUrl, result);
  logExecutionEvent(result, language);
  if (result.code === 'RUNNER_ERROR' || result.code === 'CONFIGURATION_ERROR') {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  logExecutionEvent(errorResult(error));
  process.exitCode = 1;
});
