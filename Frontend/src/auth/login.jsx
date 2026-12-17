import './auth.css';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from './authprovider.jsx';
import { getRoleHomePath } from './roleRoutes.js';

function Login() {
  const { login, user, loading } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (loading) {
    return <p>Memeriksa sesi login...</p>;
  }

  if (user) {
    return <Navigate to={getRoleHomePath(user.role)} replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const loggedInUser = await login({
        email,
        password,
      });

      navigate(getRoleHomePath(loggedInUser.role), { replace: true });
    } catch (err) {
      if (err.code === 'INVALID_CREDENTIALS') {
        setError('Email atau password salah.');
      } else if (err.status === 429) {
        setError(
          `Terlalu banyak percobaan login. Coba lagi dalam ${
            err.retryAfter || 'beberapa'
          } detik.`
        );
      } else if (err.status === 503) {
        setError('Layanan sedang sibuk. Silakan coba lagi nanti.');
      } else if (err.code === 'NETWORK_ERROR') {
        setError('Tidak dapat terhubung ke server.');
      } else {
        setError(err.message || 'Login gagal. Silakan coba lagi.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="es-auth-card">
      <h1>Login Event Supply</h1>

      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            required
          />
        </div>

        <div>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
        </div>

        {error && <p role="alert">{error}</p>}

        <button type="submit" disabled={submitting}>
          {submitting ? 'Memproses...' : 'Login'}
        </button>
      </form>

      <p>
        Belum punya akun? <a href="/register">Register</a>
      </p>
    </main>
  );
}

export default Login;
