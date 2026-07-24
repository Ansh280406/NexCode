import { useState, useEffect, useRef } from 'react';
import Editor from '@monaco-editor/react';
import { Terminal } from 'xterm';
import 'xterm/css/xterm.css';
import { io } from 'socket.io-client';

const files = {
  "index.js": { 
    name: "index.js", 
    language: "javascript", 
    value: "console.log('Running JavaScript...');" 
  },
  "main.c": { 
    name: "main.c", 
    language: "c", 
    value: "#include <stdio.h>\n\nint main() {\n    printf(\"Running C...\\n\");\n    return 0;\n}" 
  },
  "App.java": { 
    name: "App.java", 
    language: "java", 
    value: "class App {\n    public static void main(String[] args) {\n        System.out.println(\"Running Java...\");\n    }\n}" 
  }
};

function App() {
  const [fileName, setFileName] = useState("index.js");
  const currentFile = files[fileName];
  const terminalRef = useRef(null);

  useEffect(() => {
    // 1. Initialize the terminal UI
    const term = new Terminal({
      theme: { background: '#1e1e1e' },
      cursorBlink: true,
      fontFamily: 'monospace',
      fontSize: 14,
    });
    
    term.open(terminalRef.current);
    term.write('NexCode Terminal Initialized\r\n');

    // 2. Connect to the Node.js backend
    const socket = io('http://localhost:3000');

    socket.on('connect', () => {
      term.write('\r\n[System]: Connected to Backend WebSocket\r\n$ ');
    });

    // 3. Send frontend keystrokes to the backend
    term.onData((data) => {
      socket.emit('terminal-input', data);
    });

    // 4. Listen for backend responses and write them to the terminal
    socket.on('terminal-output', (data) => {
      term.write(data);
    });
    
    // Cleanup on unmount
    return () => {
      socket.disconnect();
      term.dispose();
    };
  }, []);

  return (
    <div style={{ display: 'flex', height: '100vh', width: '100vw', backgroundColor: '#1e1e1e', color: '#cccccc', margin: 0, padding: 0, fontFamily: 'sans-serif' }}>
      
      {/* Sidebar Explorer */}
      <div style={{ width: '250px', borderRight: '1px solid #333333', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '10px 15px', fontSize: '12px', fontWeight: 'bold', letterSpacing: '1px', textTransform: 'uppercase', color: '#858585' }}>
          Explorer
        </div>
        
        {Object.keys(files).map((name) => (
          <div 
            key={name} 
            onClick={() => setFileName(name)}
            style={{ 
              padding: '6px 20px', 
              cursor: 'pointer', 
              fontSize: '14px',
              backgroundColor: fileName === name ? '#37373d' : 'transparent',
              color: fileName === name ? '#ffffff' : '#cccccc'
            }}
          >
            📄 {name}
          </div>
        ))}
      </div>
      
      {/* Main Workspace */}
      <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
        
        {/* Editor Area */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          
          {/* Toolbar */}
          <div style={{ backgroundColor: '#252526', padding: '5px 15px', display: 'flex', justifyContent: 'flex-end', borderBottom: '1px solid #333' }}>
            <button 
              onClick={async () => {
                try {
                  const response = await fetch('http://localhost:3000/save', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      fileName: currentFile.name,
                      content: currentFile.value
                    })
                  });
                  if (response.ok) {
                    alert(`${currentFile.name} saved successfully!`);
                  }
                } catch (error) {
                  console.error('Failed to save:', error);
                  alert('Error saving file.');
                }
              }}
              style={{ backgroundColor: '#0e639c', color: 'white', border: 'none', padding: '6px 12px', cursor: 'pointer', borderRadius: '3px', fontSize: '12px' }}
            >
              💾 Save File
            </button>
          </div>

          <Editor 
            height="100%" 
            language={currentFile.language} 
            value={currentFile.value}
            theme="vs-dark"
            onChange={(newValue) => {
              // Update local state when typing
              files[fileName].value = newValue;
            }}
            options={{ minimap: { enabled: false }, fontSize: 14 }}
          />
        </div>

        {/* Terminal Area */}
        <div style={{ height: '30%', borderTop: '1px solid #333333', padding: '10px', backgroundColor: '#1e1e1e' }}>
          <div ref={terminalRef} style={{ height: '100%', width: '100%' }}></div>
        </div>
        
      </div>
    </div>
  );
}

export default App;