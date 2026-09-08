const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const os = require('os');
const path = require('path');

const sessionManager = require('./sessionManager');
const dockerController = require('./dockerController');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' })); // Support larger batch folder imports

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST", "DELETE"]
  }
});

// Initialize Docker Daemon connection on startup
dockerController.initDocker().then(status => {
  console.log(`[Startup] Docker Sandbox ready: ${status ? 'YES' : 'NO (Fallback Active)'}`);
});

// Start background Session TTL Reaper
sessionManager.startTTLReaper((expiredSessionId) => {
  dockerController.cleanupSessionContainers(expiredSessionId);
});

// --- REST API ENDPOINTS ---

/**
 * 1. Get Directory Tree for a Session
 */
app.get('/api/session/:sessionId/tree', (req, res) => {
  try {
    const { sessionId } = req.params;
    const tree = sessionManager.getDirectoryTree(sessionId);
    res.json({ sessionId, tree });
  } catch (err) {
    console.error('Error getting tree:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 2. Save / Update File in a Session
 */
app.post('/api/session/:sessionId/file', (req, res) => {
  try {
    const { sessionId } = req.params;
    const { path: filePath, content = '' } = req.body;

    if (!filePath) {
      return res.status(400).json({ error: 'File path is required' });
    }

    const saved = sessionManager.saveFile(sessionId, filePath, content);
    res.json({ message: 'File saved', ...saved });
  } catch (err) {
    console.error('Error saving file:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 3. Create a Folder in a Session
 */
app.post('/api/session/:sessionId/folder', (req, res) => {
  try {
    const { sessionId } = req.params;
    const { path: folderPath } = req.body;

    if (!folderPath) {
      return res.status(400).json({ error: 'Folder path is required' });
    }

    const created = sessionManager.createFolder(sessionId, folderPath);
    res.status(201).json({ message: 'Folder created', ...created });
  } catch (err) {
    console.error('Error creating folder:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 4. Batch Upload Multiple Files / Folders (Device Import)
 */
app.post('/api/session/:sessionId/upload-batch', (req, res) => {
  try {
    const { sessionId } = req.params;
    const { files = [] } = req.body;

    if (!Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'Files array is required' });
    }

    const results = sessionManager.uploadBatch(sessionId, files);
    const tree = sessionManager.getDirectoryTree(sessionId);
    res.json({ message: `Uploaded ${results.length} files`, count: results.length, tree });
  } catch (err) {
    console.error('Error in batch upload:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * 5. Read File Content
 */
app.get('/api/session/:sessionId/content', (req, res) => {
  try {
    const { sessionId } = req.params;
    const filePath = req.query.path;

    if (!filePath) {
      return res.status(400).json({ error: 'Path query param is required' });
    }

    const content = sessionManager.readFile(sessionId, filePath);
    res.json({ path: filePath, content });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

/**
 * 6. Delete File or Folder Recursively
 */
app.delete('/api/session/:sessionId/path', (req, res) => {
  try {
    const { sessionId } = req.params;
    const { path: targetPath } = req.body;

    if (!targetPath) {
      return res.status(400).json({ error: 'Target path is required' });
    }

    const result = sessionManager.deletePath(sessionId, targetPath);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * 7. System Status API (Includes Docker details)
 */
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    platform: os.platform(),
    release: os.release(),
    architecture: os.arch(),
    nodeVersion: process.version,
    docker: dockerController.getDockerStatus()
  });
});

// --- WEBSOCKET TERMINAL BRIDGE ---

io.on('connection', async (socket) => {
  const sessionId = socket.handshake.query.sessionId || 'default-session';
  console.log(`[Socket] Client connected: ${socket.id} (Session: ${sessionId})`);

  // Cancel any disconnect grace period timer if reconnected
  sessionManager.cancelDisconnectGrace(sessionId);

  // Get isolated session directory
  const sessionDir = sessionManager.getSessionDir(sessionId);

  // Spawn Docker container or fallback PTY attached to socket
  const result = await dockerController.spawnContainerTerminal(sessionId, socket, sessionDir);
  socket.emit('sandbox-info', {
    sessionId,
    executionType: result.type,
    dockerStatus: dockerController.getDockerStatus()
  });

  socket.on('disconnect', () => {
    console.log(`[Socket] Client disconnected: ${socket.id} (Session: ${sessionId})`);
    
    // Start 15-minute grace period before purging session directory
    sessionManager.scheduleDisconnectGrace(sessionId, (expiredId) => {
      dockerController.cleanupSessionContainers(expiredId);
    });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`NexCode Backend running on http://localhost:${PORT}`);
});