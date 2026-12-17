
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './authprovider.jsx';

function ProtectedRoute({ allowedRoles }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  // Menunggu proses pengecekan sesi
  if (loading) {
    return <p>Memeriksa sesi login...</p>;
  }

  // Jika belum login, arahkan ke halaman login
  if (!user) {
    return (
      <Navigate
        to="/login"
        state={{ from: location }}
        replace
      />
    );
  }

  // Jika role tidak sesuai, tampilkan akses ditolak
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <h1>403 - Akses Ditolak</h1>;
  }

  return <Outlet />;
}

export default ProtectedRoute;
