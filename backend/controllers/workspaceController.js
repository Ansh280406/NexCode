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

function normalizeWorkspaceName(name) {
  const normalized = typeof name === 'string' ? name.trim() : '';
  if (!normalized || normalized.length > 80) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Workspace name must be between 1 and 80 characters'
    );
  }
  if (
    normalized === '.' ||
    normalized === '..' ||
    /[<>:"/\\|?*\u0000-\u001F]/.test(normalized) ||
    /[. ]$/.test(normalized)
  ) {
    throw new HttpError(
      400,
      'VALIDATION_ERROR',
      'Workspace name contains characters that cannot be used in a folder name'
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
  if (!result.team) {
    result.workspaceId ||= result._id;
    result.version ||= 1;
  }
  return result;
}

function personalWorkspaceFilter(owner, workspaceId) {
  return {
    owner,
    team: null,
    $or: [
      { workspaceId },
      { _id: workspaceId, workspaceId: null }
    ]
  };
}

async function resolvePersonalWorkspace(owner, workspaceId) {
  assertObjectId(workspaceId, 'Workspace ID');
  const anchor = await Snapshot.findOne({
    owner,
    team: null,
    $or: [{ _id: workspaceId }, { workspaceId }]
  });
  if (!anchor) {
    throw new HttpError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found');
  }

  const canonicalId = anchor.workspaceId || anchor._id;
  return {
    anchor,
    canonicalId,
    filter: personalWorkspaceFilter(owner, canonicalId)
  };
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

async function persistSnapshot({
  owner,
  team,
  name,
  sessionId,
  folderPath,
  workspaceId,
  version = 1
}) {
  const contentChecksum = await s3ArchiveService.calculateWorkspaceContentHash(folderPath);

  if (team) {
    const existing = await Snapshot.findOne({ team, checksum: contentChecksum });
    if (existing) {
      throw new HttpError(409, 'CODE_ALREADY_SAVED', 'Code already saved to team');
    }
  } else if (workspaceId) {
    const existing = await Snapshot.findOne({
      ...personalWorkspaceFilter(owner, workspaceId),
      checksum: contentChecksum
    });
    if (existing) {
      throw new HttpError(
        409,
        'WORKSPACE_VERSION_UNCHANGED',
        'This workspace version has already been saved'
      );
    }
  }

  const snapshotId = new mongoose.Types.ObjectId();
  const resolvedWorkspaceId = team ? null : (workspaceId || snapshotId);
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
      workspaceId: resolvedWorkspaceId,
      version: team ? undefined : version,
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
    const [personalVersions, teams] = await Promise.all([
      Snapshot.find({ owner: req.user._id, team: null })
        .select('-s3Key')
        .sort({ timestamp: -1 })
        .lean(),
      Team.find({ members: req.user._id })
        .select('name teamCode owner members createdAt updatedAt')
        .sort({ updatedAt: -1 })
        .lean()
    ]);

    const workspaceMap = new Map();
    for (const version of personalVersions) {
      const workspaceId = (version.workspaceId || version._id).toString();
      const current = workspaceMap.get(workspaceId);
      if (!current) {
        workspaceMap.set(workspaceId, {
          ...toPublicSnapshot(version),
          workspaceId,
          versionCount: 1
        });
      } else {
        current.versionCount += 1;
      }
    }
    const personalSnapshots = Array.from(workspaceMap.values());

    const currentUserId = req.user._id.toString();
    const dashboardTeams = teams.map((team) => ({
      ...team,
      isOwner: team.owner.toString() === currentUserId
    }));

    return res.status(200).json({
      personalSnapshots,
      teams: dashboardTeams
    });
  } catch (error) {
    return next(error);
  }
}

async function createWorkspaceSession(req, res, next) {
  try {
    const workspaceName = normalizeWorkspaceName(req.body?.name);
    const { sessionId } = createOwnedSession(req.user._id.toString());
    sessionManager.createFolder(sessionId, workspaceName);
    const tree = sessionManager.getDirectoryTree(sessionId);
    return res.status(201).json({
      sessionId,
      workspaceName,
      rootPath: workspaceName,
      tree
    });
  } catch (error) {
    return next(error);
  }
}

async function savePersonalSnapshot(req, res, next) {
  try {
    const name = normalizeWorkspaceName(req.body?.name);
    const sessionId = sessionManager.sanitizeSessionId(req.body?.sessionId);
    const folderPath = getOwnedSessionDirectory(req.user._id, sessionId);
    let workspaceId;
    let version = 1;

    if (req.body?.workspaceId) {
      const workspace = await resolvePersonalWorkspace(
        req.user._id,
        req.body.workspaceId
      );
      workspaceId = workspace.canonicalId;
      const latestVersion = await Snapshot.findOne(workspace.filter)
        .sort({ version: -1, timestamp: -1 })
        .select('version')
        .lean();
      version = (latestVersion?.version || 1) + 1;
    }

    const snapshot = await persistSnapshot({
      owner: req.user._id,
      team: null,
      name,
      sessionId,
      folderPath,
      workspaceId,
      version
    });

    if (workspaceId) {
      await Snapshot.updateMany(
        personalWorkspaceFilter(req.user._id, workspaceId),
        { $set: { name } },
        { runValidators: true }
      );
    }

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

async function getWorkspaceVersions(req, res, next) {
  try {
    const workspace = await resolvePersonalWorkspace(
      req.user._id,
      req.params.workspaceId
    );
    const versions = await Snapshot.find(workspace.filter)
      .select('-s3Key')
      .sort({ version: -1, timestamp: -1 })
      .lean();

    return res.status(200).json({
      workspaceId: workspace.canonicalId,
      versions: versions.map(toPublicSnapshot)
    });
  } catch (error) {
    return next(error);
  }
}

async function renamePersonalWorkspace(req, res, next) {
  try {
    const name = normalizeWorkspaceName(req.body?.name);
    const workspace = await resolvePersonalWorkspace(
      req.user._id,
      req.params.workspaceId
    );
    await Snapshot.updateMany(
      workspace.filter,
      { $set: { name } },
      { runValidators: true }
    );

    return res.status(200).json({
      message: 'Workspace renamed',
      name,
      workspaceId: workspace.canonicalId
    });
  } catch (error) {
    return next(error);
  }
}

async function restoreWorkspaceVersion(req, res, next) {
  let destinationKey;
  let shouldRollback = false;
  try {
    assertObjectId(req.params.snapshotId, 'Version ID');
    const workspace = await resolvePersonalWorkspace(
      req.user._id,
      req.params.workspaceId
    );
    const source = await Snapshot.findOne({
      ...workspace.filter,
      _id: req.params.snapshotId
    });
    if (!source) {
      throw new HttpError(404, 'VERSION_NOT_FOUND', 'Workspace version not found');
    }

    const latest = await Snapshot.findOne(workspace.filter)
      .sort({ version: -1, timestamp: -1 });
    const snapshotId = new mongoose.Types.ObjectId();
    destinationKey = `snapshots/users/${req.user._id}/${snapshotId}.zip`;
    await s3ArchiveService.copyArchive(source.s3Key, destinationKey);
    shouldRollback = true;

    const restored = await Snapshot.create({
      _id: snapshotId,
      owner: req.user._id,
      team: null,
      workspaceId: workspace.canonicalId,
      version: (latest?.version || 1) + 1,
      s3Key: destinationKey,
      name: latest?.name || source.name,
      archiveSize: source.archiveSize,
      fileCount: source.fileCount,
      checksum: source.checksum
    });
    await restored.populate('owner', '_id email displayName');
    shouldRollback = false;

    return res.status(201).json({ snapshot: toPublicSnapshot(restored) });
  } catch (error) {
    if (destinationKey && shouldRollback) {
      try {
        await s3ArchiveService.deleteArchive(destinationKey);
      } catch (rollbackError) {
        console.error(
          `[Snapshot] Failed to roll back restored archive ${destinationKey}:`,
          rollbackError.message
        );
      }
    }
    return next(error);
  }
}

async function deletePersonalSnapshot(req, res, next) {
  try {
    const workspace = await resolvePersonalWorkspace(
      req.user._id,
      req.params.snapshotId
    );
    const versions = await Snapshot.find(workspace.filter).select('s3Key');
    for (const version of versions) {
      await s3ArchiveService.deleteArchive(version.s3Key);
    }
    await Snapshot.deleteMany(workspace.filter);

    return res.status(200).json({
      message: 'Workspace deleted',
      workspaceId: workspace.canonicalId
    });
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
  deletePersonalSnapshot,
  downloadSnapshot,
  getMainDashboard,
  getSnapshotFile,
  getSnapshotTree,
  getWorkspaceVersions,
  openSnapshot,
  renamePersonalWorkspace,
  restoreWorkspaceVersion,
  savePersonalSnapshot,
  saveTeamSnapshot
};
