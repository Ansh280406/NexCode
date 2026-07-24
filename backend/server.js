const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const os = require('os');
const pty = require('node-pty');

const app = express();
app.use(cors());
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "http://localhost:5173",
    methods: ["GET", "POST"]
  }
});

// Detect the OS to use the correct shell (PowerShell for Windows, bash for Mac/Linux)
const shell = os.platform() === 'win32' ? 'powershell.exe' : 'bash';
const fs = require('fs');
const path = require('path');

// Allow Express to parse JSON bodies
app.use(express.json());

// API Endpoint to save files
app.post('/save', (req, res) => {
  const { fileName, content } = req.body;
  
  if (!fileName || !content) {
    return res.status(400).send('Missing file name or content');
  }

  // Construct the path to the workspace directory
  const filePath = path.join(__dirname, '../workspace', fileName);

  // Write the file to the system
  fs.writeFile(filePath, content, (err) => {
    if (err) {
      console.error('Error saving file:', err);
      return res.status(500).send('Failed to save file');
    }
    console.log(`Saved ${fileName} to workspace.`);
    res.status(200).send('File saved successfully');
  });
});

io.on('connection', (socket) => {
  console.log('Frontend connected to WebSocket:', socket.id);

  // Spawn a real terminal session for this connection
  const ptyProcess = pty.spawn(shell, [], {
    name: 'xterm-color',
    cols: 80,
    rows: 30,
    cwd: process.env.USERPROFILE || process.env.HOME,
    env: process.env
  });

  // 1. Pipe terminal output from the system back to the browser
  ptyProcess.onData((data) => {
    socket.emit('terminal-output', data);
  });

  // 2. Pipe keystrokes from the browser directly into the system terminal
  socket.on('terminal-input', (data) => {
    ptyProcess.write(data);
  });

  socket.on('disconnect', () => {
    console.log('Frontend disconnected, killing terminal process');
    ptyProcess.kill();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`NexCode Backend running on http://localhost:${PORT}`);
});