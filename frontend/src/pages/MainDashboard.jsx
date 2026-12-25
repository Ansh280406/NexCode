import {
  ArrowRight,
  Clock3,
  Code2,
  FileArchive,
  FolderPlus,
  LogOut,
  Plus,
  RefreshCw,
  Trash2,
  UsersRound
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import api, { getApiError } from '../api/client';
import AppShell from '../components/AppShell';
import Modal from '../components/Modal';
import { formatBytes, formatDate } from '../utils/formatters';

export default function MainDashboard() {
  const navigate = useNavigate();
  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isCreatingWorkspace, setIsCreatingWorkspace] = useState(false);
  const [modal, setModal] = useState(null);
  const [teamName, setTeamName] = useState('');
  const [teamCode, setTeamCode] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [modalError, setModalError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [workspaceToDelete, setWorkspaceToDelete] = useState(null);
  const [teamToLeave, setTeamToLeave] = useState(null);

  const loadDashboard = useCallback(async () => {
    setError('');
    setIsLoading(true);
    try {
      const response = await api.get('/workspace/dashboard');
      setDashboard(response.data);
    } catch (requestError) {
      setError(getApiError(requestError, 'Unable to load dashboard'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Fetch the authenticated dashboard when this route becomes active.
    // oxlint-disable-next-line react/set-state-in-effect
    loadDashboard();
  }, [loadDashboard]);

  function openModal(type) {
    setModalError('');
    setTeamName('');
    setTeamCode('');
    setWorkspaceName('');
    setModal(type);
  }

  function confirmWorkspaceDeletion(workspace) {
    setModalError('');
    setWorkspaceToDelete(workspace);
    setModal('delete-workspace');
  }

  function confirmLeaveTeam(team) {
    setModalError('');
    setTeamToLeave(team);
    setModal('leave-team');
  }

  async function handleCreateTeam(event) {
    event.preventDefault();
    setModalError('');
    setIsSubmitting(true);
    try {
      const response = await api.post('/teams', { name: teamName });
      setModal(null);
      navigate(`/team/${response.data.team._id}`);
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to create team'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleJoinTeam(event) {
    event.preventDefault();
    setModalError('');
    setIsSubmitting(true);
    try {
      const response = await api.post('/teams/join', { teamCode });
      setModal(null);
      navigate(`/team/${response.data.team._id}`);
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to join team'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleNewWorkspace(event) {
    event.preventDefault();
    setIsCreatingWorkspace(true);
    setModalError('');
    try {
      const response = await api.post('/workspace/sessions', {
        name: workspaceName
      });
      setModal(null);
      navigate('/workspace/new', {
        state: {
          sessionId: response.data.sessionId,
          workspaceName: response.data.workspaceName,
          rootPath: response.data.rootPath
        }
      });
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to create workspace'));
    } finally {
      setIsCreatingWorkspace(false);
    }
  }

  async function handleDeleteWorkspace(event) {
    event.preventDefault();
    if (!workspaceToDelete) return;

    setModalError('');
    setIsSubmitting(true);
    try {
      await api.delete(`/workspace/snapshots/${workspaceToDelete._id}`);
      setDashboard((current) => current ? {
        ...current,
        personalSnapshots: current.personalSnapshots.filter(
          (workspace) => workspace._id !== workspaceToDelete._id
        )
      } : current);
      setModal(null);
      setWorkspaceToDelete(null);
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to delete workspace'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleLeaveTeam(event) {
    event.preventDefault();
    if (!teamToLeave) return;

    setModalError('');
    setIsSubmitting(true);
    try {
      await api.delete(`/teams/${teamToLeave._id}/members/me`);
      setDashboard((current) => current ? {
        ...current,
        teams: current.teams.filter((team) => team._id !== teamToLeave._id)
      } : current);
      setModal(null);
      setTeamToLeave(null);
    } catch (requestError) {
      setModalError(getApiError(requestError, 'Unable to leave team'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AppShell>
      <div className="dashboard-page">
        <header className="page-heading-row">
          <div>
            <span className="eyebrow">YOUR WORK</span>
            <h1>Dashboard</h1>
          </div>
          <div className="page-actions">
            <button
              className="button secondary"
              type="button"
              onClick={() => openModal('join')}
            >
              <UsersRound size={17} /> Join team
            </button>
            <button
              className="button secondary"
              type="button"
              onClick={() => openModal('create')}
            >
              <FolderPlus size={17} /> Create team
            </button>
            <button
              className="button primary"
              type="button"
              onClick={() => openModal('workspace')}
              disabled={isCreatingWorkspace}
            >
              {isCreatingWorkspace ? <span className="spinner small" /> : <Plus size={17} />}
              New workspace
            </button>
          </div>
        </header>

        {error && (
          <div className="inline-error" role="alert">
            <span>{error}</span>
            <button className="button ghost" type="button" onClick={loadDashboard}>
              <RefreshCw size={15} /> Retry
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="section-loader"><span className="spinner" /></div>
        ) : (
          <>
            <section className="dashboard-section">
              <div className="section-heading">
                <div>
                  <h2>My workspaces</h2>
                  <span>{dashboard?.personalSnapshots.length || 0} saved</span>
                </div>
              </div>
              {dashboard?.personalSnapshots.length ? (
                <div className="item-grid">
                  {dashboard.personalSnapshots.map((snapshot) => (
                    <div className="item-card dashboard-item-card snapshot-card" key={snapshot._id}>
                      <button
                        className="dashboard-card-open"
                        type="button"
                        onClick={() => navigate(`/workspace/${snapshot._id}`)}
                      >
                        <div className="item-icon snapshot-icon"><FileArchive size={20} /></div>
                        <div className="item-card-content">
                          <strong>{snapshot.name}</strong>
                          <span><Clock3 size={13} /> {formatDate(snapshot.timestamp)}</span>
                          <span>
                            {snapshot.fileCount} files · {formatBytes(snapshot.archiveSize)} · {snapshot.versionCount || 1} version{snapshot.versionCount === 1 ? '' : 's'}
                          </span>
                        </div>
                        <ArrowRight className="item-arrow" size={17} />
                      </button>
                      <button
                        className="dashboard-card-action danger"
                        type="button"
                        title={`Delete ${snapshot.name}`}
                        aria-label={`Delete ${snapshot.name}`}
                        onClick={() => confirmWorkspaceDeletion(snapshot)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-band">
                  <Code2 size={22} />
                  <span>No workspaces saved yet</span>
                </div>
              )}
            </section>

            <section className="dashboard-section">
              <div className="section-heading">
                <div>
                  <h2>Teams</h2>
                  <span>{dashboard?.teams.length || 0} joined</span>
                </div>
              </div>
              {dashboard?.teams.length ? (
                <div className="item-grid">
                  {dashboard.teams.map((team) => (
                    <div className="item-card dashboard-item-card team-card" key={team._id}>
                      <button
                        className="dashboard-card-open"
                        type="button"
                        onClick={() => navigate(`/team/${team._id}`)}
                      >
                        <div className="item-icon team-icon"><UsersRound size={20} /></div>
                        <div className="item-card-content">
                          <strong>{team.name}</strong>
                          <span>{team.members.length} member{team.members.length === 1 ? '' : 's'}</span>
                          <code>{team.teamCode}</code>
                        </div>
                        <ArrowRight className="item-arrow" size={17} />
                      </button>
                      {!team.isOwner && (
                        <button
                          className="dashboard-card-action"
                          type="button"
                          title={`Leave ${team.name}`}
                          aria-label={`Leave ${team.name}`}
                          onClick={() => confirmLeaveTeam(team)}
                        >
                          <LogOut size={15} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-band">
                  <UsersRound size={22} />
                  <span>No teams joined yet</span>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {modal === 'create' && (
        <Modal title="Create team" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleCreateTeam}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>Team name</span>
              <input
                autoFocus
                type="text"
                minLength={2}
                maxLength={100}
                value={teamName}
                onChange={(event) => setTeamName(event.target.value)}
                required
              />
            </label>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button primary" disabled={isSubmitting}>Create team</button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'join' && (
        <Modal title="Join team" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleJoinTeam}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>Team code</span>
              <input
                className="code-input"
                autoFocus
                type="text"
                minLength={6}
                maxLength={6}
                value={teamCode}
                onChange={(event) => setTeamCode(event.target.value.toUpperCase())}
                required
              />
            </label>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button primary" disabled={isSubmitting}>Join team</button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'workspace' && (
        <Modal title="New workspace" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleNewWorkspace}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <label className="field">
              <span>Workspace name</span>
              <input
                autoFocus
                type="text"
                minLength={1}
                maxLength={80}
                value={workspaceName}
                onChange={(event) => setWorkspaceName(event.target.value)}
                placeholder="My project"
                required
              />
            </label>
            <p className="modal-copy">This name will also be used for the workspace root folder.</p>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button primary" disabled={isCreatingWorkspace}>
                {isCreatingWorkspace ? <span className="spinner small" /> : 'Create workspace'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'delete-workspace' && workspaceToDelete && (
        <Modal title="Delete workspace" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleDeleteWorkspace}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <p className="modal-copy">
              Delete <strong>{workspaceToDelete.name}</strong>? Its saved files, cloud archives, and complete version history will be permanently removed.
            </p>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button danger-button" disabled={isSubmitting}>
                {isSubmitting ? <span className="spinner small" /> : 'Delete workspace'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {modal === 'leave-team' && teamToLeave && (
        <Modal title="Leave team" onClose={() => setModal(null)}>
          <form className="modal-form" onSubmit={handleLeaveTeam}>
            {modalError && <div className="form-error" role="alert">{modalError}</div>}
            <p className="modal-copy">
              Leave <strong>{teamToLeave.name}</strong>? You will lose access to its shared workspaces.
            </p>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setModal(null)}>Cancel</button>
              <button className="button danger-button" disabled={isSubmitting}>
                {isSubmitting ? <span className="spinner small" /> : 'Leave team'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
