import {
  useCallback,
  useEffect,
  useMemo,
  useState
} from 'react';

import api from '../api/client';
import AuthContext from './auth-context';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const response = await api.get('/auth/me');
      setUser(response.data.user);
      return response.data.user;
    } catch {
      setUser(null);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // The initial profile is sourced from the server-backed cookie session.
    // oxlint-disable-next-line react/set-state-in-effect
    refreshUser();

    const handleUnauthorized = () => setUser(null);
    window.addEventListener('nexcode:unauthorized', handleUnauthorized);
    return () => {
      window.removeEventListener('nexcode:unauthorized', handleUnauthorized);
    };
  }, [refreshUser]);

  const login = useCallback(async (credentials) => {
    const response = await api.post('/auth/login', credentials);
    setUser(response.data.user);
    return response.data.user;
  }, []);

  const register = useCallback(async (details) => {
    const response = await api.post('/auth/register', details);
    setUser(response.data.user);
    return response.data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ isLoading, login, logout, refreshUser, register, user }),
    [isLoading, login, logout, refreshUser, register, user]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
