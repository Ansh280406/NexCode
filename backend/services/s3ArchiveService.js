const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} = require('@aws-sdk/client-s3');
const { fromLoginCredentials } = require('@aws-sdk/credential-providers');
const { ZipArchive } = require('archiver');
const unzipper = require('unzipper');

const DEFAULT_MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const DEFAULT_MAX_FILE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_FILES = 10000;

let s3Client;

class S3ArchiveError extends Error {
  constructor(
    message,
    statusCode = 502,
    code = 'S3_ARCHIVE_ERROR',
    cause
  ) {
    super(message, cause ? { cause } : undefined);
    this.name = 'S3ArchiveError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function readPositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getLimits() {
  return {
    maxArchiveBytes: readPositiveInteger(
      process.env.SNAPSHOT_MAX_ARCHIVE_BYTES,
      DEFAULT_MAX_ARCHIVE_BYTES
    ),
    maxFileBytes: readPositiveInteger(
      process.env.SNAPSHOT_MAX_FILE_BYTES,
      DEFAULT_MAX_FILE_BYTES
    ),
    maxFiles: readPositiveInteger(
      process.env.SNAPSHOT_MAX_FILES,
      DEFAULT_MAX_FILES
    )
  };
}

function getBucketName() {
  const bucket = process.env.AWS_S3_BUCKET_NAME;
  if (!bucket) throw new Error('AWS_S3_BUCKET_NAME is required');
  return bucket;
}

function getS3Client() {
  if (!process.env.AWS_REGION) {
    throw new Error('AWS_REGION is required');
  }

  if (!s3Client) {
    const options = { region: process.env.AWS_REGION };
    const executionProfile = process.env.AWS_EXECUTION_PROFILE?.trim();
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
      options.credentials = fromLoginCredentials({
        profile: executionProfile,
        clientConfig: { region: process.env.AWS_REGION },
        configFilepath: path.join(awsDirectory, 'config')
      });
    }
    s3Client = new S3Client(options);
  }

  return s3Client;
}

function validateS3Configuration() {
  getBucketName();
  getS3Client();
}

function assertSafeS3Key(s3Key) {
  if (
    typeof s3Key !== 'string' ||
    !s3Key ||
    s3Key.startsWith('/') ||
    s3Key.includes('..') ||
    s3Key.includes('\\')
  ) {
    throw new S3ArchiveError('Invalid S3 object key', 400, 'INVALID_S3_KEY');
  }
}

function createByteLimitStream(maxBytes) {
  let receivedBytes = 0;
  return new Transform({
    transform(chunk, _encoding, callback) {
      receivedBytes += chunk.length;
      if (receivedBytes > maxBytes) {
        return callback(
          new S3ArchiveError(
            'Snapshot archive exceeds extraction limits',
            413,
            'SNAPSHOT_TOO_LARGE'
          )
        );
      }
      return callback(null, chunk);
    }
  });
}

async function collectWorkspaceEntries(rootDirectory) {
  const limits = getLimits();
  const entries = [];
  let fileCount = 0;
  let totalBytes = 0;

  async function walk(currentDirectory, relativeDirectory = '') {
    const directoryEntries = await fs.promises.readdir(currentDirectory, {
      withFileTypes: true
    });

    if (directoryEntries.length === 0 && relativeDirectory) {
      entries.push({ type: 'directory', relativePath: relativeDirectory });
    }

    for (const entry of directoryEntries) {
      if (entry.name === 'node_modules') continue;

      const absolutePath = path.join(currentDirectory, entry.name);
      const relativePath = path
        .join(relativeDirectory, entry.name)
        .split(path.sep)
        .join('/');
      const stats = await fs.promises.lstat(absolutePath);

      if (stats.isSymbolicLink()) continue;

      if (stats.isDirectory()) {
        await walk(absolutePath, relativePath);
        continue;
      }

      if (!stats.isFile()) continue;

      fileCount += 1;
      totalBytes += stats.size;
      if (fileCount > limits.maxFiles || totalBytes > limits.maxArchiveBytes) {
        throw new S3ArchiveError(
          'Workspace exceeds snapshot limits',
          413,
          'SNAPSHOT_TOO_LARGE'
        );
      }

      entries.push({ type: 'file', absolutePath, relativePath });
    }
  }

  await walk(rootDirectory);
  return { entries, fileCount };
}

async function calculateWorkspaceContentHash(folderPath) {
  const rootDirectory = await fs.promises.realpath(folderPath).catch(() => null);
  if (!rootDirectory) {
    throw new S3ArchiveError(
      'Workspace directory does not exist',
      404,
      'WORKSPACE_NOT_FOUND'
    );
  }

  const { entries } = await collectWorkspaceEntries(rootDirectory);
  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const hash = crypto.createHash('sha256');
  for (const entry of entries) {
    hash.update(entry.relativePath).update('\0');
    if (entry.type === 'file') {
      const fileBuffer = await fs.promises.readFile(entry.absolutePath);
      hash.update(fileBuffer).update('\0');
    }
  }
  return hash.digest('hex');
}

async function createZipArchive(folderPath, archivePath) {
  const rootDirectory = await fs.promises.realpath(folderPath).catch(() => null);
  if (!rootDirectory) {
    throw new S3ArchiveError(
      'Workspace directory does not exist',
      404,
      'WORKSPACE_NOT_FOUND'
    );
  }

  const stats = await fs.promises.stat(rootDirectory);
  if (!stats.isDirectory()) {
    throw new S3ArchiveError(
      'Workspace path is not a directory',
      400,
      'INVALID_WORKSPACE'
    );
  }

  const { entries, fileCount } = await collectWorkspaceEntries(rootDirectory);
  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  const output = fs.createWriteStream(archivePath, { flags: 'wx' });
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const completed = new Promise((resolve, reject) => {
    output.once('close', resolve);
    output.once('error', reject);
    archive.once('error', reject);
    archive.once('warning', reject);
  });

  archive.pipe(output);
  for (const entry of entries) {
    if (entry.type === 'directory') {
      archive.append('', { name: `${entry.relativePath}/` });
    } else {
      archive.file(entry.absolutePath, { name: entry.relativePath });
    }
  }

  await archive.finalize();
  await completed;

  const archiveStats = await fs.promises.stat(archivePath);
  if (archiveStats.size > getLimits().maxArchiveBytes) {
    throw new S3ArchiveError(
      'Compressed snapshot exceeds upload limits',
      413,
      'SNAPSHOT_TOO_LARGE'
    );
  }

  const checksum = await calculateWorkspaceContentHash(folderPath);

  return {
    archiveSize: archiveStats.size,
    checksum,
    fileCount
  };
}

async function uploadFolderAsArchive({ folderPath, s3Key, metadata = {} }) {
  assertSafeS3Key(s3Key);
  const temporaryDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'nexcode-upload-')
  );
  const archivePath = path.join(temporaryDirectory, 'snapshot.zip');

  try {
    const archiveMetadata = await createZipArchive(folderPath, archivePath);
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: getBucketName(),
        Key: s3Key,
        Body: fs.createReadStream(archivePath),
        ContentLength: archiveMetadata.archiveSize,
        ContentType: 'application/zip',
        Metadata: Object.fromEntries(
          Object.entries(metadata).map(([key, value]) => [key, String(value)])
        ),
        ServerSideEncryption: 'AES256'
      })
    );

    return archiveMetadata;
  } catch (error) {
    if (error instanceof S3ArchiveError) throw error;
    throw new S3ArchiveError(
      'Failed to upload workspace snapshot',
      502,
      'S3_ARCHIVE_ERROR',
      error
    );
  } finally {
    await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function deleteArchive(s3Key) {
  assertSafeS3Key(s3Key);
  await getS3Client().send(
    new DeleteObjectCommand({ Bucket: getBucketName(), Key: s3Key })
  );
}

async function copyArchive(sourceKey, destinationKey) {
  assertSafeS3Key(sourceKey);
  assertSafeS3Key(destinationKey);
  const bucket = getBucketName();
  await getS3Client().send(new CopyObjectCommand({
    Bucket: bucket,
    CopySource: `${bucket}/${sourceKey}`,
    Key: destinationKey,
    ServerSideEncryption: 'AES256'
  }));
}

function normalizeArchivePath(entryPath) {
  if (typeof entryPath !== 'string') {
    throw new S3ArchiveError('Invalid archive path', 400, 'INVALID_PATH');
  }

  const slashPath = entryPath.replace(/\\/g, '/');
  const normalized = path.posix.normalize(slashPath).replace(/^\.\//, '');
  if (
    !normalized ||
    normalized === '.' ||
    normalized.startsWith('../') ||
    path.posix.isAbsolute(normalized) ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.includes('\0')
  ) {
    throw new S3ArchiveError(
      'Snapshot contains an unsafe path',
      422,
      'UNSAFE_ARCHIVE'
    );
  }

  return normalized;
}

function assertPathWithin(rootDirectory, targetPath) {
  const relative = path.relative(rootDirectory, targetPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new S3ArchiveError(
      'Snapshot contains an unsafe path',
      422,
      'UNSAFE_ARCHIVE'
    );
  }
}

async function downloadAndExtractArchive(s3Key, temporaryDirectory) {
  assertSafeS3Key(s3Key);
  const limits = getLimits();
  const archivePath = path.join(temporaryDirectory, 'snapshot.zip');
  const extractionPath = path.join(temporaryDirectory, 'files');
  await fs.promises.mkdir(extractionPath);

  let response;
  try {
    response = await getS3Client().send(
      new GetObjectCommand({ Bucket: getBucketName(), Key: s3Key })
    );
  } catch {
    throw new S3ArchiveError('Failed to download workspace snapshot');
  }

  if (!response.Body) {
    throw new S3ArchiveError('S3 returned an empty snapshot object');
  }
  if (response.ContentLength > limits.maxArchiveBytes) {
    throw new S3ArchiveError(
      'Snapshot archive exceeds extraction limits',
      413,
      'SNAPSHOT_TOO_LARGE'
    );
  }

  await pipeline(
    response.Body,
    createByteLimitStream(limits.maxArchiveBytes),
    fs.createWriteStream(archivePath, { flags: 'wx' })
  );
  const archive = await unzipper.Open.file(archivePath);
  if (archive.files.length > limits.maxFiles) {
    throw new S3ArchiveError(
      'Snapshot contains too many files',
      413,
      'SNAPSHOT_TOO_LARGE'
    );
  }

  let extractedBytes = 0;
  for (const entry of archive.files) {
    const relativePath = normalizeArchivePath(entry.path);
    const targetPath = path.resolve(extractionPath, ...relativePath.split('/'));
    assertPathWithin(extractionPath, targetPath);

    const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
    if ((unixMode & 0o170000) === 0o120000) {
      throw new S3ArchiveError(
        'Snapshot contains a symbolic link',
        422,
        'UNSAFE_ARCHIVE'
      );
    }

    if (entry.type === 'Directory') {
      await fs.promises.mkdir(targetPath, { recursive: true });
      continue;
    }

    extractedBytes += entry.uncompressedSize;
    if (extractedBytes > limits.maxArchiveBytes) {
      throw new S3ArchiveError(
        'Snapshot exceeds extraction limits',
        413,
        'SNAPSHOT_TOO_LARGE'
      );
    }

    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await pipeline(
      entry.stream(),
      fs.createWriteStream(targetPath, { flags: 'wx' })
    );
  }

  return extractionPath;
}

async function buildFileTree(rootDirectory, currentDirectory = rootDirectory) {
  const entries = await fs.promises.readdir(currentDirectory, {
    withFileTypes: true
  });
  const nodes = [];

  for (const entry of entries) {
    const absolutePath = path.join(currentDirectory, entry.name);
    const relativePath = path
      .relative(rootDirectory, absolutePath)
      .split(path.sep)
      .join('/');

    if (entry.isDirectory()) {
      nodes.push({
        name: entry.name,
        path: relativePath,
        type: 'directory',
        children: await buildFileTree(rootDirectory, absolutePath)
      });
    } else if (entry.isFile()) {
      const stats = await fs.promises.stat(absolutePath);
      nodes.push({
        name: entry.name,
        path: relativePath,
        type: 'file',
        size: stats.size
      });
    }
  }

  return nodes.sort((left, right) => {
    if (left.type === right.type) return left.name.localeCompare(right.name);
    return left.type === 'directory' ? -1 : 1;
  });
}

async function withExtractedArchive(s3Key, operation) {
  const temporaryDirectory = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'nexcode-view-')
  );

  try {
    const extractionPath = await downloadAndExtractArchive(
      s3Key,
      temporaryDirectory
    );
    return await operation(extractionPath);
  } finally {
    await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function getArchiveTree(s3Key) {
  return withExtractedArchive(s3Key, buildFileTree);
}

async function readArchiveFile(s3Key, relativePath) {
  return withExtractedArchive(s3Key, async (rootDirectory) => {
    const normalizedPath = normalizeArchivePath(relativePath);
    const targetPath = path.resolve(rootDirectory, ...normalizedPath.split('/'));
    assertPathWithin(rootDirectory, targetPath);

    const stats = await fs.promises.stat(targetPath).catch(() => null);
    if (!stats?.isFile()) {
      throw new S3ArchiveError('Snapshot file not found', 404, 'FILE_NOT_FOUND');
    }
    if (stats.size > getLimits().maxFileBytes) {
      throw new S3ArchiveError(
        'Snapshot file is too large to preview',
        413,
        'FILE_TOO_LARGE'
      );
    }

    const content = await fs.promises.readFile(targetPath);
    if (content.includes(0)) {
      throw new S3ArchiveError(
        'Binary files cannot be previewed',
        415,
        'BINARY_FILE'
      );
    }

    return content.toString('utf8');
  });
}

async function restoreArchiveToFolder(s3Key, destinationPath) {
  const destination = path.resolve(destinationPath);
  await fs.promises.mkdir(destination, { recursive: true });

  const existingEntries = await fs.promises.readdir(destination);
  if (existingEntries.length > 0) {
    throw new S3ArchiveError(
      'Destination workspace must be empty',
      409,
      'WORKSPACE_NOT_EMPTY'
    );
  }

  await withExtractedArchive(s3Key, async (rootDirectory) => {
    await fs.promises.cp(rootDirectory, destination, {
      recursive: true,
      errorOnExist: true,
      force: false
    });
  });
}

async function getArchiveObject(s3Key) {
  assertSafeS3Key(s3Key);
  try {
    return await getS3Client().send(
      new GetObjectCommand({ Bucket: getBucketName(), Key: s3Key })
    );
  } catch {
    throw new S3ArchiveError('Failed to download workspace snapshot');
  }
}

module.exports = {
  S3ArchiveError,
  calculateWorkspaceContentHash,
  copyArchive,
  deleteArchive,
  getArchiveObject,
  getArchiveTree,
  readArchiveFile,
  restoreArchiveToFolder,
  validateS3Configuration,
  uploadFolderAsArchive
};
