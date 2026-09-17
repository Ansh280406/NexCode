import Editor from '@monaco-editor/react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Code2,
  Copy,
  Download,
  FilePlus2,
  FolderTree,
  GitFork,
  Play,
  Save,
  SquareTerminal,
  Trash2,
  UsersRound
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import api, { getApiError } from '../api/client';
import Brand from '../components/Brand';
import FileTree from '../components/FileTree';
import Modal from '../components/Modal';

function findFirstFile(nodes) {
  for (const node of nodes) {
    if (node.type === 'file') return node;
    if (node.children?.length) {
      const child = findFirstFile(node.children);
      if (child) return child;
    }
  }
  return null;
}

function languageForPath(filePath = '') {
  const extension = filePath.split('.').pop()?.toLowerCase();
  return {
    c: 'c',
    cc: 'cpp',
    cpp: 'cpp',
    css: 'css',
    go: 'go',
    html: 'html',
    java: 'java',
    js: 'javascript',
    json: 'json',
    jsx: 'javascript',
    md: 'markdown',
    py: 'python',
    rs: 'rust',
    ts: 'typescript',
    tsx: 'typescript',
    yaml: 'yaml',
    yml: 'yaml'
  }[extension] || 'plaintext';
}

function executionLanguageForPath(filePath = '') {
  const extension = filePath.split('.').pop()?.toLowerCase();
  return {
    c: 'c',
    cc: 'cpp',
    cpp: 'cpp',
    cxx: 'cpp',
    java: 'java',
    py: 'python'
  }[extension] || '';
}

export default function Workspace() {
  const { snapshotId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [mode, setMode] = useState(snapshotId === 'new' ? 'editable' : 'viewer');
  const [sessionId, setSessionId] = useState(location.state?.sessionId || '');
  const [snapshot, setSnapshot] = useState(null);
  const [tree, setTree] = useState([]);
  const [teams, setTeams] = useState([]);
  const [selectedPath, setSelectedPath] = useState('');
  const [content, setContent] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isFileLoading, setIsFileLoading] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [isOutputOpen, setIsOutputOpen] = useState(false);
  const [standardInput, setStandardInput] = useState('');
  const [executionResult, setExecutionResult] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState(null);
  const [snapshotName, setSnapshotName] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [newFilePath, setNewFilePath] = useState('');
  const [modalError, setModalError] = useState('');
  const newSessionPromise = useRef(null);
  const fileRequestId = useRef(0);

  const createSession = useCallback(async () => {
    if (!newSessionPromise.current) {
      newSessionPromise.current = api
        .post('/workspace/sessions')
        .then((response) => response.data.sessionId);
    }
    return newSessionPromise.current;
  }, []);

  const loadFile = useCallback(async (filePath, sourceMode, sourceSessionId) => {
    const requestId = fileRequestId.current + 1;
    fileRequestId.current = requestId;
    setSelectedPath(filePath);
    setIsFileLoading(true);
    setError('');
    try {
      const response = sourceMode === 'viewer'
        ? await api.get(`/workspace/snapshots/${snapshotId}/file`, {
            params: { path: filePath }
          })
        : await api.get(`/session/${sourceSessionId}/content`, {
            params: { path: filePath }
          });
      if (fileRequestId.current === requestId) {
        setContent(response.data.content);
        setIsDirty(false);
      }
    } catch (requestError) {
      if (fileRequestId.current === requestId) {
        setError(getApiError(requestError, 'Unable to open file'));
      }
    } finally {
      if (fileRequestId.current === requestId) setIsFileLoading(false);
    }
  }, [snapshotId]);

  useEffect(() => {
    let active = true;

    async function initialize() {
      setIsLoading(true);
      setError('');
      try {
        const dashboardPromise = api.get('/workspace/dashboard');

        if (snapshotId === 'new') {
          const currentSessionId = location.state?.sessionId || await createSession();
          const treeResponse = await api.get(`/session/${currentSessionId}/tree`);
          if (!active) return;
          setMode('editable');
          setSessionId(currentSessionId);
          setTree(treeResponse.data.tree || []);
        } else {
          const treeResponse = await api.get(
            `/workspace/snapshots/${snapshotId}/tree`
          );
          if (!active) return;
          setMode('viewer');
          setSnapshot(treeResponse.data.snapshot);
          setTree(treeResponse.data.tree || []);
          const firstFile = findFirstFile(treeResponse.data.tree || []);
          if (firstFile) loadFile(firstFile.path, 'viewer', '');
        }

        const dashboardResponse = await dashboardPromise;
        if (active) setTeams(dashboardResponse.data.teams || []);
      } catch (requestError) {
        if (active) setError(getApiError(requestError, 'Unable to load workspace'));
      } finally {
        if (active) setIsLoading(false);
      }
    }

    initialize();
    return () => {
      active = false;
    };
  }, [createSession, loadFile, location.state?.sessionId, snapshotId]);

  useEffect(() => {
    function handleKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (mode === 'editable' && sessionId && selectedPath) saveCurrentFile();
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (selectedPath && !isExecuting) runCode();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  async function refreshSessionTree(currentSessionId) {
    const response = await api.get(`/session/${currentSessionId}/tree`);
    setTree(response.data.tree || []);
    return response.data.tree || [];
  }

  async function handleSelectFile(node) {
    if (isDirty && mode === 'editable') await saveCurrentFile();
    await loadFile(node.path, mode, sessionId);
  }

  async function saveCurrentFile(
    targetSessionId = sessionId,
    rethrowOnError = false
  ) {
    if (!targetSessionId || !selectedPath || mode !== 'editable') return;
    setIsWorking(true);
    setError('');
    try {
      await api.post(`/session/${targetSessionId}/file`, {
        path: selectedPath,
        content
      });
      setIsDirty(false);
      setNotice('File saved');
    } catch (requestError) {
      setError(getApiError(requestError, 'Unable to save file'));
      if (rethrowOnError) throw requestError;
    } finally {
      setIsWorking(false);
    }
  }

  async function makeEditableCopy() {
    if (sessionId && mode === 'editable') return sessionId;
    setIsWorking(true);
    setError('');
    try {
      const response = await api.post(
        `/workspace/snapshots/${snapshotId}/open`
      );
      const nextSessionId = response.data.sessionId;
      setSessionId(nextSessionId);
      setTree(response.data.tree || []);
      setMode('editable');
      if (selectedPath) {
        await loadFile(selectedPath, 'editable', nextSessionId);
      }
      setNotice('Editable copy opened');
      return nextSessionId;
    } catch (requestError) {
      setError(getApiError(requestError, 'Unable to open editable copy'));
      throw requestError;
    } finally {
      setIsWorking(false);
    }
  }

  function openSaveModal(type) {
    setModalError('');
    setSnapshotName(snapshot?.name || 'Workspace snapshot');
    setSelectedTeamId(teams[0]?._id || '');
    setModal(type);
  }

  async function handleSnapshotSave(event) {
    event.preventDefault();
    setModalError('');
    setIsWorking(true);
    try {
      const currentSessionId = mode === 'editable' && sessionId
        ? sessionId
        : await makeEditableCopy();
      if (selectedPath && isDirty) {
        await saveCurrentFile(currentSessionId, true);
      }

      const endpoint = modal === 'team'
        ? `/workspace/teams/${selectedTeamId}/snapshots`
        : '/workspace/snapshots/personal';
      const response = await api.post(endpoint, {
        name: snapshotName,
        sessionId: currentSessionId
      });
      setModal(null);
      setNotice(
        modal === 'team' ? 'Saved to team' : 'Saved to personal snapshots'
      );
      setSnapshot(response.data.snapshot);
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to save snapshot'));
    } finally {
      setIsWorking(false);
    }
  }

  async function handleCreateFile(event) {
    event.preventDefault();
    setModalError('');
    setIsWorking(true);
    try {
      const currentSessionId = sessionId || await createSession();
      setSessionId(currentSessionId);
      await api.post(`/session/${currentSessionId}/file`, {
        path: newFilePath,
        content: ''
      });
      await refreshSessionTree(currentSessionId);
      setMode('editable');
      setModal(null);
      await loadFile(newFilePath, 'editable', currentSessionId);
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to create file'));
    } finally {
      setIsWorking(false);
    }
  }

  async function copyCode() {
    await navigator.clipboard.writeText(content);
    setNotice('Code copied');
  }

  async function runCode() {
    const language = executionLanguageForPath(selectedPath);
    setIsOutputOpen(true);

    if (!language) {
      setExecutionResult({
        output: '',
        error: 'Run Code supports .c, .cpp, .cc, .cxx, .java, and .py files.',
        exitCode: null,
        executionTime: 0
      });
      return;
    }

    setIsExecuting(true);
    setExecutionResult(null);
    try {
      const response = await api.post('/execute', {
        language,
        code: content,
        input: standardInput
      });
      setExecutionResult(response.data);
    } catch (requestError) {
      const response = requestError.response?.data;
      setExecutionResult({
        output: response?.output || '',
        error: response?.error || getApiError(requestError, 'Unable to execute code'),
        exitCode: response?.exitCode ?? null,
        executionTime: response?.executionTime ?? 0
      });
    } finally {
      setIsExecuting(false);
    }
  }

  async function downloadSnapshot() {
    if (snapshotId === 'new') return;
    setIsWorking(true);
    try {
      const response = await api.get(
        `/workspace/snapshots/${snapshotId}/download`,
        { responseType: 'blob' }
      );
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${snapshot?.name || 'snapshot'}.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(getApiError(requestError, 'Unable to download snapshot'));
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <div className="workspace-page">
      <header className="workspace-navbar">
        <div className="workspace-nav-start">
          <button
            className="icon-button"
            type="button"
            onClick={() => navigate('/dashboard')}
            title="Back to dashboard"
            aria-label="Back to dashboard"
          >
            <ArrowLeft size={18} />
          </button>
          <Brand compact />
          <span className="workspace-divider" />
          <div className="workspace-title">
            <strong>{snapshot?.name || 'Untitled workspace'}</strong>
            <span className={`mode-badge ${mode}`}>{mode === 'viewer' ? 'READ ONLY' : 'EDITABLE'}</span>
          </div>
        </div>

        <div className="workspace-actions">
          <button
            className="button run-button"
            type="button"
            onClick={runCode}
            disabled={!selectedPath || isFileLoading || isExecuting}
          >
            {isExecuting ? <span className="spinner small" /> : <Play size={16} />}
            {isExecuting ? 'Running' : 'Run code'}
          </button>
          {mode === 'viewer' && (
            <button className="button secondary" type="button" onClick={makeEditableCopy} disabled={isWorking}>
              <GitFork size={16} /> Edit copy
            </button>
          )}
          {snapshotId !== 'new' && (
            <button className="icon-button" type="button" onClick={downloadSnapshot} title="Download snapshot" aria-label="Download snapshot">
              <Download size={18} />
            </button>
          )}
          <button className="button secondary" type="button" onClick={() => openSaveModal('personal')} disabled={isWorking}>
            <CloudUpload size={16} /> Save to cloud
          </button>
          {teams.length > 0 && (
            <button className="button primary" type="button" onClick={() => openSaveModal('team')} disabled={isWorking}>
              <UsersRound size={16} /> Save to team
            </button>
          )}
        </div>
      </header>

      {error && <div className="workspace-error" role="alert">{error}</div>}
      {notice && (
        <button className="toast" type="button" onClick={() => setNotice('')}>
          <Check size={15} /> {notice}
        </button>
      )}

      <div className="ide-layout">
        <aside className="file-sidebar">
          <div className="sidebar-heading">
            <span><FolderTree size={15} /> Explorer</span>
            {mode === 'editable' && (
              <button
                className="icon-button compact"
                type="button"
                onClick={() => {
                  setNewFilePath('');
                  setModalError('');
                  setModal('file');
                }}
                title="New file"
                aria-label="New file"
              >
                <FilePlus2 size={16} />
              </button>
            )}
          </div>
          {isLoading ? <div className="sidebar-loader"><span className="spinner small" /></div> : (
            <FileTree nodes={tree} selectedPath={selectedPath} onSelect={handleSelectFile} />
          )}
        </aside>

        <main className="editor-area">
          {selectedPath ? (
            <>
              <div className="editor-tabbar">
                <div className="editor-tab"><Code2 size={14} /><span>{selectedPath}</span>{isDirty && <i />}</div>
                <div className="editor-tools">
                  <button className="icon-button compact" type="button" onClick={copyCode} title="Copy code" aria-label="Copy code"><Copy size={16} /></button>
                  {mode === 'editable' && (
                    <button className="icon-button compact" type="button" onClick={() => saveCurrentFile()} disabled={!isDirty || isWorking} title="Save file" aria-label="Save file"><Save size={16} /></button>
                  )}
                </div>
              </div>
              <div className="editor-frame">
                {isFileLoading ? <div className="editor-loader"><span className="spinner" /></div> : (
                  <Editor
                    height="100%"
                    language={languageForPath(selectedPath)}
                    path={`${mode}:${sessionId || snapshotId}:${selectedPath}`}
                    theme="vs-dark"
                    value={content}
                    onChange={(value) => {
                      if (mode === 'editable') {
                        setContent(value ?? '');
                        setIsDirty(true);
                      }
                    }}
                    options={{
                      automaticLayout: true,
                      fontFamily: "'Cascadia Code', 'SFMono-Regular', Consolas, monospace",
                      fontSize: 14,
                      minimap: { enabled: false },
                      padding: { top: 16 },
                      readOnly: mode === 'viewer',
                      scrollBeyondLastLine: false,
                      tabSize: 2,
                      wordWrap: 'on'
                    }}
                  />
                )}
              </div>
            </>
          ) : (
            <div className="editor-empty">
              <Code2 size={30} />
              <strong>{tree.length ? 'Select a file' : 'Workspace is empty'}</strong>
              {mode === 'editable' && (
                <button className="button secondary" type="button" onClick={() => setModal('file')}>
                  <FilePlus2 size={16} /> New file
                </button>
              )}
            </div>
          )}
        </main>
      </div>

      <section className={`output-panel ${isOutputOpen ? 'is-open' : ''}`} aria-label="Code execution output">
        <div className="output-panel-heading">
          <button
            className="output-panel-toggle"
            type="button"
            onClick={() => setIsOutputOpen((current) => !current)}
            aria-expanded={isOutputOpen}
          >
            <SquareTerminal size={15} />
            <span>Output</span>
            {executionResult && (
              <span className={executionResult.error ? 'execution-failed' : 'execution-succeeded'}>
                {executionResult.error ? 'Failed' : 'Completed'}
              </span>
            )}
          </button>
          <div className="output-panel-actions">
            {executionResult && (
              <span className="execution-meta">
                {executionResult.executionTime} ms
                {executionResult.exitCode !== null && ` | Exit ${executionResult.exitCode}`}
              </span>
            )}
            <button
              className="icon-button compact"
              type="button"
              onClick={() => setExecutionResult(null)}
              disabled={!executionResult}
              title="Clear output"
              aria-label="Clear output"
            >
              <Trash2 size={15} />
            </button>
            <button
              className="icon-button compact"
              type="button"
              onClick={() => setIsOutputOpen((current) => !current)}
              title={isOutputOpen ? 'Collapse output' : 'Expand output'}
              aria-label={isOutputOpen ? 'Collapse output' : 'Expand output'}
            >
              {isOutputOpen ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
            </button>
          </div>
        </div>
        {isOutputOpen && (
          <div className="output-panel-body">
            <label className="stdin-panel">
              <span>Standard input</span>
              <textarea
                value={standardInput}
                onChange={(event) => setStandardInput(event.target.value)}
                placeholder="Input passed to your program"
                spellCheck="false"
              />
            </label>
            <div className="execution-output" aria-live="polite">
              {isExecuting ? (
                <div className="execution-placeholder"><span className="spinner small" /> Running locally...</div>
              ) : executionResult ? (
                <>
                  {executionResult.output && <pre>{executionResult.output}</pre>}
                  {executionResult.error && <pre className="stderr-output">{executionResult.error}</pre>}
                  {!executionResult.output && !executionResult.error && <span className="execution-placeholder">Program completed without output.</span>}
                </>
              ) : (
                <span className="execution-placeholder">Run the selected file to see its output.</span>
              )}
            </div>
          </div>
        )}
      </section>

      <footer className="workspace-statusbar">
        <span>{mode === 'viewer' ? 'Snapshot viewer' : 'Workspace session'}</span>
        <span>{selectedPath || 'No file selected'}</span>
      </footer>

      {(modal === 'personal' || modal === 'team') && (
        <Modal title={modal === 'team' ? 'Save to team' : 'Save to cloud'} onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleSnapshotSave}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>Snapshot name</span>
              <input autoFocus type="text" maxLength={120} value={snapshotName} onChange={(event) => setSnapshotName(event.target.value)} required />
            </label>
            {modal === 'team' && (
              <label className="field">
                <span>Team</span>
                <select value={selectedTeamId} onChange={(event) => setSelectedTeamId(event.target.value)} required>
                  {teams.map((team) => <option key={team._id} value={team._id}>{team.name}</option>)}
                </select>
              </label>
            )}
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button primary" disabled={isWorking}>{isWorking ? <span className="spinner small" /> : 'Save snapshot'}</button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'file' && (
        <Modal title="New file" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleCreateFile}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>File path</span>
              <input autoFocus type="text" value={newFilePath} onChange={(event) => setNewFilePath(event.target.value)} placeholder="src/index.js" required />
            </label>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button primary" disabled={isWorking}>Create file</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
