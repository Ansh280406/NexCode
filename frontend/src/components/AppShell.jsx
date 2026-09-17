import { LogOut, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import Brand from './Brand';
import useAuth from '../hooks/useAuth';

export default function AppShell({ children }) {
  const { logout, user } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <Brand />
        <div className="header-account">
          <span className="account-name">
            <UserRound size={16} aria-hidden="true" />
            {user?.displayName}
          </span>
          <button
            className="icon-button"
            type="button"
            onClick={handleLogout}
            title="Log out"
            aria-label="Log out"
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>
      <main className="app-content">{children}</main>
    </div>
  );
}
