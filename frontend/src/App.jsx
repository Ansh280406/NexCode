import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';

import ProtectedRoute from './components/ProtectedRoute';
import useAuth from './hooks/useAuth';
import Login from './pages/Login';
import MainDashboard from './pages/MainDashboard';
import Register from './pages/Register';
import TeamDashboard from './pages/TeamDashboard';
import Workspace from './pages/Workspace';

function RootRedirect() {
  const { isLoading, user } = useAuth();
  if (isLoading) return <div className="page-loader"><span className="spinner" /></div>;
  return <Navigate to={user ? '/dashboard' : '/login'} replace />;
}

function Protected({ children }) {
  return <ProtectedRoute>{children}</ProtectedRoute>;
}

const router = createBrowserRouter([
  { path: '/', element: <RootRedirect /> },
  { path: '/login', element: <Login /> },
  { path: '/register', element: <Register /> },
  { path: '/dashboard', element: <Protected><MainDashboard /></Protected> },
  { path: '/team/:id', element: <Protected><TeamDashboard /></Protected> },
  {
    path: '/workspace/:snapshotId',
    element: <Protected><Workspace /></Protected>
  },
  { path: '*', element: <Navigate to="/" replace /> }
]);

export default function App() {
  return <RouterProvider router={router} />;
}
