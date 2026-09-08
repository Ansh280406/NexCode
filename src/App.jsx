import { useState, useEffect, useRef } from 'react';
import Editor from '@monaco-editor/react';
import { Terminal } from 'xterm';
import 'xterm/css/xterm.css';
import { io } from 'socket.io-client';
import './App.css';

// Helper for file icons by extension
function getFileIcon(name = '') {
  if (name.endsWith('.js') || name.endsWith('.jsx')) return '🟨';
  if (name.endsWith('.ts') || name.endsWith('.tsx')) return '🔷';
  if (name.endsWith('.c') || name.endsWith('.cpp') || name.endsWith('.h')) return '🟦';
  if (name.endsWith('.java')) return '🟧';
  if (name.endsWith('.py')) return '🐍';
  if (name.endsWith('.html')) return '🌐';
  if (name.endsWith('.css')) return '🎨';
  if (name.endsWith('.json')) return '📋';
  if (name.endsWith('.md')) return '📝';
  return '📄';
}

function getLanguageForFile(name = '') {
  if (name.endsWith('.js') || name.endsWith('.jsx')) return 'javascript';
  if (name.endsWith('.ts') || name.endsWith('.tsx')) return 'typescript';
  if (name.endsWith('.c') || name.endsWith('.h')) return 'c';
  if (name.endsWith('.cpp')) return 'cpp';
  if (name.endsWith('.java')) return 'java';
  if (name.endsWith('.py')) return 'python';
  if (name.endsWith('.html')) return 'html';
  if (name.endsWith('.css')) return 'css';
  if (name.endsWith('.json')) return 'json';
  if (name.endsWith('.md')) return 'markdown';
  return 'plaintext';
}

// Get or generate session ID
function getOrCreateSessionId() {
  let id = localStorage.getItem('nexcode_session_id');
  if (!id) {
    id = 'user_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
    localStorage.setItem('nexcode_session_id', id);
  }
  return id;
}

// Recursive Tree Node Component
function FileTreeNode({ 
  node, 
  depth = 0, 
  expandedFolders, 
  onToggleFolder, 
  onOpenFile, 
  activeFilePath, 
  onPromptNewFile, 
  onPromptNewFolder, 
  onPromptDelete 
}) {
  const isDir = node.type === 'directory';
  const isExpanded = !!expandedFolders[node.path];
  const isActive = activeFilePath === node.path;

  return (
    <div className="tree-node">
      <div 
        className={`tree-row ${isActive ? 'active' : ''}`}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
        onClick={() => {
          if (isDir) {
            onToggleFolder(node.path);
          } else {
            onOpenFile(node.path);
          }
        }}
      >
        <div className="tree-label">
          {isDir ? (
            <>
              <span className="tree-chevron">{isExpanded ? '▼' : '▶'}</span>
              <span className="tree-icon">📁</span>
              <span>{node.name}</span>
            </>
          ) : (
            <>
              <span className="tree-chevron"></span>
              <span className="tree-icon">{getFileIcon(node.name)}</span>
              <span>{node.name}</span>
            </>
          )}
        </div>

        <div className="tree-actions-hover" onClick={e => e.stopPropagation()}>
          {isDir && (
            <>
              <button 
                className="tree-btn-sm" 
                onClick={() => onPromptNewFile(node.path)}
                title="New File inside folder"
              >
                +📄
              </button>
              <button 
                className="tree-btn-sm" 
                onClick={() => onPromptNewFolder(node.path)}
                title="New Subfolder"
              >
                +📁
              </button>
            </>
          )}
          <button 
            className="tree-btn-sm delete" 
            onClick={() => onPromptDelete(node.path, isDir)}
            title={`Delete ${isDir ? 'Folder' : 'File'}`}
          >
            🗑️
          </button>
        </div>
      </div>

      {isDir && isExpanded && node.children && (
        <div className="tree-children">
          {node.children.map(child => (
            <FileTreeNode
              key={child.path}
              node={child}
              depth={depth + 1}
              expandedFolders={expandedFolders}
              onToggleFolder={onToggleFolder}
              onOpenFile={onOpenFile}
              activeFilePath={activeFilePath}
              onPromptNewFile={onPromptNewFile}
              onPromptNewFolder={onPromptNewFolder}
              onPromptDelete={onPromptDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function App() {
  const [sessionId] = useState(getOrCreateSessionId);
  const [fileTree, setFileTree] = useState([]);
  const [openTabs, setOpenTabs] = useState([]);
  const [activeFilePath, setActiveFilePath] = useState(null);
  const [fileContents, setFileContents] = useState({});
  const [dirtyFiles, setDirtyFiles] = useState({});
  const [expandedFolders, setExpandedFolders] = useState({});

  const [isConnected, setIsConnected] = useState(false);
  const [sandboxInfo, setSandboxInfo] = useState(null);
  const [terminalHeight, setTerminalHeight] = useState(240);
  const [isDragging, setIsDragging] = useState(false);

  // Modals state
  const [showSettings, setShowSettings] = useState(false);
  const [showArchitecture, setShowArchitecture] = useState(false);
  const [newModalTarget, setNewModalTarget] = useState(null); // { type: 'file'|'folder', parentPath: '' }
  const [newItemName, setNewItemName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null); // { path: '', isDir: boolean }

  // Settings
  const [settings, setSettings] = useState({
    theme: 'vs-dark',
    fontSize: 14,
    tabSize: 2,
    wordWrap: 'on',
    minimap: false
  });

  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });

  const terminalRef = useRef(null);
  const termInstance = useRef(null);
  const socketRef = useRef(null);
  const editorRef = useRef(null);
  const folderInputRef = useRef(null);
  const fileInputRef = useRef(null);

  // 1. Fetch File Tree from Session
  const fetchTree = async () => {
    try {
      const res = await fetch(`http://localhost:3000/api/session/${sessionId}/tree`);
      if (res.ok) {
        const data = await res.json();
        setFileTree(data.tree || []);

        // If empty and no tabs open, offer starter templates
        if ((!data.tree || data.tree.length === 0) && openTabs.length === 0) {
          // Initialize with a clean sample file
          await fetch(`http://localhost:3000/api/session/${sessionId}/file`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              path: 'index.js',
              content: "// Welcome to NexCode Zero-Setup Cloud Sandbox\nconsole.log('🚀 Container execution environment ready!');\n"
            })
          });
          const refreshed = await fetch(`http://localhost:3000/api/session/${sessionId}/tree`);
          const refData = await refreshed.json();
          setFileTree(refData.tree || []);
          handleOpenFile('index.js');
        }
      }
    } catch (err) {
      console.warn('Failed to fetch file tree:', err);
    }
  };

  // 2. Open a File into Monaco Tab
  const handleOpenFile = async (relPath) => {
    if (!fileContents[relPath]) {
      try {
        const res = await fetch(`http://localhost:3000/api/session/${sessionId}/content?path=${encodeURIComponent(relPath)}`);
        if (res.ok) {
          const data = await res.json();
          setFileContents(prev => ({ ...prev, [relPath]: data.content }));
        }
      } catch (err) {
        console.error('Failed to load file content:', err);
      }
    }

    if (!openTabs.includes(relPath)) {
      setOpenTabs(prev => [...prev, relPath]);
    }
    setActiveFilePath(relPath);
  };

  // 3. Save Active File
  const handleSaveFile = async (targetPath = activeFilePath) => {
    if (!targetPath) return;
    const content = fileContents[targetPath] !== undefined ? fileContents[targetPath] : '';

    try {
      const res = await fetch(`http://localhost:3000/api/session/${sessionId}/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: targetPath, content })
      });
      if (res.ok) {
        setDirtyFiles(prev => ({ ...prev, [targetPath]: false }));
      }
    } catch (err) {
      console.error('Failed to save file:', err);
    }
  };

  // 4. Run Active Code in Sandbox Container
  const handleRunCode = async () => {
    if (!activeFilePath) return;
    await handleSaveFile(activeFilePath);

    if (!socketRef.current) return;

    let cmd = '';
    const fn = activeFilePath;

    if (fn.endsWith('.js')) {
      cmd = `node "${fn}"`;
    } else if (fn.endsWith('.c')) {
      cmd = `gcc "${fn}" -o main.out && ./main.out`;
    } else if (fn.endsWith('.cpp')) {
      cmd = `g++ "${fn}" -o main.out && ./main.out`;
    } else if (fn.endsWith('.java')) {
      const baseName = fn.split('/').pop().replace('.java', '');
      const dirName = fn.includes('/') ? fn.substring(0, fn.lastIndexOf('/')) : '.';
      cmd = `javac "${fn}" && (cd "${dirName}" && java "${baseName}")`;
    } else if (fn.endsWith('.py')) {
      cmd = `python3 "${fn}" || python "${fn}"`;
    } else {
      cmd = `echo "Executing ${fn}..."`;
    }

    socketRef.current.emit('run-command', cmd);
  };

  // 5. Dual-Strategy: Open Folder from Local Device
  const handleOpenFolder = async () => {
    // Strategy 1: Native showDirectoryPicker (Chrome / Edge / Chromium)
    if (window.showDirectoryPicker) {
      try {
        const dirHandle = await window.showDirectoryPicker();
        const filesToUpload = [];

        async function scanHandle(handle, currentPath = '') {
          for await (const entry of handle.values()) {
            if (['node_modules', '.git', '.DS_Store', 'dist', 'build'].includes(entry.name)) {
              continue;
            }
            const itemPath = currentPath ? `${currentPath}/${entry.name}` : entry.name;
            if (entry.kind === 'file') {
              const file = await entry.getFile();
              const text = await file.text();
              filesToUpload.push({ path: itemPath, content: text });
            } else if (entry.kind === 'directory') {
              await scanHandle(entry, itemPath);
            }
          }
        }

        await scanHandle(dirHandle);

        if (filesToUpload.length > 0) {
          await fetch(`http://localhost:3000/api/session/${sessionId}/upload-batch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: filesToUpload })
          });
          await fetchTree();
          if (filesToUpload[0]) {
            handleOpenFile(filesToUpload[0].path);
          }
        }
        return;
      } catch (err) {
        if (err.name !== 'AbortError') {
          console.warn('showDirectoryPicker fallback triggered:', err);
        } else {
          return; // User cancelled
        }
      }
    }

    // Strategy 2: Fallback webkitdirectory input
    if (folderInputRef.current) {
      folderInputRef.current.click();
    }
  };

  // Fallback Folder Input Handler (Firefox / Safari)
  const handleFolderInputChange = async (e) => {
    const rawFiles = Array.from(e.target.files || []);
    if (rawFiles.length === 0) return;

    const filesToUpload = [];
    for (const file of rawFiles) {
      const relPath = file.webkitRelativePath || file.name;
      // Strip top-level root folder name if desired, or keep relative
      const cleanPath = relPath.includes('/') ? relPath.substring(relPath.indexOf('/') + 1) : relPath;
      if (cleanPath && !cleanPath.includes('node_modules/') && !cleanPath.includes('.git/')) {
        const text = await file.text();
        filesToUpload.push({ path: cleanPath, content: text });
      }
    }

    if (filesToUpload.length > 0) {
      await fetch(`http://localhost:3000/api/session/${sessionId}/upload-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: filesToUpload })
      });
      await fetchTree();
      if (filesToUpload[0]) {
        handleOpenFile(filesToUpload[0].path);
      }
    }
    e.target.value = '';
  };

  // 6. Dual-Strategy: Open Single/Multiple Files from Device
  const handleOpenFilePicker = async () => {
    if (window.showOpenFilePicker) {
      try {
        const handles = await window.showOpenFilePicker({ multiple: true });
        const filesToUpload = [];
        for (const handle of handles) {
          const file = await handle.getFile();
          const text = await file.text();
          filesToUpload.push({ path: file.name, content: text });
        }
        if (filesToUpload.length > 0) {
          await fetch(`http://localhost:3000/api/session/${sessionId}/upload-batch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: filesToUpload })
          });
          await fetchTree();
          handleOpenFile(filesToUpload[0].path);
        }
        return;
      } catch (err) {
        if (err.name !== 'AbortError') {
          console.warn('showOpenFilePicker fallback:', err);
        } else {
          return;
        }
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const handleFileInputChange = async (e) => {
    const rawFiles = Array.from(e.target.files || []);
    const filesToUpload = [];
    for (const file of rawFiles) {
      const text = await file.text();
      filesToUpload.push({ path: file.name, content: text });
    }
    if (filesToUpload.length > 0) {
      await fetch(`http://localhost:3000/api/session/${sessionId}/upload-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: filesToUpload })
      });
      await fetchTree();
      handleOpenFile(filesToUpload[0].path);
    }
    e.target.value = '';
  };

  // 7. Create New File or Folder Modal Confirm
  const handleConfirmCreateItem = async (e) => {
    e?.preventDefault();
    if (!newItemName.trim() || !newModalTarget) return;

    const baseParent = newModalTarget.parentPath ? `${newModalTarget.parentPath}/` : '';
    const fullItemPath = `${baseParent}${newItemName.trim()}`;

    if (newModalTarget.type === 'file') {
      await fetch(`http://localhost:3000/api/session/${sessionId}/file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: fullItemPath, content: '' })
      });
      handleOpenFile(fullItemPath);
    } else {
      await fetch(`http://localhost:3000/api/session/${sessionId}/folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: fullItemPath })
      });
    }

    setNewModalTarget(null);
    setNewItemName('');
    await fetchTree();
  };

  // 8. Delete Confirmation Modal Confirm
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await fetch(`http://localhost:3000/api/session/${sessionId}/path`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: deleteTarget.path })
      });

      // Close tab if open
      const remainingTabs = openTabs.filter(t => t !== deleteTarget.path && !t.startsWith(deleteTarget.path + '/'));
      setOpenTabs(remainingTabs);
      if (activeFilePath && (activeFilePath === deleteTarget.path || activeFilePath.startsWith(deleteTarget.path + '/'))) {
        setActiveFilePath(remainingTabs[0] || null);
      }

      await fetchTree();
    } catch (err) {
      console.error('Delete failed:', err);
    }
    setDeleteTarget(null);
  };

  // 9. Close Editor Tab
  const handleCloseTab = (e, tabPath) => {
    e.stopPropagation();
    const remaining = openTabs.filter(t => t !== tabPath);
    setOpenTabs(remaining);
    if (activeFilePath === tabPath) {
      setActiveFilePath(remaining[remaining.length - 1] || null);
    }
  };

  // 10. Starter Templates Loader
  const handleLoadStarter = async (lang) => {
    let files = [];
    if (lang === 'js') {
      files = [{ path: 'index.js', content: "// JavaScript Demo\nconst calculatePrimes = (max) => {\n  const primes = [];\n  for (let i = 2; i <= max; i++) {\n    if (primes.every(p => i % p !== 0)) primes.push(i);\n  }\n  return primes;\n};\nconsole.log('Primes up to 50:', calculatePrimes(50));\n" }];
    } else if (lang === 'c') {
      files = [{ path: 'main.c', content: "#include <stdio.h>\n\nint fib(int n) {\n    if (n <= 1) return n;\n    return fib(n - 1) + fib(n - 2);\n}\n\nint main() {\n    printf(\"Fibonacci sequence (1-10):\\n\");\n    for (int i = 1; i <= 10; i++) {\n        printf(\"%d \", fib(i));\n    }\n    printf(\"\\n\");\n    return 0;\n}\n" }];
    } else if (lang === 'java') {
      files = [{ path: 'App.java', content: "import java.util.Arrays;\n\npublic class App {\n    public static void main(String[] args) {\n        int[] numbers = {5, 2, 8, 1, 9};\n        Arrays.sort(numbers);\n        System.out.println(\"Sorted Array: \" + Arrays.toString(numbers));\n    }\n}\n" }];
    } else if (lang === 'py') {
      files = [{ path: 'main.py', content: "# Python Stats Demo\nimport math\n\ndata = [12, 15, 18, 22, 29, 35, 42]\nmean = sum(data) / len(data)\nvariance = sum((x - mean) ** 2 for x in data) / len(data)\nprint(f\"Mean: {mean:.2f}, StdDev: {math.sqrt(variance):.2f}\")\n" }];
    }

    if (files.length > 0) {
      await fetch(`http://localhost:3000/api/session/${sessionId}/upload-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files })
      });
      await fetchTree();
      handleOpenFile(files[0].path);
    }
  };

  // Initial mount: load tree and xterm
  useEffect(() => {
    fetchTree();
  }, [sessionId]);

  // Terminal lifecycle
  useEffect(() => {
    if (!terminalRef.current) return;
    terminalRef.current.innerHTML = '';

    const term = new Terminal({
      theme: {
        background: '#090d13',
        foreground: '#e6edf3',
        cursor: '#58a6ff',
        selectionBackground: 'rgba(56, 189, 248, 0.3)',
        black: '#0d1117',
        red: '#ff7b72',
        green: '#3fb950',
        yellow: '#d29922',
        blue: '#58a6ff',
        magenta: '#bc8cff',
        cyan: '#39c5cf',
        white: '#f0f6fc'
      },
      cursorBlink: true,
      fontFamily: 'JetBrains Mono, Fira Code, monospace',
      fontSize: 13,
      lineHeight: 1.2,
      scrollback: 1000
    });

    term.open(terminalRef.current);
    termInstance.current = term;

    term.writeln('\x1b[1;36m=========================================================\x1b[0m');
    term.writeln('\x1b[1;32m  ⚡ NexCode Cloud Sandbox - Ubuntu 22.04 LTS Container\x1b[0m');
    term.writeln('\x1b[90m  Session: ' + sessionId + ' | Memory: 256MB | CPU: 1.0 Core\x1b[0m');
    term.writeln('\x1b[1;36m=========================================================\x1b[0m\r\n');

    const socket = io('http://localhost:3000', {
      query: { sessionId },
      reconnectionAttempts: 5,
      timeout: 3000
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setIsConnected(true);
      term.writeln('\x1b[32m[Sandbox]: Connected to Isolated Container Shell (/workspace)\x1b[0m\r\n');
    });

    socket.on('sandbox-info', (info) => {
      setSandboxInfo(info);
    });

    socket.on('disconnect', () => {
      setIsConnected(false);
    });

    const dataDisposable = term.onData((data) => {
      socket.emit('terminal-input', data);
    });

    const outputHandler = (data) => {
      term.write(data);
    };
    socket.on('terminal-output', outputHandler);

    return () => {
      dataDisposable.dispose();
      socket.off('terminal-output', outputHandler);
      socket.disconnect();
      try {
        term.dispose();
      } catch (e) {}
    };
  }, [sessionId]);

  // Keyboard Shortcuts (Ctrl+S, Ctrl+Enter)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSaveFile();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleRunCode();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeFilePath, fileContents]);

  // Draggable panel divider
  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!isDragging) return;
      const newHeight = window.innerHeight - e.clientY;
      if (newHeight >= 100 && newHeight <= window.innerHeight * 0.7) {
        setTerminalHeight(newHeight);
      }
    };
    const handleMouseUp = () => setIsDragging(false);

    if (isDragging) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging]);

  const activeContent = activeFilePath ? (fileContents[activeFilePath] || '') : '';
  const activeFileName = activeFilePath ? activeFilePath.split('/').pop() : '';
  const activeLang = activeFileName ? getLanguageForFile(activeFileName) : 'plaintext';
  const isCurrentDirty = activeFilePath ? !!dirtyFiles[activeFilePath] : false;

  return (
    <div className="ide-container">
      {/* Hidden File / Folder inputs for browser fallback */}
      <input
        type="file"
        ref={folderInputRef}
        webkitdirectory="true"
        directory="true"
        multiple
        style={{ display: 'none' }}
        onChange={handleFolderInputChange}
      />
      <input
        type="file"
        ref={fileInputRef}
        multiple
        style={{ display: 'none' }}
        onChange={handleFileInputChange}
      />

      {/* 1. TOP NAVBAR */}
      <nav className="navbar">
        <div className="nav-left">
          <div className="brand-badge">
            <div className="brand-logo-icon">⚡</div>
            <span>NexCode</span>
            <span className="brand-tag">Cloud Sandbox</span>
          </div>

          <div className="sandbox-pill">
            <span className="pulse-dot" style={{ backgroundColor: isConnected ? '#10b981' : '#f43f5e' }}></span>
            <span>{isConnected ? 'Docker Container: Active' : 'Connecting...'}</span>
          </div>
        </div>

        <div className="nav-center">
          <button className="btn-open" onClick={handleOpenFolder} title="Open Folder from Local Computer">
            <span>📂</span> Open Folder
          </button>

          <button className="btn-open" onClick={handleOpenFilePicker} title="Open File from Local Computer">
            <span>📄</span> Open File
          </button>

          <button 
            className="btn-run" 
            onClick={handleRunCode}
            disabled={!activeFilePath}
            data-tooltip="Save & Execute in Container (Ctrl + Enter)"
          >
            <span>▶</span> Run Code
          </button>

          <button 
            className={`btn-save ${!isCurrentDirty ? 'saved' : ''}`} 
            onClick={() => handleSaveFile()}
            disabled={!activeFilePath}
            data-tooltip="Save to Isolated Workspace (Ctrl + S)"
          >
            <span>{!isCurrentDirty ? '✓' : '💾'}</span> {!isCurrentDirty ? 'Saved' : 'Save'}
          </button>
        </div>

        <div className="nav-right">
          <div className="sandbox-pill" title="Hardware Limits per Session">
            <span>🐳 1.0 CPU | 256MB RAM</span>
          </div>

          <button 
            className="icon-btn" 
            onClick={() => setShowArchitecture(true)} 
            title="System Architecture & Pitch Guide"
          >
            🎓
          </button>

          <button 
            className="icon-btn" 
            onClick={() => setShowSettings(true)} 
            title="IDE Settings"
          >
            ⚙️
          </button>
        </div>
      </nav>

      {/* 2. MAIN BODY AREA */}
      <div className="ide-body">
        {/* SIDEBAR EXPLORER */}
        <aside className="sidebar">
          <div className="sidebar-header">
            <span className="sidebar-title">
              <span>📁</span> Explorer
            </span>
            <div className="sidebar-actions">
              <button 
                className="sidebar-btn-sm" 
                onClick={() => {
                  setNewModalTarget({ type: 'file', parentPath: '' });
                  setNewItemName('');
                }}
                title="New File at Root"
              >
                +📄
              </button>
              <button 
                className="sidebar-btn-sm" 
                onClick={() => {
                  setNewModalTarget({ type: 'folder', parentPath: '' });
                  setNewItemName('');
                }}
                title="New Folder at Root"
              >
                +📁
              </button>
              <button 
                className="sidebar-btn-sm" 
                onClick={fetchTree}
                title="Refresh File Tree"
              >
                🔄
              </button>
            </div>
          </div>

          {/* Hierarchical Tree Container */}
          <div className="tree-container">
            {fileTree.length > 0 ? (
              fileTree.map(node => (
                <FileTreeNode
                  key={node.path}
                  node={node}
                  depth={0}
                  expandedFolders={expandedFolders}
                  onToggleFolder={(path) => setExpandedFolders(prev => ({ ...prev, [path]: !prev[path] }))}
                  onOpenFile={handleOpenFile}
                  activeFilePath={activeFilePath}
                  onPromptNewFile={(parentPath) => {
                    setNewModalTarget({ type: 'file', parentPath });
                    setNewItemName('');
                  }}
                  onPromptNewFolder={(parentPath) => {
                    setNewModalTarget({ type: 'folder', parentPath });
                    setNewItemName('');
                  }}
                  onPromptDelete={(path, isDir) => setDeleteTarget({ path, isDir })}
                />
              ))
            ) : (
              <div className="empty-explorer">
                <div className="empty-explorer-text">No project folder opened yet.</div>
                <button className="btn-import-sm" onClick={handleOpenFolder}>
                  <span>📂</span> Open Local Project
                </button>
              </div>
            )}
          </div>

          {/* Quick Starter Templates */}
          <div className="templates-section">
            <div className="templates-title">Quick Starter Templates</div>
            <div className="template-pills">
              <span className="template-pill" onClick={() => handleLoadStarter('js')}>+ JS Node</span>
              <span className="template-pill" onClick={() => handleLoadStarter('c')}>+ C GCC</span>
              <span className="template-pill" onClick={() => handleLoadStarter('java')}>+ Java JDK</span>
              <span className="template-pill" onClick={() => handleLoadStarter('py')}>+ Python</span>
            </div>
          </div>
        </aside>

        {/* 3. MAIN WORKSPACE (EDITOR + TERMINAL) */}
        <main className="main-workspace">
          {/* Tabs Bar */}
          <div className="editor-tabs-bar">
            <div className="editor-tabs-container">
              {openTabs.map((tabPath) => {
                const tabName = tabPath.split('/').pop();
                const isTabActive = activeFilePath === tabPath;
                const isTabDirty = !!dirtyFiles[tabPath];

                return (
                  <div 
                    key={tabPath}
                    className={`tab-item ${isTabActive ? 'active' : ''}`}
                    onClick={() => setActiveFilePath(tabPath)}
                    title={tabPath}
                  >
                    <span>{getFileIcon(tabName)}</span>
                    <span>{tabName}</span>
                    {isTabDirty && <span className="tab-dirty-dot"></span>}
                    <button 
                      className="tab-close-btn"
                      onClick={(e) => handleCloseTab(e, tabPath)}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>

            {activeFilePath && (
              <div className="tab-bar-controls">
                <span className="language-indicator">{activeLang}</span>
              </div>
            )}
          </div>

          {/* Path Breadcrumbs Bar */}
          {activeFilePath && (
            <div className="breadcrumbs-bar">
              <span>workspace</span>
              {activeFilePath.split('/').map((seg, i, arr) => (
                <span key={i} className="breadcrumb-segment">
                  <span>/</span>
                  <span style={{ color: i === arr.length - 1 ? '#e6edf3' : '#8b949e' }}>{seg}</span>
                </span>
              ))}
            </div>
          )}

          {/* Monaco Editor */}
          <div className="editor-wrapper">
            {activeFilePath ? (
              <Editor 
                height="100%" 
                language={activeLang} 
                value={activeContent}
                theme={settings.theme}
                onMount={(editor) => {
                  editorRef.current = editor;
                  editor.onDidChangeCursorPosition((e) => {
                    setCursorPos({
                      line: e.position.lineNumber,
                      col: e.position.column
                    });
                  });
                }}
                onChange={(newValue) => {
                  setDirtyFiles(prev => ({ ...prev, [activeFilePath]: true }));
                  setFileContents(prev => ({ ...prev, [activeFilePath]: newValue || '' }));
                }}
                options={{
                  fontSize: settings.fontSize,
                  tabSize: settings.tabSize,
                  wordWrap: settings.wordWrap,
                  minimap: { enabled: settings.minimap },
                  smoothScrolling: true,
                  cursorBlinking: 'smooth',
                  fontFamily: 'JetBrains Mono, Fira Code, monospace',
                  lineNumbers: 'on',
                  renderLineHighlight: 'all',
                  automaticLayout: true,
                  padding: { top: 12, bottom: 12 }
                }}
              />
            ) : (
              <div className="empty-editor-splash">
                <div className="splash-icon">⚡</div>
                <div style={{ fontSize: '18px', fontWeight: 600, color: '#f0f6fc' }}>NexCode Cloud Sandbox</div>
                <div className="splash-shortcuts">
                  <div><span className="splash-key">Open Folder</span> : Import any local code repository</div>
                  <div><span className="splash-key">Ctrl + S</span> : Save active file to container</div>
                  <div><span className="splash-key">Ctrl + Enter</span> : Run code in Ubuntu sandbox</div>
                </div>
              </div>
            )}
          </div>

          {/* Draggable Divider */}
          <div 
            className="panel-divider"
            onMouseDown={() => setIsDragging(true)}
            title="Drag to resize terminal panel"
          />

          {/* 4. TERMINAL PANEL */}
          <div className="terminal-panel" style={{ height: `${terminalHeight}px` }}>
            <div className="terminal-header">
              <div className="terminal-tabs">
                <div className="terminal-tab">
                  <span>💻</span> Ubuntu Container Terminal (bash)
                </div>
              </div>

              <div className="terminal-quick-cmds">
                <span 
                  className="terminal-cmd-badge"
                  onClick={() => socketRef.current?.emit('run-command', 'node index.js')}
                  title="Run node"
                >
                  ⚡ node
                </span>
                <span 
                  className="terminal-cmd-badge"
                  onClick={() => socketRef.current?.emit('run-command', 'gcc main.c -o main.out && ./main.out')}
                  title="Compile C"
                >
                  ⚡ gcc
                </span>
                <span 
                  className="terminal-cmd-badge"
                  onClick={() => socketRef.current?.emit('run-command', 'javac App.java && java App')}
                  title="Compile Java"
                >
                  ⚡ javac
                </span>
                <span 
                  className="terminal-cmd-badge"
                  onClick={() => socketRef.current?.emit('run-command', 'python3 main.py')}
                  title="Run Python"
                >
                  ⚡ python
                </span>
              </div>

              <div className="terminal-actions">
                <button 
                  className="terminal-tool-btn"
                  onClick={() => termInstance.current?.clear()}
                  title="Clear Terminal screen"
                >
                  🧹 Clear
                </button>
                <button 
                  className="terminal-tool-btn"
                  onClick={() => setTerminalHeight(terminalHeight > 100 ? 80 : 240)}
                  title="Toggle Panel Size"
                >
                  ↕ {terminalHeight > 100 ? 'Collapse' : 'Expand'}
                </button>
              </div>
            </div>

            <div className="terminal-container" ref={terminalRef}></div>
          </div>
        </main>
      </div>

      {/* 5. STATUS BAR */}
      <footer className="status-bar">
        <div className="status-left">
          <div className="status-item">
            <span>⚡ NexCode</span>
          </div>
          <div className="status-item">
            <span>Session: {sessionId.substring(0, 16)}</span>
          </div>
          {activeFilePath && (
            <div className="status-item">
              <span>Ln {cursorPos.line}, Col {cursorPos.col}</span>
            </div>
          )}
          <div className="status-item">
            <span>Spaces: {settings.tabSize}</span>
          </div>
          <div className="status-item">
            <span>UTF-8</span>
          </div>
        </div>

        <div className="status-right">
          <div className="status-item status-item-clickable" onClick={() => setShowArchitecture(true)}>
            <span>🏛️ Architecture</span>
          </div>
          {activeFilePath && (
            <div className="status-item">
              <span>Language: {activeLang}</span>
            </div>
          )}
          <div className="status-item">
            <span>Status: {isConnected ? '🟢 Container Live' : '🔴 Disconnected'}</span>
          </div>
        </div>
      </footer>

      {/* 6. MODALS */}

      {/* NEW ITEM MODAL (File or Folder) */}
      {newModalTarget && (
        <div className="modal-overlay" onClick={() => setNewModalTarget(null)}>
          <div className="modal-content" style={{ maxWidth: '440px' }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <span>{newModalTarget.type === 'file' ? '📄' : '📁'}</span> 
                Create New {newModalTarget.type === 'file' ? 'File' : 'Folder'}
              </div>
              <button className="icon-btn" onClick={() => setNewModalTarget(null)}>×</button>
            </div>
            <form onSubmit={handleConfirmCreateItem}>
              <div className="modal-body">
                {newModalTarget.parentPath && (
                  <div style={{ fontSize: '12px', color: '#8b949e' }}>
                    Location: <code style={{ color: '#38bdf8' }}>{newModalTarget.parentPath}/</code>
                  </div>
                )}
                <div className="form-group">
                  <label className="form-label">
                    {newModalTarget.type === 'file' ? 'File Name (e.g. math.js, src/app.c)' : 'Folder Name (e.g. components, utils)'}
                  </label>
                  <input 
                    type="text"
                    className="form-input"
                    placeholder={newModalTarget.type === 'file' ? 'script.js' : 'src'}
                    value={newItemName}
                    onChange={e => setNewItemName(e.target.value)}
                    autoFocus
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn-secondary" onClick={() => setNewModalTarget(null)}>Cancel</button>
                <button type="submit" className="btn-primary">Create {newModalTarget.type === 'file' ? 'File' : 'Folder'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CUSTOM DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
          <div className="modal-content" style={{ maxWidth: '440px' }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title" style={{ color: '#f43f5e' }}>
                <span>🗑️</span> Delete {deleteTarget.isDir ? 'Folder' : 'File'}
              </div>
              <button className="icon-btn" onClick={() => setDeleteTarget(null)}>×</button>
            </div>
            <div className="modal-body">
              <p style={{ color: '#f0f6fc', fontSize: '14px', lineHeight: '1.5' }}>
                Are you sure you want to delete <strong style={{ color: '#38bdf8' }}>{deleteTarget.path}</strong>?
              </p>
              <p style={{ color: '#8b949e', fontSize: '12px' }}>
                {deleteTarget.isDir ? 'This folder and all its contents will be permanently deleted from your session workspace.' : 'This file will be permanently removed from your session workspace.'}
              </p>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </button>
              <button type="button" className="btn-danger" onClick={handleConfirmDelete}>
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SETTINGS MODAL */}
      {showSettings && (
        <div className="modal-overlay" onClick={() => setShowSettings(false)}>
          <div className="modal-content" style={{ maxWidth: '500px' }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <span>⚙️</span> Editor Preferences & Settings
              </div>
              <button className="icon-btn" onClick={() => setShowSettings(false)}>×</button>
            </div>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label">Monaco Theme</label>
                <select 
                  className="form-input" 
                  value={settings.theme} 
                  onChange={(e) => setSettings({ ...settings, theme: e.target.value })}
                >
                  <option value="vs-dark">Visual Studio Dark (Default)</option>
                  <option value="hc-black">High Contrast Black</option>
                  <option value="vs">Visual Studio Light</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Font Size ({settings.fontSize}px)</label>
                <input 
                  type="range" 
                  min="11" 
                  max="22" 
                  value={settings.fontSize} 
                  onChange={(e) => setSettings({ ...settings, fontSize: Number(e.target.value) })}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Tab Spacing</label>
                <select 
                  className="form-input" 
                  value={settings.tabSize} 
                  onChange={(e) => setSettings({ ...settings, tabSize: Number(e.target.value) })}
                >
                  <option value={2}>2 Spaces</option>
                  <option value={4}>4 Spaces</option>
                </select>
              </div>

              <div className="form-group" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <label className="form-label">Monaco Minimap</label>
                <input 
                  type="checkbox" 
                  checked={settings.minimap} 
                  onChange={(e) => setSettings({ ...settings, minimap: e.target.checked })} 
                />
              </div>

              <div className="form-group" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <label className="form-label">Word Wrap</label>
                <input 
                  type="checkbox" 
                  checked={settings.wordWrap === 'on'} 
                  onChange={(e) => setSettings({ ...settings, wordWrap: e.target.checked ? 'on' : 'off' })} 
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn-primary" onClick={() => setShowSettings(false)}>Done</button>
            </div>
          </div>
        </div>
      )}

      {/* ARCHITECTURE & ACADEMIC PITCH MODAL */}
      {showArchitecture && (
        <div className="modal-overlay" onClick={() => setShowArchitecture(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title">
                <span>🎓</span> NexCode Architecture & Sandbox Security
              </div>
              <button className="icon-btn" onClick={() => setShowArchitecture(false)}>×</button>
            </div>
            <div className="modal-body">
              <div>
                <h4 style={{ color: '#ffffff', fontSize: '15px', marginBottom: '6px' }}>
                  🎯 The Zero-Setup Cloud Sandbox
                </h4>
                <p style={{ color: '#8b949e', fontSize: '13px' }}>
                  NexCode provides ephemeral container-isolated execution environments. Every user session receives an isolated workspace directory and a direct Docker container bridge pre-loaded with multi-language compiler toolchains.
                </p>
              </div>

              <div className="arch-grid">
                <div className="arch-card">
                  <div className="arch-card-title">
                    <span>🐳</span> Docker Sandbox
                    <span className="badge-pill">nexcode-env</span>
                  </div>
                  <div className="arch-card-desc">
                    Ubuntu 22.04 LTS container pre-baked from your root Dockerfile with GCC, OpenJDK 17, and Node.js v20 LTS.
                  </div>
                </div>

                <div className="arch-card">
                  <div className="arch-card-title">
                    <span>🔒</span> Resource Constraints
                    <span className="badge-pill">1.0 CPU | 256MB</span>
                  </div>
                  <div className="arch-card-desc">
                    Hard limits prevent CPU starvation and OOM crashes. Watchdog timer terminates infinite loops within 10 seconds.
                  </div>
                </div>

                <div className="arch-card">
                  <div className="arch-card-title">
                    <span>📁</span> Session Isolation
                    <span className="badge-pill">Auto-GC Active</span>
                  </div>
                  <div className="arch-card-desc">
                    Per-user session workspaces (<code style={{ color: '#38bdf8' }}>sessions/id/</code>) with 15-min disconnect grace period and 2-hr TTL reaper.
                  </div>
                </div>

                <div className="arch-card">
                  <div className="arch-card-title">
                    <span>🔌</span> Dockerode Stream
                    <span className="badge-pill">Multiplexed</span>
                  </div>
                  <div className="arch-card-desc">
                    Raw terminal I/O multiplexed directly between Docker container bash process and xterm.js via WebSockets.
                  </div>
                </div>
              </div>

              <div style={{ background: '#0d1117', padding: '12px', borderRadius: '8px', border: '1px solid #30363d' }}>
                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#58a6ff', marginBottom: '4px' }}>
                  ⌨️ Productivity Shortcuts
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', fontSize: '12px', color: '#8b949e' }}>
                  <div><strong style={{ color: '#f0f6fc' }}>Ctrl + S</strong> : Save active file</div>
                  <div><strong style={{ color: '#f0f6fc' }}>Ctrl + Enter</strong> : Run in Container Sandbox</div>
                  <div><strong style={{ color: '#f0f6fc' }}>📂 Open Folder</strong> : Import local repository</div>
                  <div><strong style={{ color: '#f0f6fc' }}>+📄 / +📁</strong> : Create nested files/folders</div>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn-primary" onClick={() => setShowArchitecture(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;