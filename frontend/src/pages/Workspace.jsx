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
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitFork,
  History,
  Pencil,
  Play,
  RotateCcw,
  Save,
  Search,
  SquareTerminal,
  Trash2,
  UsersRound,
  X
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker, useLocation, useNavigate, useParams } from 'react-router-dom';

import api, { getApiError } from '../api/client';
import Brand from '../components/Brand';
import FileTree from '../components/FileTree';
import Modal from '../components/Modal';
import { formatBytes, formatDate } from '../utils/formatters';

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

function filterTree(nodes, query) {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return nodes;

  return nodes.flatMap((node) => {
    const matches = node.name.toLowerCase().includes(normalizedQuery) ||
      node.path.toLowerCase().includes(normalizedQuery);
    if (node.type === 'file') return matches ? [node] : [];
    if (matches) return [node];

    const children = filterTree(node.children || [], normalizedQuery);
    return children.length ? [{ ...node, children }] : [];
  });
}

function languageLabel(filePath) {
  const language = languageForPath(filePath);
  return {
    c: 'C',
    cpp: 'C++',
    css: 'CSS',
    go: 'Go',
    html: 'HTML',
    java: 'Java',
    javascript: 'JavaScript',
    json: 'JSON',
    markdown: 'Markdown',
    plaintext: 'Plain text',
    python: 'Python',
    rust: 'Rust',
    typescript: 'TypeScript',
    yaml: 'YAML'
  }[language] || language;
}

function executionErrorTitle(code, exitCode) {
  if (code === 'CLOUD_CREDENTIALS_EXPIRED') return 'Cloud session expired';
  if (code === 'CONTAINER_ENGINE_UNAVAILABLE') return 'Execution service unavailable';
  if (code === 'CLOUD_EXECUTION_TIMEOUT' || code === 'EXECUTION_TIMEOUT') return 'Execution timed out';
  if (code === 'EXECUTION_CAPACITY_REACHED') return 'Execution service busy';
  if (code === 'COMPILATION_FAILED') return 'Compilation failed';
  if (code === 'OUTPUT_LIMIT_EXCEEDED') return 'Output limit exceeded';
  if (code === 'UNSUPPORTED_LANGUAGE') return 'Unsupported language';
  if (exitCode !== null && exitCode !== 0) return 'Program exited with an error';
  return 'Execution failed';
}

const IGNORED_IMPORT_DIRECTORIES = new Set([
  '.git',
  '.idea',
  '.vscode',
  'build',
  'dist',
  'node_modules'
]);
const MAX_IMPORTED_FILES = 500;
const MAX_IMPORTED_BYTES = 25 * 1024 * 1024;
const MAX_IMPORTED_FILE_BYTES = 2 * 1024 * 1024;

export default function Workspace() {
  const { snapshotId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [mode, setMode] = useState(snapshotId === 'new' ? 'editable' : 'viewer');
  const [sessionId, setSessionId] = useState(location.state?.sessionId || '');
  const [workspaceName, setWorkspaceName] = useState(location.state?.workspaceName || '');
  const [rootPath, setRootPath] = useState(location.state?.rootPath || '');
  const [snapshot, setSnapshot] = useState(null);
  const [tree, setTree] = useState([]);
  const [teams, setTeams] = useState([]);
  const [selectedPath, setSelectedPath] = useState('');
  const [openFiles, setOpenFiles] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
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
  const [newFolderPath, setNewFolderPath] = useState('');
  const [pathActionTarget, setPathActionTarget] = useState(null);
  const [renamedPath, setRenamedPath] = useState('');
  const [modalError, setModalError] = useState('');
  const [isWorkspaceSaved, setIsWorkspaceSaved] = useState(snapshotId !== 'new');
  const [leaveAfterSave, setLeaveAfterSave] = useState(false);
  const [fileSearch, setFileSearch] = useState('');
  const [versions, setVersions] = useState([]);
  const [isLoadingVersions, setIsLoadingVersions] = useState(false);
  const [versionToRestore, setVersionToRestore] = useState(null);
  const [renamedWorkspaceName, setRenamedWorkspaceName] = useState('');
  const newSessionPromise = useRef(null);
  const fileRequestIds = useRef(new Map());
  const folderInputRef = useRef(null);
  const searchInputRef = useRef(null);
  const openFilesRef = useRef([]);

  const activeFile = openFiles.find((file) => file.path === selectedPath) || null;
  const content = activeFile?.content || '';
  const isDirty = activeFile?.isDirty || false;
  const isFileLoading = activeFile?.isLoading || false;
  const hasDirtyFiles = openFiles.some((file) => file.isDirty);
  const hasUnsavedWorkspace = mode === 'editable' && !isWorkspaceSaved;
  const navigationBlocker = useBlocker(hasUnsavedWorkspace);
  const visibleTree = filterTree(tree, fileSearch);
  const personalWorkspaceId = !snapshot?.team
    ? (snapshot?.workspaceId || snapshot?._id || '')
    : '';

  function updateOpenFiles(updater) {
    setOpenFiles((current) => {
      const next = typeof updater === 'function' ? updater(current) : updater;
      openFilesRef.current = next;
      return next;
    });
  }

  const createSession = useCallback(async () => {
    if (!newSessionPromise.current) {
      newSessionPromise.current = api
        .post('/workspace/sessions', { name: 'Untitled Workspace' })
        .then((response) => {
          setWorkspaceName(response.data.workspaceName);
          setRootPath(response.data.rootPath);
          return response.data.sessionId;
        });
    }
    return newSessionPromise.current;
  }, []);

  const loadFile = useCallback(async (
    filePath,
    sourceMode,
    sourceSessionId,
    forceReload = false
  ) => {
    const existingFile = openFilesRef.current.find((file) => file.path === filePath);
    if (existingFile && !forceReload) {
      setSelectedPath(filePath);
      return;
    }

    const requestId = Symbol(filePath);
    fileRequestIds.current.set(filePath, requestId);
    setSelectedPath(filePath);
    updateOpenFiles((current) => {
      const withoutCurrentPath = current.filter((file) => file.path !== filePath);
      return [...withoutCurrentPath, {
        path: filePath,
        content: existingFile?.content || '',
        isDirty: false,
        isLoading: true
      }];
    });
    setError('');
    try {
      const response = sourceMode === 'viewer'
        ? await api.get(`/workspace/snapshots/${snapshotId}/file`, {
            params: { path: filePath }
          })
        : await api.get(`/session/${sourceSessionId}/content`, {
            params: { path: filePath }
          });
      if (fileRequestIds.current.get(filePath) === requestId) {
        updateOpenFiles((current) => current.map((file) => (
          file.path === filePath
            ? { ...file, content: response.data.content, isDirty: false, isLoading: false }
            : file
        )));
      }
    } catch (requestError) {
      if (fileRequestIds.current.get(filePath) === requestId) {
        setError(getApiError(requestError, 'Unable to open file'));
        updateOpenFiles((current) => current.map((file) => (
          file.path === filePath ? { ...file, isLoading: false } : file
        )));
      }
    }
  }, [snapshotId]);

  useEffect(() => {
    let active = true;

    async function initialize() {
      setIsLoading(true);
      setError('');
      setIsWorkspaceSaved(snapshotId !== 'new');
      setLeaveAfterSave(false);
      setSelectedPath('');
      setSnapshot(null);
      setFileSearch('');
      fileRequestIds.current.clear();
      updateOpenFiles([]);
      try {
        const dashboardPromise = api.get('/workspace/dashboard');

        if (snapshotId === 'new') {
          const currentSessionId = location.state?.sessionId || await createSession();
          const treeResponse = await api.get(`/session/${currentSessionId}/tree`);
          if (!active) return;
          setMode('editable');
          setSessionId(currentSessionId);
          setTree(treeResponse.data.tree || []);
          const initialRoot = location.state?.rootPath || (
            treeResponse.data.tree?.length === 1 &&
            treeResponse.data.tree[0].type === 'directory'
              ? treeResponse.data.tree[0].path
              : ''
          );
          setRootPath(initialRoot);
          setWorkspaceName(location.state?.workspaceName || initialRoot);
        } else {
          const treeResponse = await api.get(
            `/workspace/snapshots/${snapshotId}/tree`
          );
          if (!active) return;
          setMode('viewer');
          setSnapshot(treeResponse.data.snapshot);
          setWorkspaceName(treeResponse.data.snapshot.name);
          setTree(treeResponse.data.tree || []);
          if (
            treeResponse.data.tree?.length === 1 &&
            treeResponse.data.tree[0].type === 'directory'
          ) {
            setRootPath(treeResponse.data.tree[0].path);
          }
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
  }, [
    createSession,
    loadFile,
    location.state?.rootPath,
    location.state?.sessionId,
    location.state?.workspaceName,
    snapshotId
  ]);

  useEffect(() => {
    function handleKeyDown(event) {
      const commandKey = event.ctrlKey || event.metaKey;
      if (commandKey && event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!isWorking) openSaveModal('personal');
        return;
      }
      if (commandKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (mode === 'editable' && sessionId && selectedPath) saveCurrentFile();
        return;
      }
      if (commandKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (commandKey && event.key === 'Enter') {
        event.preventDefault();
        if (selectedPath && !isExecuting) runCode();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  useEffect(() => {
    if (!hasUnsavedWorkspace) return undefined;

    function warnBeforeUnload(event) {
      event.preventDefault();
      event.returnValue = '';
    }

    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasUnsavedWorkspace]);

  function leaveWorkspace() {
    navigate('/dashboard');
  }

  function cancelLeavingWorkspace() {
    if (navigationBlocker.state === 'blocked') navigationBlocker.reset();
    setLeaveAfterSave(false);
    setModal(null);
  }

  function discardAndLeaveWorkspace() {
    setIsWorkspaceSaved(true);
    setModal(null);
    if (navigationBlocker.state === 'blocked') {
      navigationBlocker.proceed();
    } else {
      navigate('/dashboard');
    }
  }

  function saveAndLeaveWorkspace() {
    setLeaveAfterSave(true);
    openSaveModal('personal');
  }

  async function refreshSessionTree(currentSessionId) {
    const response = await api.get(`/session/${currentSessionId}/tree`);
    setTree(response.data.tree || []);
    return response.data.tree || [];
  }

  async function handleSelectFile(node) {
    await loadFile(node.path, mode, sessionId);
  }

  async function saveFileTab(file, targetSessionId) {
    await api.post(`/session/${targetSessionId}/file`, {
      path: file.path,
      content: file.content
    });
    updateOpenFiles((current) => current.map((openFile) => (
      openFile.path === file.path ? { ...openFile, isDirty: false } : openFile
    )));
  }

  async function saveCurrentFile(
    targetSessionId = sessionId,
    rethrowOnError = false
  ) {
    const file = openFilesRef.current.find((openFile) => openFile.path === selectedPath);
    if (!targetSessionId || !file || mode !== 'editable') return;
    setIsWorking(true);
    setError('');
    try {
      await saveFileTab(file, targetSessionId);
      setNotice('File saved');
    } catch (requestError) {
      setError(getApiError(requestError, 'Unable to save file'));
      if (rethrowOnError) throw requestError;
    } finally {
      setIsWorking(false);
    }
  }

  async function saveAllDirtyFiles(targetSessionId) {
    const dirtyFiles = openFilesRef.current.filter((file) => file.isDirty);
    for (const file of dirtyFiles) {
      await saveFileTab(file, targetSessionId);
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
    setSnapshotName(workspaceName || snapshot?.name || 'Workspace snapshot');
    setSelectedTeamId(teams[0]?._id || '');
    setModal(type);
  }

  function closeSaveModal() {
    if (leaveAfterSave && navigationBlocker.state === 'blocked') {
      navigationBlocker.reset();
    }
    setLeaveAfterSave(false);
    setModal(null);
  }

  async function handleSnapshotSave(event) {
    event.preventDefault();
    setModalError('');
    setIsWorking(true);
    try {
      const currentSessionId = mode === 'editable' && sessionId
        ? sessionId
        : await makeEditableCopy();
      await saveAllDirtyFiles(currentSessionId);

      const endpoint = modal === 'team'
        ? `/workspace/teams/${selectedTeamId}/snapshots`
        : '/workspace/snapshots/personal';
      const response = await api.post(endpoint, {
        name: snapshotName,
        sessionId: currentSessionId,
        ...(modal === 'personal' && personalWorkspaceId
          ? { workspaceId: personalWorkspaceId }
          : {})
      });
      const shouldLeaveWorkspace = leaveAfterSave;
      setModal(null);
      setIsWorkspaceSaved(true);
      setLeaveAfterSave(false);
      setNotice(
        modal === 'team'
          ? 'Saved to team'
          : personalWorkspaceId
            ? 'New workspace version saved'
            : 'Workspace saved to cloud'
      );
      setSnapshot(response.data.snapshot);
      setWorkspaceName(response.data.snapshot.name);
      if (shouldLeaveWorkspace) {
        if (navigationBlocker.state === 'blocked') {
          navigationBlocker.proceed();
        } else {
          navigate('/dashboard');
        }
      }
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to save snapshot'));
    } finally {
      setIsWorking(false);
    }
  }

  async function openVersionHistory() {
    if (!personalWorkspaceId) return;
    setModalError('');
    setIsLoadingVersions(true);
    setModal('history');
    try {
      const response = await api.get(
        `/workspace/workspaces/${personalWorkspaceId}/versions`
      );
      setVersions(response.data.versions || []);
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to load version history'));
    } finally {
      setIsLoadingVersions(false);
    }
  }

  async function handleRestoreVersion() {
    if (!personalWorkspaceId || !versionToRestore) return;
    setModalError('');
    setIsWorking(true);
    try {
      const response = await api.post(
        `/workspace/workspaces/${personalWorkspaceId}/versions/${versionToRestore._id}/restore`
      );
      setIsWorkspaceSaved(true);
      setVersionToRestore(null);
      setModal(null);
      navigate(`/workspace/${response.data.snapshot._id}`, { replace: true });
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to restore workspace version'));
    } finally {
      setIsWorking(false);
    }
  }

  function openWorkspaceRename() {
    setModalError('');
    setRenamedWorkspaceName(workspaceName || snapshot?.name || '');
    setModal('rename-workspace');
  }

  async function handleRenameWorkspace(event) {
    event.preventDefault();
    const nextName = renamedWorkspaceName.trim();
    setModalError('');
    setIsWorking(true);
    try {
      if (personalWorkspaceId) {
        await api.patch(`/workspace/workspaces/${personalWorkspaceId}`, {
          name: nextName
        });
      }

      if (mode === 'editable' && sessionId && rootPath && rootPath !== nextName) {
        const previousRoot = rootPath;
        await api.patch(`/session/${sessionId}/path`, {
          path: previousRoot,
          newPath: nextName
        });
        const remapPath = (filePath) => {
          if (filePath === previousRoot) return nextName;
          if (filePath.startsWith(`${previousRoot}/`)) {
            return `${nextName}${filePath.slice(previousRoot.length)}`;
          }
          return filePath;
        };
        updateOpenFiles((current) => current.map((file) => ({
          ...file,
          path: remapPath(file.path)
        })));
        setSelectedPath((current) => remapPath(current));
        setRootPath(nextName);
        await refreshSessionTree(sessionId);
        setIsWorkspaceSaved(false);
      }

      setWorkspaceName(nextName);
      setSnapshot((current) => current ? { ...current, name: nextName } : current);
      setModal(null);
      setNotice('Workspace renamed');
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to rename workspace'));
    } finally {
      setIsWorking(false);
    }
  }

  async function handleCreateFile(event) {
    event.preventDefault();
    setModalError('');
    setIsWorking(true);
    try {
      const filePath = newFilePath.trim().replace(/\\/g, '/');
      const currentSessionId = sessionId || await createSession();
      setSessionId(currentSessionId);
      await api.post(`/session/${currentSessionId}/file`, {
        path: filePath,
        content: '',
        createOnly: true
      });
      await refreshSessionTree(currentSessionId);
      setMode('editable');
      setIsWorkspaceSaved(false);
      setModal(null);
      await loadFile(filePath, 'editable', currentSessionId, true);
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to create file'));
    } finally {
      setIsWorking(false);
    }
  }

  async function handleCreateFolder(event) {
    event.preventDefault();
    setModalError('');
    setIsWorking(true);
    try {
      const folderPath = newFolderPath.trim().replace(/\\/g, '/');
      const currentSessionId = sessionId || await createSession();
      setSessionId(currentSessionId);
      await api.post(`/session/${currentSessionId}/folder`, { path: folderPath });
      await refreshSessionTree(currentSessionId);
      setMode('editable');
      setIsWorkspaceSaved(false);
      setModal(null);
      setNotice('Folder created');
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to create folder'));
    } finally {
      setIsWorking(false);
    }
  }

  function openPathModal(type, node = null) {
    const parentPath = node?.type === 'directory' ? node.path : rootPath;
    const parentPrefix = parentPath ? `${parentPath}/` : '';
    setPathActionTarget(node);
    setModalError('');

    if (type === 'file') setNewFilePath(parentPrefix);
    if (type === 'folder') setNewFolderPath(parentPrefix);
    if (type === 'rename') setRenamedPath(node?.path || '');
    setModal(type);
  }

  function handleTreeAction(action, node) {
    if (action === 'new-file') openPathModal('file', node);
    if (action === 'new-folder') openPathModal('folder', node);
    if (action === 'rename') openPathModal('rename', node);
    if (action === 'delete') openPathModal('delete', node);
  }

  async function handleRenamePath(event) {
    event.preventDefault();
    setModalError('');
    setIsWorking(true);
    try {
      const previousPath = pathActionTarget.path;
      const nextPath = renamedPath.trim().replace(/\\/g, '/');
      await api.patch(`/session/${sessionId}/path`, {
        path: previousPath,
        newPath: nextPath
      });

      const remapPath = (filePath) => {
        if (filePath === previousPath) return nextPath;
        if (filePath.startsWith(`${previousPath}/`)) {
          return `${nextPath}${filePath.slice(previousPath.length)}`;
        }
        return filePath;
      };

      updateOpenFiles((current) => current.map((file) => ({
        ...file,
        path: remapPath(file.path)
      })));
      setSelectedPath((current) => remapPath(current));
      await refreshSessionTree(sessionId);
      setIsWorkspaceSaved(false);
      setModal(null);
      setNotice('Path renamed');
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to rename path'));
    } finally {
      setIsWorking(false);
    }
  }

  async function handleDeletePath() {
    setModalError('');
    setIsWorking(true);
    try {
      const deletedPath = pathActionTarget.path;
      await api.delete(`/session/${sessionId}/path`, {
        data: { path: deletedPath }
      });

      const remainingFiles = openFilesRef.current.filter((file) => (
        file.path !== deletedPath && !file.path.startsWith(`${deletedPath}/`)
      ));
      updateOpenFiles(remainingFiles);
      if (
        selectedPath === deletedPath ||
        selectedPath.startsWith(`${deletedPath}/`)
      ) {
        setSelectedPath(remainingFiles.at(-1)?.path || '');
      }
      await refreshSessionTree(sessionId);
      setIsWorkspaceSaved(false);
      setModal(null);
      setNotice('Path deleted');
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to delete path'));
    } finally {
      setIsWorking(false);
    }
  }

  function closeFileTab(filePath) {
    const file = openFilesRef.current.find((openFile) => openFile.path === filePath);
    if (file?.isDirty && !window.confirm(`Close ${filePath} without saving?`)) return;

    const currentIndex = openFilesRef.current.findIndex((openFile) => openFile.path === filePath);
    const remainingFiles = openFilesRef.current.filter((openFile) => openFile.path !== filePath);
    updateOpenFiles(remainingFiles);
    if (selectedPath === filePath) {
      const nextFile = remainingFiles[Math.min(currentIndex, remainingFiles.length - 1)];
      setSelectedPath(nextFile?.path || '');
    }
  }

  async function handleFolderImport(event) {
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = '';
    if (!selectedFiles.length) return;

    if ((tree.length || hasDirtyFiles) && !window.confirm(
      'Open this folder as a new workspace? The current workspace will remain available only if you saved it.'
    )) return;

    setIsWorking(true);
    setError('');
    try {
      const candidates = selectedFiles.filter((file) => {
        const relativePath = file.webkitRelativePath || file.name;
        const segments = relativePath.split('/');
        return !segments.some((segment) => (
          IGNORED_IMPORT_DIRECTORIES.has(segment.toLowerCase())
        ));
      });

      if (candidates.length > MAX_IMPORTED_FILES) {
        throw new Error(`A folder can contain at most ${MAX_IMPORTED_FILES} imported files`);
      }

      const totalBytes = candidates.reduce((sum, file) => sum + file.size, 0);
      if (totalBytes > MAX_IMPORTED_BYTES) {
        throw new Error('The selected folder exceeds the 25 MB workspace limit');
      }

      const skippedFiles = [];
      const files = [];
      for (const file of candidates) {
        if (file.size > MAX_IMPORTED_FILE_BYTES) {
          skippedFiles.push(file.name);
          continue;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.includes(0)) {
          skippedFiles.push(file.name);
          continue;
        }
        files.push({
          path: file.webkitRelativePath || file.name,
          content: new TextDecoder().decode(bytes)
        });
      }

      if (!files.length) throw new Error('The selected folder has no supported text files');

      const importedRoot = files[0].path.split('/')[0];
      const sessionResponse = await api.post('/workspace/sessions', {
        name: importedRoot
      });
      const currentSessionId = sessionResponse.data.sessionId;
      newSessionPromise.current = Promise.resolve(currentSessionId);
      setSessionId(currentSessionId);
      setWorkspaceName(sessionResponse.data.workspaceName);
      setRootPath(sessionResponse.data.rootPath);
      const response = await api.post(`/session/${currentSessionId}/upload-batch`, { files });
      const nextTree = response.data.tree || [];
      setTree(nextTree);
      setMode('editable');
      setIsWorkspaceSaved(false);
      updateOpenFiles([]);
      setSelectedPath('');
      const firstFile = findFirstFile(nextTree);
      if (firstFile) await loadFile(firstFile.path, 'editable', currentSessionId, true);
      setNotice(
        skippedFiles.length
          ? `Folder opened; ${skippedFiles.length} binary or oversized file(s) skipped`
          : `Folder opened with ${files.length} files`
      );
    } catch (requestError) {
      setError(getApiError(requestError, requestError.message || 'Unable to open folder'));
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
        code: 'UNSUPPORTED_LANGUAGE',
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
      }, {
        // ECS tasks can take longer than the general API timeout to start.
        timeout: 150000
      });
      setExecutionResult(response.data);
    } catch (requestError) {
      const response = requestError.response?.data;
      setExecutionResult({
        code: response?.code || 'EXECUTION_FAILED',
        output: response?.output || '',
        error: response?.error || getApiError(requestError, 'Unable to execute code'),
        exitCode: response?.exitCode ?? null,
        executionTime: response?.executionTime ?? 0
      });
    } finally {
      setIsExecuting(false);
    }
  }

  async function downloadSnapshot(
    targetSnapshotId = snapshotId,
    targetName = snapshot?.name || workspaceName || 'snapshot'
  ) {
    if (!targetSnapshotId || targetSnapshotId === 'new') return;
    setIsWorking(true);
    try {
      const response = await api.get(
        `/workspace/snapshots/${targetSnapshotId}/download`,
        { responseType: 'blob' }
      );
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${targetName}.zip`;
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
            onClick={leaveWorkspace}
            title="Back to dashboard"
            aria-label="Back to dashboard"
          >
            <ArrowLeft size={18} />
          </button>
          <Brand
            compact
            onClick={(event) => {
              event.preventDefault();
              leaveWorkspace();
            }}
          />
          <span className="workspace-divider" />
          <div className="workspace-title">
            <strong>{workspaceName || snapshot?.name || 'Untitled workspace'}</strong>
            {(mode === 'editable' || personalWorkspaceId) && (
              <button
                className="workspace-title-action"
                type="button"
                onClick={openWorkspaceRename}
                title="Rename workspace"
                aria-label="Rename workspace"
              >
                <Pencil size={12} />
              </button>
            )}
            <span className={`mode-badge ${mode}`}>{mode === 'viewer' ? 'READ ONLY' : 'EDITABLE'}</span>
            {hasUnsavedWorkspace && <span className="mode-badge unsaved">UNSAVED</span>}
          </div>
        </div>

        <div className="workspace-actions">
          <button
            className="button run-button"
            type="button"
            onClick={runCode}
            disabled={!selectedPath || isFileLoading || isExecuting}
            title="Run code (Ctrl+Enter)"
          >
            {isExecuting ? <span className="spinner small" /> : <Play size={16} />}
            {isExecuting ? 'Running' : 'Run code'}
          </button>
          {mode === 'viewer' && (
            <button className="button secondary" type="button" onClick={makeEditableCopy} disabled={isWorking}>
              <GitFork size={16} /> Edit copy
            </button>
          )}
          {snapshot?._id && (
            <button
              className="icon-button"
              type="button"
              onClick={() => downloadSnapshot(snapshot._id, workspaceName || snapshot.name)}
              title="Download workspace"
              aria-label="Download workspace"
            >
              <Download size={18} />
            </button>
          )}
          {personalWorkspaceId && (
            <button className="icon-button" type="button" onClick={openVersionHistory} title="Version history" aria-label="Version history">
              <History size={18} />
            </button>
          )}
          <button
            className="button secondary"
            type="button"
            onClick={() => openSaveModal('personal')}
            disabled={isWorking}
            title="Save workspace (Ctrl+Shift+S)"
          >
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
              <div className="sidebar-actions">
                <button
                  className="icon-button compact"
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  disabled={isWorking}
                  title="Open folder from computer"
                  aria-label="Open folder from computer"
                >
                  <FolderOpen size={16} />
                </button>
                <button
                  className="icon-button compact"
                  type="button"
                  onClick={() => openPathModal('folder')}
                  title="New folder"
                  aria-label="New folder"
                >
                  <FolderPlus size={16} />
                </button>
                <button
                  className="icon-button compact"
                  type="button"
                  onClick={() => openPathModal('file')}
                  title="New file"
                  aria-label="New file"
                >
                  <FilePlus2 size={16} />
                </button>
                <input
                  ref={folderInputRef}
                  className="folder-input"
                  type="file"
                  multiple
                  webkitdirectory=""
                  directory=""
                  onChange={handleFolderImport}
                />
              </div>
            )}
          </div>
          <label className="sidebar-search">
            <Search size={13} />
            <input
              ref={searchInputRef}
              type="search"
              value={fileSearch}
              onChange={(event) => setFileSearch(event.target.value)}
              placeholder="Search files"
              aria-label="Search files"
            />
            <kbd>Ctrl P</kbd>
          </label>
          {isLoading ? <div className="sidebar-loader"><span className="spinner small" /></div> : (
            fileSearch && !visibleTree.length
              ? <p className="sidebar-empty">No matching files</p>
              : (
                <FileTree
                  editable={mode === 'editable'}
                  expandAll={Boolean(fileSearch)}
                  nodes={visibleTree}
                  rootPath={rootPath}
                  selectedPath={selectedPath}
                  onAction={handleTreeAction}
                  onSelect={handleSelectFile}
                />
              )
          )}
        </aside>

        <main className="editor-area">
          {selectedPath ? (
            <>
              <div className="editor-tabbar">
                <div className="editor-tabs">
                  {openFiles.map((file) => (
                    <div
                      className={`editor-tab${file.path === selectedPath ? ' is-active' : ''}`}
                      key={file.path}
                      title={file.path}
                    >
                      <button
                        className="editor-tab-select"
                        type="button"
                        onClick={() => setSelectedPath(file.path)}
                      >
                        <Code2 size={14} />
                        <span>{file.path.split('/').pop()}</span>
                        {file.isDirty && <i />}
                      </button>
                      <button
                        className="editor-tab-close"
                        type="button"
                        onClick={() => closeFileTab(file.path)}
                        title={`Close ${file.path}`}
                        aria-label={`Close ${file.path}`}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="editor-tools">
                  <button className="icon-button compact" type="button" onClick={copyCode} title="Copy code" aria-label="Copy code"><Copy size={16} /></button>
                  {mode === 'editable' && (
                    <button className="icon-button compact" type="button" onClick={() => saveCurrentFile()} disabled={!isDirty || isWorking} title="Save file (Ctrl+S)" aria-label="Save file"><Save size={16} /></button>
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
                        const nextContent = value ?? '';
                        if (nextContent === content) return;
                        setIsWorkspaceSaved(false);
                        updateOpenFiles((current) => current.map((file) => (
                          file.path === selectedPath
                            ? { ...file, content: nextContent, isDirty: true }
                            : file
                        )));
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
                <button className="button secondary" type="button" onClick={() => openPathModal('file')}>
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
                <div className="execution-placeholder"><span className="spinner small" /> Running...</div>
              ) : executionResult ? (
                <>
                  {executionResult.output && <pre>{executionResult.output}</pre>}
                  {executionResult.error && (
                    <div className="execution-error-detail">
                      <div>
                        <strong>{executionErrorTitle(executionResult.code, executionResult.exitCode)}</strong>
                        {executionResult.code && <code>{executionResult.code}</code>}
                      </div>
                      <pre className="stderr-output">{executionResult.error}</pre>
                    </div>
                  )}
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
        <span>
          {mode === 'viewer' ? 'Snapshot viewer' : 'Workspace session'}
          {snapshot?.version ? ` · Version ${snapshot.version}` : ''}
        </span>
        <span className="statusbar-file">
          <span>{selectedPath || 'No file selected'}</span>
          {selectedPath && <strong>{languageLabel(selectedPath)}</strong>}
        </span>
      </footer>

      {(modal === 'personal' || modal === 'team') && (
        <Modal title={modal === 'team' ? 'Save to team' : 'Save to cloud'} onClose={closeSaveModal}>
          <form className="modal-form" onSubmit={handleSnapshotSave}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>{modal === 'team' ? 'Snapshot name' : 'Workspace name'}</span>
              <input
                autoFocus
                type="text"
                maxLength={modal === 'team' ? 120 : 80}
                value={snapshotName}
                onChange={(event) => setSnapshotName(event.target.value)}
                required
              />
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
              <button className="button ghost" type="button" onClick={closeSaveModal}>Cancel</button>
              <button className="button primary" disabled={isWorking}>
                {isWorking
                  ? <span className="spinner small" />
                  : modal === 'team'
                    ? 'Save snapshot'
                    : personalWorkspaceId
                      ? 'Save new version'
                      : 'Save workspace'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'history' && (
        <Modal title="Version history" onClose={() => setModal(null)} wide>
          <div className="modal-form version-history-modal">
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            {isLoadingVersions ? (
              <div className="section-loader"><span className="spinner" /></div>
            ) : versions.length ? (
              <div className="version-list">
                {versions.map((version, index) => (
                  <article className="version-row" key={version._id}>
                    <div className="version-details">
                      <strong>
                        Version {version.version || 1}
                        {index === 0 && <span className="version-latest">Latest</span>}
                        {version._id === snapshot?._id && <span className="version-current">Open</span>}
                      </strong>
                      <span>{formatDate(version.timestamp)}</span>
                      <span>{version.fileCount} files · {formatBytes(version.archiveSize)}</span>
                    </div>
                    <div className="version-actions">
                      <button
                        className="icon-button compact"
                        type="button"
                        onClick={() => downloadSnapshot(
                          version._id,
                          `${workspaceName || version.name}-v${version.version || 1}`
                        )}
                        title="Download version"
                        aria-label={`Download version ${version.version || 1}`}
                      >
                        <Download size={15} />
                      </button>
                      <button
                        className="button ghost"
                        type="button"
                        onClick={() => {
                          setModal(null);
                          navigate(`/workspace/${version._id}`);
                        }}
                      >
                        Open
                      </button>
                      {index !== 0 && (
                        <button
                          className="button secondary"
                          type="button"
                          disabled={hasUnsavedWorkspace}
                          title={hasUnsavedWorkspace ? 'Save or discard current changes first' : 'Restore as latest version'}
                          onClick={() => {
                            setModalError('');
                            setVersionToRestore(version);
                            setModal('restore-version');
                          }}
                        >
                          <RotateCcw size={14} /> Restore
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="modal-copy">No saved versions were found.</p>
            )}
          </div>
        </Modal>
      )}

      {modal === 'restore-version' && versionToRestore && (
        <Modal title={`Restore version ${versionToRestore.version || 1}?`} onClose={() => setModal('history')}>
          <div className="modal-form">
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <p className="modal-copy">
              This creates a new latest version from the selected version. Existing history will remain available.
            </p>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal('history')}>Cancel</button>
              <button className="button primary" type="button" onClick={handleRestoreVersion} disabled={isWorking}>
                {isWorking ? <span className="spinner small" /> : <><RotateCcw size={15} /> Restore version</>}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {modal === 'rename-workspace' && (
        <Modal title="Rename workspace" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleRenameWorkspace}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>Workspace name</span>
              <input
                autoFocus
                type="text"
                minLength={1}
                maxLength={80}
                value={renamedWorkspaceName}
                onChange={(event) => setRenamedWorkspaceName(event.target.value)}
                required
              />
            </label>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button
                className="button primary"
                disabled={isWorking || renamedWorkspaceName.trim() === (workspaceName || snapshot?.name)}
              >
                {isWorking ? <span className="spinner small" /> : 'Rename'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {navigationBlocker.state === 'blocked' && modal !== 'personal' && (
        <Modal title="Save workspace before leaving?" onClose={cancelLeavingWorkspace}>
          <div className="modal-form">
            <p className="modal-copy">
              This workspace has not been saved to the cloud. Save it now, discard it, or continue editing.
            </p>
            <div className="modal-actions leave-workspace-actions">
              <button className="button ghost" type="button" onClick={cancelLeavingWorkspace}>Cancel</button>
              <button className="button danger-button" type="button" onClick={discardAndLeaveWorkspace}>Discard</button>
              <button className="button primary" type="button" onClick={saveAndLeaveWorkspace}>
                <CloudUpload size={16} /> Save to cloud
              </button>
            </div>
          </div>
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

      {modal === 'folder' && (
        <Modal title="New folder" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleCreateFolder}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>Folder path</span>
              <input autoFocus type="text" value={newFolderPath} onChange={(event) => setNewFolderPath(event.target.value)} placeholder="src/components" required />
            </label>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button primary" disabled={isWorking}>Create folder</button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'rename' && pathActionTarget && (
        <Modal title="Rename or move" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleRenamePath}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>New path</span>
              <input autoFocus type="text" value={renamedPath} onChange={(event) => setRenamedPath(event.target.value)} required />
            </label>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button primary" disabled={isWorking || renamedPath === pathActionTarget.path}>Save</button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'delete' && pathActionTarget && (
        <Modal title={`Delete ${pathActionTarget.name}?`} onClose={() => setModal(null)}>
          <div className="modal-form">
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <p className="modal-copy">
              {pathActionTarget.type === 'directory'
                ? 'This folder and everything inside it will be removed from the workspace.'
                : 'This file will be removed from the workspace.'}
            </p>
            <code className="path-preview">{pathActionTarget.path}</code>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button danger-button" type="button" onClick={handleDeletePath} disabled={isWorking}>Delete</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
