import {
  ArrowLeft,
  Check,
  Clock3,
  Copy,
  FileArchive,
  LogOut,
  RefreshCw,
  UsersRound
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import api, { getApiError } from '../api/client';
import AppShell from '../components/AppShell';
import Modal from '../components/Modal';
import { formatBytes, formatDate, getInitials } from '../utils/formatters';

export default function TeamDashboard() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [showLeaveConfirmation, setShowLeaveConfirmation] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState('');

  const loadTeam = useCallback(async () => {
    setError('');
    setIsLoading(true);
    try {
      const response = await api.get(`/teams/${id}`);
      setData(response.data);
    } catch (requestError) {
      setError(getApiError(requestError, 'Unable to load team'));
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    // Fetch the selected team's current snapshot dashboard.
    // oxlint-disable-next-line react/set-state-in-effect
    loadTeam();
  }, [loadTeam]);

  async function copyTeamCode() {
    await navigator.clipboard.writeText(data.team.teamCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  async function handleLeaveTeam(event) {
    event.preventDefault();
    setLeaveError('');
    setIsLeaving(true);
    try {
      await api.delete(`/teams/${id}/members/me`);
      navigate('/dashboard', { replace: true });
    } catch (requestError) {
      setLeaveError(getApiError(requestError, 'Unable to leave team'));
      setIsLeaving(false);
    }
  }

  return (
    <AppShell>
      <div className="dashboard-page">
        <button className="back-link" type="button" onClick={() => navigate('/dashboard')}>
          <ArrowLeft size={16} /> Dashboard
        </button>

        {isLoading ? (
          <div className="section-loader"><span className="spinner" /></div>
        ) : error ? (
          <div className="inline-error" role="alert">
            <span>{error}</span>
            <button className="button ghost" type="button" onClick={loadTeam}>
              <RefreshCw size={15} /> Retry
            </button>
          </div>
        ) : (
          <>
            <header className="team-heading">
              <div>
                <span className="eyebrow">TEAM WORKSPACE</span>
                <h1>{data.team.name}</h1>
              </div>
              <div className="team-heading-actions">
                {!data.team.isOwner && (
                  <button
                    className="button secondary"
                    type="button"
                    onClick={() => {
                      setLeaveError('');
                      setShowLeaveConfirmation(true);
                    }}
                  >
                    <LogOut size={16} /> Leave team
                  </button>
                )}
                <button className="team-code" type="button" onClick={copyTeamCode}>
                  <span>TEAM CODE</span>
                  <strong>{data.team.teamCode}</strong>
                  {copied ? <Check size={17} /> : <Copy size={17} />}
                </button>
              </div>
            </header>

            <section className="dashboard-section members-section">
              <div className="section-heading">
                <div>
                  <h2>Members</h2>
                  <span>{data.team.members.length} total</span>
                </div>
              </div>
              <div className="member-list">
                {data.team.members.map((member) => (
                  <div className="member-row" key={member._id}>
                    <span className="avatar">{getInitials(member.displayName)}</span>
                    <div>
                      <strong>{member.displayName}</strong>
                      <span>{member.email}</span>
                    </div>
                    {data.team.owner?._id === member._id && <span className="role-label">Owner</span>}
                  </div>
                ))}
              </div>
            </section>

            <section className="dashboard-section">
              <div className="section-heading">
                <div>
                  <h2>Team snapshots</h2>
                  <span>{data.snapshots.length} saved</span>
                </div>
              </div>
              {data.snapshots.length ? (
                <div className="snapshot-list">
                  {data.snapshots.map((snapshot) => (
                    <button
                      className="snapshot-row"
                      type="button"
                      key={snapshot._id}
                      onClick={() => navigate(`/workspace/${snapshot._id}`)}
                    >
                      <span className="item-icon snapshot-icon"><FileArchive size={19} /></span>
                      <span className="snapshot-main">
                        <strong>{snapshot.name}</strong>
                        <span>by {snapshot.owner.displayName}</span>
                      </span>
                      <span className="snapshot-meta"><Clock3 size={13} /> {formatDate(snapshot.timestamp)}</span>
                      <span className="snapshot-meta">{snapshot.fileCount} files · {formatBytes(snapshot.archiveSize)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="empty-band">
                  <UsersRound size={22} />
                  <span>No team snapshots yet</span>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {showLeaveConfirmation && data && (
        <Modal title="Leave team" onClose={() => setShowLeaveConfirmation(false)}>
          <form className="modal-form" onSubmit={handleLeaveTeam}>
            {leaveError && <div className="form-error" role="alert">{leaveError}</div>}
            <p className="modal-copy">
              Leave <strong>{data.team.name}</strong>? You will lose access to its shared workspaces.
            </p>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={() => setShowLeaveConfirmation(false)}>Cancel</button>
              <button className="button danger-button" disabled={isLeaving}>
                {isLeaving ? <span className="spinner small" /> : 'Leave team'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
