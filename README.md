# ⚡ NexCode — Zero-Setup Cloud IDE & Multi-Language Container Sandbox

> A high-performance, browser-based coding sandbox and real-time execution engine built for hackathons, education, and rapid prototyping.

---

## 🌟 Overview & Value Proposition

**NexCode** eliminates the traditional pain points of developer onboarding and multi-language toolchain installation. Instead of requiring developers to manually install Gigabytes of compilers, JDKs, Node runtimes, and environment variables ("it works on my machine" syndrome), NexCode provides:

- **Instant Zero-Setup Coding**: Code in JavaScript (Node.js), C (GCC), Java (OpenJDK), and Python directly in your browser.
- **VS Code-Grade Monaco Editor**: Rich syntax highlighting, autocomplete, themes, minimap, multi-tab file management with breadcrumbs, and keyboard shortcuts (`Ctrl+S`, `Ctrl+Enter`).
- **VS Code Hierarchical Multi-File Tree**: Nested folders/subfolders and dual-strategy **"Open Folder"** / **"Open File"** directly from your local device.
- **Isolated Per-Session Workspaces**: Automatic session creation with anti-traversal security and a background Garbage Collector (15-min disconnect grace period + 2-hr TTL reaper).
- **Docker Container Sandbox (`nexcode-env`)**: Pre-baked Ubuntu 22.04 environment enforcing **1.0 vCPU**, **256MB RAM**, and a **10-second watchdog execution timeout**.
- **Interactive Low-Latency Web Terminal**: Real-time bi-directional streaming powered by `xterm.js`, `Socket.IO`, and `dockerode`.

---

## 🏛️ System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                   NexCode Web Frontend                     │
│  React 19  │  Monaco Editor (VS Code)  │  xterm.js Terminal │
└──────────────────────────▲───▲──────────────────────────────┘
                           │   │
        REST API (HTTP/JSON)   │ WebSocket Events (Bi-directional)
         [Save/Create/List]   │ [terminal-input / terminal-output]
                           │   │
┌──────────────────────────▼───▼──────────────────────────────┐
│                    Node.js Backend Engine                   │
│         Express Server   │   Socket.IO Bridge Server        │
└──────────────────────────────┬──────────────────────────────┘
                               │
             Dockerode Container Stream Attach
                               │
            ┌──────────────────┴──────────────────┐
            ▼                                     ▼
┌───────────────────────────┐         ┌───────────────────────────┐
│     Local Host Terminal   │   OR    │   Docker Container Sandbox│
│ (PowerShell / Linux Bash) │         │ (Ubuntu 22.04 + GCC/Java) │
└───────────────────────────┘         └───────────────────────────┘
```

### Core Stack Components:
1. **Frontend**: Vite, React 19, `@monaco-editor/react`, `xterm`, `socket.io-client`.
2. **Backend**: Node.js, Express, Socket.IO, `dockerode`, `node-pty`, CORS.
3. **Sandbox**: Dockerfile (Ubuntu 22.04 LTS, `gcc`, `default-jdk`, `nodejs 20.x`).

---

## 🚀 Quick Start (Local Setup)

### 1. Prerequisites
- **Node.js** (v18 or higher)
- **npm** (v9 or higher)
- **Docker Desktop** *(Optional, for container sandbox)*

### 2. Install Dependencies

```bash
# Clone the repository
git clone https://github.com/Ansh280406/NexCode.git
cd NexCode

# Install Frontend dependencies
npm install

# Install Backend dependencies
cd backend
npm install
cd ..
```

### 3. Run the Development Servers

In terminal 1 (Backend Server):
```bash
cd backend
node server.js
# Runs on http://localhost:3000
```

In terminal 2 (Frontend Client):
```bash
npm run dev
# Runs on http://localhost:5173
```

Open your browser and navigate to **`http://localhost:5173`**.

---

## 🐳 Docker Sandbox Environment

To build and run the secure, isolated Ubuntu container sandbox:

### 1. Build the Docker Image
```bash
docker build -t nexcode-env .
```

### 2. Run the Container with Workspace Mount
```bash
docker run -it --rm -v "${PWD}/workspace:/workspace" nexcode-env
```

Inside this isolated container, you have immediate access to:
- `gcc --version` (C/C++ Compiler)
- `javac -version` / `java -version` (Java 17 OpenJDK)
- `node -v` / `npm -v` (Node.js 20 LTS)

---

## ⌨️ Productivity Shortcuts

| Keybinding | Action |
| :--- | :--- |
| `Ctrl + S` / `Cmd + S` | **Save active file** to the workspace |
| `Ctrl + Enter` / `Cmd + Enter` | **Save & Execute code** in the live terminal |
| `📂 Open Folder` | Open local project directory from your computer |
| `+📄` / `+📁` | Create new file or folder inside any path |
| `🗑️` | In-app delete confirmation modal |

---

## 📡 API & WebSocket Reference

### HTTP Endpoints
- `GET /api/session/:sessionId/tree` — Returns hierarchical folder and file tree.
- `POST /api/session/:sessionId/file` — Body: `{ path: string, content: string }` saves content.
- `POST /api/session/:sessionId/folder` — Body: `{ path: string }` creates folder.
- `POST /api/session/:sessionId/upload-batch` — Body: `{ files: Array<{path, content}> }` batch imports project.
- `DELETE /api/session/:sessionId/path` — Removes a file or folder recursively.
- `GET /api/status` — Returns server OS, node version, and Docker sandbox status.

### WebSocket Events
- `terminal-input` *(Client -> Server)*: User keystrokes piped into container bash.
- `terminal-output` *(Server -> Client)*: Terminal stdout/stderr streamed to browser.
- `run-command` *(Client -> Server)*: Trigger execution of compile & run commands.
- `terminal-resize` *(Client -> Server)*: Sync column and row count for PTY terminal window.

---

## 🤝 Contribution Guidelines

1. **Pull the latest changes**:
   ```bash
   git switch main
   git pull origin main
   ```
2. **Create a feature branch**:
   ```bash
   git switch -c feature-name
   ```
3. **Commit and push**:
   ```bash
   git add .
   git commit -m "feat: description"
   git push -u origin feature-name
   ```
4. **Create a Pull Request** on GitHub!
