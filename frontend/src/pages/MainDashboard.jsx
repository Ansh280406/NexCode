import {
  ArrowRight,
  Clock3,
  Code2,
  FileArchive,
  FolderPlus,
  Plus,
  RefreshCw,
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
  const [modalError, setModalError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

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
    setModal(type);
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

  async function handleNewWorkspace() {
    setIsCreatingWorkspace(true);
    setError('');
    try {
      const response = await api.post('/workspace/sessions');
      navigate('/workspace/new', {
        state: { sessionId: response.data.sessionId }
      });
    } catch (requestError) {
      setError(getApiError(requestError, 'Unable to create workspace'));
    } finally {
      setIsCreatingWorkspace(false);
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
              onClick={handleNewWorkspace}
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
                  <h2>Personal snapshots</h2>
                  <span>{dashboard?.personalSnapshots.length || 0} saved</span>
                </div>
              </div>
              {dashboard?.personalSnapshots.length ? (
                <div className="item-grid">
                  {dashboard.personalSnapshots.map((snapshot) => (
                    <button
                      className="item-card snapshot-card"
                      type="button"
                      key={snapshot._id}
                      onClick={() => navigate(`/workspace/${snapshot._id}`)}
                    >
                      <div className="item-icon snapshot-icon"><FileArchive size={20} /></div>
                      <div className="item-card-content">
                        <strong>{snapshot.name}</strong>
                        <span><Clock3 size={13} /> {formatDate(snapshot.timestamp)}</span>
                        <span>{snapshot.fileCount} files · {formatBytes(snapshot.archiveSize)}</span>
                      </div>
                      <ArrowRight className="item-arrow" size={17} />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="empty-band">
                  <Code2 size={22} />
                  <span>No personal snapshots yet</span>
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
                    <button
                      className="item-card team-card"
                      type="button"
                      key={team._id}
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
    </AppShell>
  );
}
