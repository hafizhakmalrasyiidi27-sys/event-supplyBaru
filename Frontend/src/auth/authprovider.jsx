
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  login as loginAPI,
  register as registerAPI,
  getCurrentUser,
  logout as logoutAPI,
} from '../api/auth.js';
import { isUnauthorizedError } from './authErrors.js';

const AuthContext = createContext(null);
const TOKEN_KEY = 'event_supply_token';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');

  // Menandai request autentikasi terbaru.
  // Hasil request lama tidak boleh menimpa state terbaru.
  const authRevision = useRef(0);

  // Memulihkan sesi saat halaman di-refresh
  useEffect(() => {
    const revision = authRevision.current;
    let isMounted = true;

    async function restoreSession() {
      const token = sessionStorage.getItem(TOKEN_KEY);

      if (!token) {
        if (isMounted && revision === authRevision.current) {
          setLoading(false);
        }
        return;
      }

      try {
        const currentUser = await getCurrentUser();

        if (isMounted && revision === authRevision.current) {
          setUser(currentUser);
          setAuthError('');
        }
      } catch (error) {
        if (isMounted && revision === authRevision.current) {
          if (isUnauthorizedError(error)) {
            sessionStorage.removeItem(TOKEN_KEY);
            setUser(null);
            setAuthError('');
          } else {
            setAuthError(error.message);
          }
        }
      } finally {
        if (isMounted && revision === authRevision.current) {
          setLoading(false);
        }
      }
    }

    restoreSession();

    return () => {
      isMounted = false;
    };
  }, []);

  // Login
  async function login(credentials) {
    const revision = ++authRevision.current;
    setAuthError('');

    const result = await loginAPI(credentials);

    if (revision !== authRevision.current) {
      const error = new Error(
        'Permintaan login sudah digantikan oleh proses autentikasi lain.'
      );
      error.code = 'AUTH_REQUEST_SUPERSEDED';
      throw error;
    }

    sessionStorage.setItem(TOKEN_KEY, result.token);
    setUser(result.user);
    setLoading(false);

    return result.user;
  }

  // Register
  async function register(data) {
    setAuthError('');
    return registerAPI(data);
  }

  // Logout
  async function logout() {
    const revision = ++authRevision.current;
    const token = sessionStorage.getItem(TOKEN_KEY);

    if (!token) {
      setUser(null);
      setAuthError('');
      setLoading(false);
      return;
    }

    try {
      await logoutAPI();

      // Jangan menghapus sesi baru jika ada login setelah logout dimulai.
      if (revision === authRevision.current) {
        sessionStorage.removeItem(TOKEN_KEY);
        setUser(null);
        setAuthError('');
        setLoading(false);
      }
    } catch (error) {
      if (revision === authRevision.current) {
        if (isUnauthorizedError(error)) {
          sessionStorage.removeItem(TOKEN_KEY);
          setUser(null);
          setAuthError('');
          setLoading(false);
        }

        if (error.code === 'NETWORK_ERROR') {
          setAuthError(
            'Koneksi gagal. Logout di server belum dapat dikonfirmasi.'
          );
        }
      }

      throw error;
    }
  }

  const value = {
    user,
    loading,
    authError,
    isAuthenticated: Boolean(user),
    login,
    register,
    logout,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth harus digunakan di dalam AuthProvider');
  }

  return context;
}
