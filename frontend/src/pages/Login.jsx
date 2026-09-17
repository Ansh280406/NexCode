import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';

import { getApiError } from '../api/client';
import Brand from '../components/Brand';
import useAuth from '../hooks/useAuth';

export default function Login() {
  const { isLoading, login, logout, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      await login(form);
      const destination = location.state?.from?.pathname || '/dashboard';
      navigate(destination, { replace: true });
    } catch (requestError) {
      setError(getApiError(requestError, 'Unable to sign in'));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-panel">
        <div className="auth-header-brand">
          <Brand to="/login" />
        </div>
        <div className="auth-heading">
          <span className="eyebrow">WELCOME BACK</span>
          <h1>Sign in</h1>
          <p>Continue to your workspaces and teams.</p>
        </div>

        {!isLoading && user && (
          <div className="auth-session-card">
            <div className="session-user-info">
              <span className="session-label">Active Session</span>
              <strong className="session-email">{user.email}</strong>
            </div>
            <div className="session-actions">
              <button
                type="button"
                className="button primary small"
                onClick={() => navigate('/dashboard')}
              >
                Dashboard &rarr;
              </button>
              <button
                type="button"
                className="button secondary small"
                onClick={() => logout()}
              >
                Logout
              </button>
            </div>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          {error && <div className="form-error" role="alert">{error}</div>}
          <label className="field">
            <span>Email</span>
            <div className="input-shell">
              <Mail size={18} aria-hidden="true" className="field-icon" />
              <input
                type="email"
                autoComplete="email"
                placeholder="name@example.com"
                value={form.email}
                onChange={(event) =>
                  setForm((current) => ({ ...current, email: event.target.value }))
                }
                required
              />
            </div>
          </label>

          <label className="field">
            <span>Password</span>
            <div className="input-shell">
              <LockKeyhole size={18} aria-hidden="true" className="field-icon" />
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="••••••••••••"
                value={form.password}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    password: event.target.value
                  }))
                }
                required
              />
              <button
                className="input-icon"
                type="button"
                onClick={() => setShowPassword((current) => !current)}
                title={showPassword ? 'Hide password' : 'Show password'}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>

          <button className="button primary full-width submit-button" disabled={isSubmitting}>
            {isSubmitting ? <span className="spinner small" /> : 'Sign in'}
            {!isSubmitting && <ArrowRight size={17} />}
          </button>
        </form>

        <p className="auth-switch">
          New to NexCode? <Link to="/register">Create an account</Link>
        </p>
      </section>
    </main>
  );
}
