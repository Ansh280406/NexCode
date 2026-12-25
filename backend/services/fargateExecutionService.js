const crypto = require('crypto');
const os = require('os');
const path = require('path');

const {
  DescribeTasksCommand,
  ECSClient,
  RunTaskCommand,
  StopTaskCommand
} = require('@aws-sdk/client-ecs');
const { fromLoginCredentials } = require('@aws-sdk/credential-providers');
const {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const {
  ExecutionServiceError,
  validateRequest
} = require('./dockerService');

const DEFAULT_RESULT_TIMEOUT_MS = 120000;
const DEFAULT_POLL_INTERVAL_MS = 1000;
const SIGNED_URL_LIFETIME_SECONDS = 300;

let activeExecutions = 0;
let clients;

function readPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readList(value) {
  return String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function requireConfiguration(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new ExecutionServiceError(
      'The cloud execution service is not configured',
      503,
      'CLOUD_EXECUTION_NOT_CONFIGURED'
    );
  }
  return value;
}

function getConfiguration() {
  const subnets = readList(process.env.ECS_SUBNET_IDS);
  const securityGroups = readList(process.env.ECS_SECURITY_GROUP_IDS);
  if (subnets.length === 0 || securityGroups.length === 0) {
    throw new ExecutionServiceError(
      'The cloud execution network is not configured',
      503,
      'CLOUD_EXECUTION_NOT_CONFIGURED'
    );
  }

  return {
    assignPublicIp: process.env.ECS_ASSIGN_PUBLIC_IP === 'DISABLED'
      ? 'DISABLED'
      : 'ENABLED',
    bucket: requireConfiguration('AWS_S3_BUCKET_NAME'),
    cluster: requireConfiguration('ECS_CLUSTER'),
    containerName: process.env.ECS_RUNNER_CONTAINER || 'nexcode-runner',
    maxConcurrentExecutions: readPositiveInteger(
      process.env.EXECUTION_MAX_CONCURRENCY,
      4
    ),
    pollIntervalMs: readPositiveInteger(
      process.env.FARGATE_POLL_INTERVAL_MS,
      DEFAULT_POLL_INTERVAL_MS
    ),
    prefix: (process.env.EXECUTION_JOB_PREFIX || 'execution-jobs')
      .replace(/^\/+|\/+$/g, ''),
    region: requireConfiguration('AWS_REGION'),
    resultTimeoutMs: readPositiveInteger(
      process.env.FARGATE_RESULT_TIMEOUT_MS,
      DEFAULT_RESULT_TIMEOUT_MS
    ),
    securityGroups,
    subnets,
    taskDefinition: requireConfiguration('ECS_TASK_DEFINITION')
  };
}

function getClients(region) {
  if (clients?.region === region) return clients;

  const executionProfile = process.env.AWS_EXECUTION_PROFILE?.trim();
  const clientOptions = { region };
  const hasStaticCredentials = Boolean(
    process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
  );
  if (executionProfile && !hasStaticCredentials) {
    const userDirectory = process.env.USERPROFILE || os.homedir();
    const awsDirectory = path.join(userDirectory, '.aws');
    process.env.AWS_LOGIN_CACHE_DIRECTORY ||= path.join(
      awsDirectory,
      'login',
      'cache'
    );
    clientOptions.credentials = fromLoginCredentials({
      profile: executionProfile,
      clientConfig: { region },
      configFilepath: path.join(awsDirectory, 'config')
    });
  }

  clients = {
    ecs: new ECSClient(clientOptions),
    region,
    s3: new S3Client(clientOptions)
  };
  return clients;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isMissingObject(error) {
  return error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404;
}

function isExpiredCredentialError(error) {
  const errorName = String(error?.name || error?.code || '').toLowerCase();
  const errorMessage = String(error?.message || '').toLowerCase();
  return (
    errorName.includes('credential') ||
    errorName.includes('expiredtoken') ||
    errorName.includes('tokenrefresh')
  ) && (
    errorMessage.includes('expired') ||
    errorMessage.includes('reauthenticate') ||
    errorName.includes('expiredtoken')
  );
}

async function readResultIfAvailable(s3, bucket, resultKey) {
  try {
    const response = await s3.send(new GetObjectCommand({
      Bucket: bucket,
      Key: resultKey
    }));
    if (!response.Body) return null;
    return JSON.parse(await response.Body.transformToString('utf8'));
  } catch (error) {
    if (isMissingObject(error)) return null;
    throw error;
  }
}

function validateResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new ExecutionServiceError(
      'The cloud runner returned an invalid result',
      502,
      'INVALID_EXECUTION_RESULT'
    );
  }

  return {
    code: typeof result.code === 'string'
      ? result.code
      : result.exitCode === 0
        ? 'EXECUTION_COMPLETED'
        : 'EXECUTION_FAILED',
    output: typeof result.output === 'string' ? result.output : '',
    error: typeof result.error === 'string' ? result.error : '',
    exitCode: Number.isInteger(result.exitCode) ? result.exitCode : null,
    executionTime: Number.isFinite(result.executionTime)
      ? Math.max(0, Math.round(result.executionTime))
      : 0
  };
}

async function getTaskFailure(ecs, cluster, taskArn) {
  const response = await ecs.send(new DescribeTasksCommand({
    cluster,
    tasks: [taskArn]
  }));
  const task = response.tasks?.[0];
  if (!task || task.lastStatus !== 'STOPPED') return null;

  const container = task.containers?.[0];
  return container?.reason || task.stoppedReason || 'The cloud execution task stopped unexpectedly';
}

async function waitForResult({
  bucket,
  cluster,
  ecs,
  pollIntervalMs,
  resultKey,
  resultTimeoutMs,
  s3,
  taskArn
}) {
  const deadline = Date.now() + resultTimeoutMs;
  let pollCount = 0;

  while (Date.now() < deadline) {
    const result = await readResultIfAvailable(s3, bucket, resultKey);
    if (result) return validateResult(result);

    pollCount += 1;
    if (pollCount % 5 === 0) {
      const taskFailure = await getTaskFailure(ecs, cluster, taskArn);
      if (taskFailure) {
        throw new ExecutionServiceError(
          'The cloud execution task failed before producing a result',
          502,
          'CLOUD_TASK_FAILED'
        );
      }
    }
    await sleep(pollIntervalMs);
  }

  throw new ExecutionServiceError(
    'The cloud execution task timed out',
    504,
    'CLOUD_EXECUTION_TIMEOUT'
  );
}

async function deleteJobObjects(s3, bucket, jobKey, resultKey) {
  try {
    await s3.send(new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: {
        Quiet: true,
        Objects: [{ Key: jobKey }, { Key: resultKey }]
      }
    }));
  } catch (error) {
    console.error('[FargateExecution] Job cleanup failed:', error.message);
  }
}

async function stopTask(ecs, cluster, taskArn) {
  if (!taskArn) return;
  try {
    await ecs.send(new StopTaskCommand({
      cluster,
      task: taskArn,
      reason: 'NexCode execution request ended before task completion'
    }));
  } catch {
    // The task may already have stopped normally.
  }
}

async function executeCode(language, code, input = '') {
  const request = validateRequest(language, code, input);
  const config = getConfiguration();
  if (activeExecutions >= config.maxConcurrentExecutions) {
    throw new ExecutionServiceError(
      'The execution service is busy; try again shortly',
      429,
      'EXECUTION_CAPACITY_REACHED'
    );
  }

  activeExecutions += 1;
  const { ecs, s3 } = getClients(config.region);
  const executionId = crypto.randomUUID();
  const jobKey = `${config.prefix}/${executionId}/job.json`;
  const resultKey = `${config.prefix}/${executionId}/result.json`;
  let taskArn;

  try {
    await s3.send(new PutObjectCommand({
      Bucket: config.bucket,
      Key: jobKey,
      Body: JSON.stringify(request),
      ContentType: 'application/json',
      ServerSideEncryption: 'AES256'
    }));

    const jobUrl = await getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: config.bucket, Key: jobKey }),
      { expiresIn: SIGNED_URL_LIFETIME_SECONDS }
    );
    const resultUrl = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: resultKey,
        ContentType: 'application/json',
        ServerSideEncryption: 'AES256'
      }),
      { expiresIn: SIGNED_URL_LIFETIME_SECONDS }
    );

    const response = await ecs.send(new RunTaskCommand({
      cluster: config.cluster,
      taskDefinition: config.taskDefinition,
      launchType: 'FARGATE',
      count: 1,
      enableECSManagedTags: true,
      networkConfiguration: {
        awsvpcConfiguration: {
          assignPublicIp: config.assignPublicIp,
          securityGroups: config.securityGroups,
          subnets: config.subnets
        }
      },
      overrides: {
        containerOverrides: [{
          name: config.containerName,
          environment: [
            { name: 'EXECUTION_JOB_URL', value: jobUrl },
            { name: 'EXECUTION_RESULT_URL', value: resultUrl }
          ]
        }]
      },
      startedBy: 'nexcode-backend',
      tags: [
        { key: 'Project', value: 'NexCode' },
        { key: 'Purpose', value: 'CodeExecution' }
      ]
    }));

    if (response.failures?.length || !response.tasks?.[0]?.taskArn) {
      throw new ExecutionServiceError(
        'The cloud container engine is unavailable',
        503,
        'CONTAINER_ENGINE_UNAVAILABLE'
      );
    }
    taskArn = response.tasks[0].taskArn;

    return await waitForResult({
      bucket: config.bucket,
      cluster: config.cluster,
      ecs,
      pollIntervalMs: config.pollIntervalMs,
      resultKey,
      resultTimeoutMs: config.resultTimeoutMs,
      s3,
      taskArn
    });
  } catch (error) {
    await stopTask(ecs, config.cluster, taskArn);
    if (error instanceof ExecutionServiceError) throw error;

    console.error('[FargateExecution] Execution failed:', error.message);
    if (isExpiredCredentialError(error)) {
      throw new ExecutionServiceError(
        'The cloud execution session has expired. Reauthenticate the backend AWS session and try again.',
        503,
        'CLOUD_CREDENTIALS_EXPIRED'
      );
    }
    throw new ExecutionServiceError(
      'The cloud container engine is unavailable',
      503,
      'CONTAINER_ENGINE_UNAVAILABLE'
    );
  } finally {
    await deleteJobObjects(s3, config.bucket, jobKey, resultKey);
    activeExecutions -= 1;
  }
}

module.exports = { executeCode };
