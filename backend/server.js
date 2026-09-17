const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const os = require('os');

const { connectDatabase, disconnectDatabase } = require('./config/database');
const authRoutes = require('./routes/authRoutes');
const executionRoutes = require('./routes/executionRoutes');
const teamRoutes = require('./routes/teamRoutes');
const workspaceRoutes = require('./routes/workspaceRoutes');
const { validateAuthConfiguration } = require('./services/authService');
const { validateS3Configuration } = require('./services/s3ArchiveService');
const sessionManager = require('./sessionManager');
const dockerController = require('./dockerController');

const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = express();
app.set('trust proxy', 1);
app.use(
  cors({
    credentials: true,
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error('Origin is not allowed by CORS'));
    }
  })
);
app.use(express.json({ limit: '50mb' })); // Support larger batch folder imports
app.use(cookieParser());
app.use('/api/auth', authRoutes);
app.use('/api/execute', executionRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/workspace', workspaceRoutes);

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "DELETE"]
  }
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

app.use((error, _req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  let statusCode = Number.isInteger(error.statusCode)
    ? error.statusCode
    : 500;
  let errorCode = error.code;

  if (error.name === 'ValidationError' || error.name === 'CastError') {
    statusCode = 400;
    errorCode = 'VALIDATION_ERROR';
  } else if (error.code === 11000) {
    statusCode = 409;
    errorCode = 'RESOURCE_ALREADY_EXISTS';
  }
  if (statusCode >= 500) {
    console.error('[HTTP] Unhandled request error:', error);
  }

  const response = {
    error: {
      code: errorCode || 'INTERNAL_SERVER_ERROR',
      message:
        statusCode >= 500 ? 'An unexpected error occurred' : error.message
    }
  };
  if (statusCode < 500 && error.details) {
    response.error.details = error.details;
  }

  return res.status(statusCode).json(response);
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

async function startServer() {
  try {
    validateAuthConfiguration();
    validateS3Configuration();
    await connectDatabase();

    const dockerStatus = await dockerController.initDocker();
    console.log(
      `[Startup] Docker Sandbox ready: ${dockerStatus ? 'YES' : 'NO (Fallback Active)'}`
    );

    sessionManager.startTTLReaper((expiredSessionId) => {
      dockerController.cleanupSessionContainers(expiredSessionId);
    });

    server.listen(PORT, () => {
      console.log(`NexCode Backend running on http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('[Startup] Failed to start NexCode:', error.message);
    process.exitCode = 1;
  }
}

async function shutdown(signal) {
  console.log(`[Shutdown] ${signal} received`);

  io.close();
  server.close(async () => {
    try {
      await disconnectDatabase();
      process.exit(0);
    } catch (error) {
      console.error('[Shutdown] Failed to close cleanly:', error.message);
      process.exit(1);
    }
  });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

startServer();
