import { Navigate, useLocation } from 'react-router-dom';

import useAuth from '../hooks/useAuth';

export default function ProtectedRoute({ children }) {
  const { isLoading, user } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="page-loader" role="status">
        <span className="spinner" />
        <span>Loading NexCode</span>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return children;
}
