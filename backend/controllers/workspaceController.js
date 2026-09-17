const crypto = require('crypto');
const mongoose = require('mongoose');
const { pipeline } = require('stream/promises');

const Snapshot = require('../models/Snapshot');
const Team = require('../models/Team');
const sessionManager = require('../sessionManager');
const s3ArchiveService = require('../services/s3ArchiveService');
const HttpError = require('../utils/httpError');

function assertObjectId(value, label) {
  if (!mongoose.isObjectIdOrHexString(value)) {
    throw new HttpError(400, 'VALIDATION_ERROR', `${label} is invalid`);
  }
}

function normalizeSnapshotName(name) {
  const normalized = typeof name === 'string' ? name.trim() : '';
  if (!normalized || normalized.length > 120) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Snapshot name must be between 1 and 120 characters'
    );
  }
  return normalized;
}

function createOwnedSession(userId) {
  const sessionId = `${userId}_${crypto.randomUUID()}`;
  const folderPath = sessionManager.getSessionDir(sessionId);
  return { folderPath, sessionId };
}

function getOwnedSessionDirectory(userId, sessionId) {
  const cleanSessionId = sessionManager.sanitizeSessionId(sessionId);
  if (!cleanSessionId.startsWith(`${userId}_`)) {
    throw new HttpError(
      403,
      'WORKSPACE_ACCESS_DENIED',
      'Workspace does not belong to the authenticated user'
    );
  }
  return sessionManager.getSessionDir(cleanSessionId);
}

function toPublicSnapshot(snapshot) {
  const result = typeof snapshot.toObject === 'function'
    ? snapshot.toObject()
    : { ...snapshot };
  delete result.s3Key;
  return result;
}

async function requireTeamMembership(teamId, userId) {
  assertObjectId(teamId, 'Team ID');
  const team = await Team.findOne({ _id: teamId, members: userId })
    .select('_id name teamCode')
    .lean();
  if (!team) {
    throw new HttpError(404, 'TEAM_NOT_FOUND', 'Team not found');
  }
  return team;
}

async function getAuthorizedSnapshot(snapshotId, userId) {
  assertObjectId(snapshotId, 'Snapshot ID');
  const snapshot = await Snapshot.findById(snapshotId);
  if (!snapshot) {
    throw new HttpError(404, 'SNAPSHOT_NOT_FOUND', 'Snapshot not found');
  }

  if (snapshot.team) {
    const isMember = await Team.exists({
      _id: snapshot.team,
      members: userId
    });
    if (!isMember) {
      throw new HttpError(404, 'SNAPSHOT_NOT_FOUND', 'Snapshot not found');
    }
  } else if (snapshot.owner.toString() !== userId.toString()) {
    throw new HttpError(404, 'SNAPSHOT_NOT_FOUND', 'Snapshot not found');
  }

  return snapshot;
}

async function persistSnapshot({ owner, team, name, sessionId, folderPath }) {
  const contentChecksum = await s3ArchiveService.calculateWorkspaceContentHash(folderPath);

  if (team) {
    const existing = await Snapshot.findOne({ team, checksum: contentChecksum });
    if (existing) {
      throw new HttpError(409, 'CODE_ALREADY_SAVED', 'Code already saved to team');
    }
  } else {
    const existing = await Snapshot.findOne({ owner, team: null, checksum: contentChecksum });
    if (existing) {
      throw new HttpError(409, 'CODE_ALREADY_SAVED', 'Code already saved to cloud');
    }
  }

  const snapshotId = new mongoose.Types.ObjectId();
  const scope = team ? `teams/${team}` : `users/${owner}`;
  const s3Key = `snapshots/${scope}/${snapshotId}.zip`;
  let shouldRollback = true;

  try {
    const archiveMetadata = await s3ArchiveService.uploadFolderAsArchive({
      folderPath,
      s3Key,
      metadata: {
        owner,
        snapshot: snapshotId,
        'source-session': sessionId,
        ...(team ? { team } : {})
      }
    });
    const snapshot = await Snapshot.create({
      _id: snapshotId,
      owner,
      team: team || null,
      s3Key,
      name,
      ...archiveMetadata
    });
    await snapshot.populate('owner', '_id email displayName');
    shouldRollback = false;
    return snapshot;
  } catch (error) {
    if (shouldRollback) {
      try {
        await s3ArchiveService.deleteArchive(s3Key);
      } catch (rollbackError) {
        console.error(
          `[Snapshot] Failed to roll back S3 object ${s3Key}:`,
          rollbackError.message
        );
      }
    }
    throw error;
  }
}

async function getMainDashboard(req, res, next) {
  try {
    const [personalSnapshots, teams] = await Promise.all([
      Snapshot.find({ owner: req.user._id, team: null })
        .select('-s3Key')
        .sort({ timestamp: -1 })
        .lean(),
      Team.find({ members: req.user._id })
        .select('name teamCode owner members createdAt updatedAt')
        .sort({ updatedAt: -1 })
        .lean()
    ]);

    return res.status(200).json({ personalSnapshots, teams });
  } catch (error) {
    return next(error);
  }
}

async function createWorkspaceSession(req, res, next) {
  try {
    const { sessionId } = createOwnedSession(req.user._id.toString());
    return res.status(201).json({ sessionId, tree: [] });
  } catch (error) {
    return next(error);
  }
}

async function savePersonalSnapshot(req, res, next) {
  try {
    const name = normalizeSnapshotName(req.body?.name);
    const sessionId = sessionManager.sanitizeSessionId(req.body?.sessionId);
    const folderPath = getOwnedSessionDirectory(req.user._id, sessionId);
    const snapshot = await persistSnapshot({
      owner: req.user._id,
      team: null,
      name,
      sessionId,
      folderPath
    });

    return res.status(201).json({ snapshot: toPublicSnapshot(snapshot) });
  } catch (error) {
    return next(error);
  }
}

async function saveTeamSnapshot(req, res, next) {
  try {
    const team = await requireTeamMembership(req.params.teamId, req.user._id);
    const name = normalizeSnapshotName(req.body?.name);
    const sessionId = sessionManager.sanitizeSessionId(req.body?.sessionId);
    const folderPath = getOwnedSessionDirectory(req.user._id, sessionId);
    const snapshot = await persistSnapshot({
      owner: req.user._id,
      team: team._id,
      name,
      sessionId,
      folderPath
    });

    return res.status(201).json({ snapshot: toPublicSnapshot(snapshot) });
  } catch (error) {
    return next(error);
  }
}

async function getSnapshotTree(req, res, next) {
  try {
    const snapshot = await getAuthorizedSnapshot(
      req.params.snapshotId,
      req.user._id
    );
    const tree = await s3ArchiveService.getArchiveTree(snapshot.s3Key);

    return res.status(200).json({
      snapshot: toPublicSnapshot(snapshot),
      tree
    });
  } catch (error) {
    return next(error);
  }
}

async function getSnapshotFile(req, res, next) {
  try {
    const snapshot = await getAuthorizedSnapshot(
      req.params.snapshotId,
      req.user._id
    );
    const content = await s3ArchiveService.readArchiveFile(
      snapshot.s3Key,
      req.query.path
    );

    return res.status(200).json({ path: req.query.path, content });
  } catch (error) {
    return next(error);
  }
}

async function downloadSnapshot(req, res, next) {
  try {
    const snapshot = await getAuthorizedSnapshot(
      req.params.snapshotId,
      req.user._id
    );
    const object = await s3ArchiveService.getArchiveObject(snapshot.s3Key);
    if (!object.Body) {
      throw new HttpError(502, 'EMPTY_S3_OBJECT', 'Snapshot archive is empty');
    }

    const safeName = snapshot.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName || 'snapshot'}.zip"`
    );
    if (object.ContentLength !== undefined) {
      res.setHeader('Content-Length', object.ContentLength);
    }

    await pipeline(object.Body, res);
  } catch (error) {
    return next(error);
  }
}

async function openSnapshot(req, res, next) {
  let sessionId;
  try {
    const snapshot = await getAuthorizedSnapshot(
      req.params.snapshotId,
      req.user._id
    );
    const session = createOwnedSession(req.user._id.toString());
    sessionId = session.sessionId;
    await s3ArchiveService.restoreArchiveToFolder(
      snapshot.s3Key,
      session.folderPath
    );
    const tree = sessionManager.getDirectoryTree(sessionId);

    return res.status(201).json({
      sessionId,
      snapshot: toPublicSnapshot(snapshot),
      tree
    });
  } catch (error) {
    if (sessionId) sessionManager.destroySession(sessionId);
    return next(error);
  }
}

module.exports = {
  createWorkspaceSession,
  downloadSnapshot,
  getMainDashboard,
  getSnapshotFile,
  getSnapshotTree,
  openSnapshot,
  savePersonalSnapshot,
  saveTeamSnapshot
};
