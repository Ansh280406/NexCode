import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import ProtectedRoute from './components/ProtectedRoute';
import useAuth from './hooks/useAuth';
import Login from './pages/Login';
import MainDashboard from './pages/MainDashboard';
import Register from './pages/Register';
import TeamDashboard from './pages/TeamDashboard';
import Workspace from './pages/Workspace';

function RootRedirect() {
  const { isLoading } = useAuth();
  if (isLoading) return <div className="page-loader"><span className="spinner" /></div>;
  return <Navigate to="/login" replace />;
}

function Protected({ children }) {
  return <ProtectedRoute>{children}</ProtectedRoute>;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/dashboard" element={<Protected><MainDashboard /></Protected>} />
        <Route path="/team/:id" element={<Protected><TeamDashboard /></Protected>} />
        <Route
          path="/workspace/:snapshotId"
          element={<Protected><Workspace /></Protected>}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
