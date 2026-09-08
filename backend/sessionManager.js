const fs = require('fs');
const path = require('path');

const SESSIONS_ROOT = path.join(__dirname, 'sessions');
if (!fs.existsSync(SESSIONS_ROOT)) {
  fs.mkdirSync(SESSIONS_ROOT, { recursive: true });
}

// In-memory registry for sessions
const sessions = new Map();
// In-memory grace timers for disconnects
const disconnectTimers = new Map();

const GRACE_PERIOD_MS = 15 * 60 * 1000; // 15 minutes
const MAX_SESSION_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours

/**
 * Validate and sanitize session ID
 */
function sanitizeSessionId(sessionId) {
  if (!sessionId || typeof sessionId !== 'string') {
    throw new Error('Invalid session ID');
  }
  const cleanId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) throw new Error('Invalid session ID');
  return cleanId;
}

/**
 * Get or create session directory
 */
function getSessionDir(sessionId) {
  const cleanId = sanitizeSessionId(sessionId);
  const sessionDir = path.join(SESSIONS_ROOT, cleanId);
  if (!fs.existsSync(sessionDir)) {
    fs.mkdirSync(sessionDir, { recursive: true });
  }
  touchSession(cleanId);
  return sessionDir;
}

/**
 * Safely resolve a path within the session directory, preventing path traversal
 */
function resolveSessionPath(sessionId, relativePath = '') {
  const sessionDir = getSessionDir(sessionId);
  const safeRelative = relativePath.replace(/^(\.\.[\/\\])+/, '');
  const resolved = path.resolve(sessionDir, safeRelative);
  if (!resolved.startsWith(sessionDir)) {
    throw new Error('Access denied: Path traversal detected');
  }
  return resolved;
}

/**
 * Update session last active time
 */
function touchSession(sessionId) {
  const cleanId = sanitizeSessionId(sessionId);
  const existing = sessions.get(cleanId) || {};
  sessions.set(cleanId, {
    ...existing,
    id: cleanId,
    lastActive: Date.now(),
    dir: path.join(SESSIONS_ROOT, cleanId)
  });
}

/**
 * Recursively read directory tree
 */
function getDirectoryTree(sessionId, subPath = '') {
  const baseDir = getSessionDir(sessionId);
  const targetDir = resolveSessionPath(sessionId, subPath);

  if (!fs.existsSync(targetDir)) return [];

  const entries = fs.readdirSync(targetDir, { withFileTypes: true });
  const tree = [];

  for (const entry of entries) {
    // Ignore heavy or hidden folders
    if (['node_modules', '.git', '.DS_Store', 'dist', 'build', '.idea', '.vscode'].includes(entry.name)) {
      continue;
    }

    const fullPath = path.join(targetDir, entry.name);
    const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');

    if (entry.isDirectory()) {
      tree.push({
        name: entry.name,
        path: relPath,
        type: 'directory',
        children: getDirectoryTree(sessionId, relPath)
      });
    } else if (entry.isFile()) {
      const stats = fs.statSync(fullPath);
      tree.push({
        name: entry.name,
        path: relPath,
        type: 'file',
        size: stats.size,
        updatedAt: stats.mtime
      });
    }
  }

  // Sort directories first, then files alphabetically
  return tree.sort((a, b) => {
    if (a.type === b.type) return a.name.localeCompare(b.name);
    return a.type === 'directory' ? -1 : 1;
  });
}

/**
 * Save / update a file in the session
 */
function saveFile(sessionId, relativePath, content = '') {
  const filePath = resolveSessionPath(sessionId, relativePath);
  const parentDir = path.dirname(filePath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  fs.writeFileSync(filePath, content, 'utf-8');
  touchSession(sessionId);
  return { path: relativePath, size: Buffer.byteLength(content) };
}

/**
 * Create a new folder in the session
 */
function createFolder(sessionId, relativePath) {
  const folderPath = resolveSessionPath(sessionId, relativePath);
  if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath, { recursive: true });
  }
  touchSession(sessionId);
  return { path: relativePath };
}

/**
 * Batch upload multiple files/folders from device import
 */
function uploadBatch(sessionId, files = []) {
  touchSession(sessionId);
  const results = [];
  for (const item of files) {
    if (item.path && item.content !== undefined) {
      const saved = saveFile(sessionId, item.path, item.content);
      results.push(saved);
    }
  }
  return results;
}

/**
 * Delete a file or folder recursively
 */
function deletePath(sessionId, relativePath) {
  const targetPath = resolveSessionPath(sessionId, relativePath);
  if (!fs.existsSync(targetPath)) {
    return { success: false, message: 'Path not found' };
  }
  const stats = fs.statSync(targetPath);
  if (stats.isDirectory()) {
    fs.rmSync(targetPath, { recursive: true, force: true });
  } else {
    fs.unlinkSync(targetPath);
  }
  touchSession(sessionId);
  return { success: true, path: relativePath };
}

/**
 * Read content of a specific file
 */
function readFile(sessionId, relativePath) {
  const filePath = resolveSessionPath(sessionId, relativePath);
  if (!fs.existsSync(filePath)) {
    throw new Error('File not found');
  }
  touchSession(sessionId);
  return fs.readFileSync(filePath, 'utf-8');
}

/**
 * Delete session folder and clean in-memory records
 */
function destroySession(sessionId) {
  const cleanId = sanitizeSessionId(sessionId);
  const sessionDir = path.join(SESSIONS_ROOT, cleanId);
  try {
    if (fs.existsSync(sessionDir)) {
      fs.rmSync(sessionDir, { recursive: true, force: true });
      console.log(`[GC] Cleaned up session directory: ${cleanId}`);
    }
  } catch (err) {
    console.error(`[GC] Error destroying session directory ${cleanId}:`, err);
  }
  sessions.delete(cleanId);
  disconnectTimers.delete(cleanId);
}

/**
 * Disconnect Grace Timer
 */
function scheduleDisconnectGrace(sessionId, onExpireCallback) {
  const cleanId = sanitizeSessionId(sessionId);
  if (disconnectTimers.has(cleanId)) {
    clearTimeout(disconnectTimers.get(cleanId));
  }

  const timer = setTimeout(() => {
    console.log(`[GC] Grace period expired for session: ${cleanId}`);
    if (typeof onExpireCallback === 'function') {
      try {
        onExpireCallback(cleanId);
      } catch (e) {
        console.error(`[GC] Callback error on session expiry:`, e);
      }
    }
    destroySession(cleanId);
  }, GRACE_PERIOD_MS);

  disconnectTimers.set(cleanId, timer);
}

/**
 * Cancel Disconnect Grace Timer upon reconnection
 */
function cancelDisconnectGrace(sessionId) {
  try {
    const cleanId = sanitizeSessionId(sessionId);
    if (disconnectTimers.has(cleanId)) {
      clearTimeout(disconnectTimers.get(cleanId));
      disconnectTimers.delete(cleanId);
      console.log(`[GC] Reconnected: Disconnect grace cancelled for session: ${cleanId}`);
    }
    touchSession(cleanId);
  } catch (e) {
    // ignore
  }
}

/**
 * Background TTL Reaper
 */
function startTTLReaper(onExpireCallback) {
  setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions.entries()) {
      if (now - session.lastActive > MAX_SESSION_AGE_MS) {
        console.log(`[GC] TTL Reaper purging stale session: ${id}`);
        if (typeof onExpireCallback === 'function') {
          try {
            onExpireCallback(id);
          } catch (e) {
            // ignore
          }
        }
        destroySession(id);
      }
    }
  }, 30 * 60 * 1000); // Check every 30 mins
}

module.exports = {
  SESSIONS_ROOT,
  sanitizeSessionId,
  getSessionDir,
  resolveSessionPath,
  touchSession,
  getDirectoryTree,
  saveFile,
  createFolder,
  uploadBatch,
  deletePath,
  readFile,
  destroySession,
  scheduleDisconnectGrace,
  cancelDisconnectGrace,
  startTTLReaper
};
