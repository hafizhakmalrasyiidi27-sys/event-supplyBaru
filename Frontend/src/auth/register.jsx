import './auth.css';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from './authprovider.jsx';

function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    role: 'STUDENT',
  });

  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  function handleChange(event) {
    const { name, value } = event.target;

    setForm((previous) => ({
      ...previous,
      [name]: value,
    }));

    setError('');
    setFieldErrors([]);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setFieldErrors([]);

    const passwordLength = Array.from(form.password).length;
    const passwordBytes = new TextEncoder().encode(form.password).length;

    if (passwordLength < 15) {
      setError('Password minimal 15 karakter.');
      return;
    }

    if (passwordBytes > 256) {
      setError('Password maksimal 256 byte UTF-8.');
      return;
    }

    if (form.phone && !/^\+?\d{7,15}$/.test(form.phone)) {
      setError('Format nomor telepon tidak valid.');
      return;
    }

    setSubmitting(true);

    try {
      await register({
        name: form.name,
        email: form.email.trim().toLowerCase(),
        password: form.password,
        phone: form.phone || undefined,
        role: form.role,
      });

      navigate('/login', {
        replace: true,
        state: { message: 'Registrasi berhasil. Silakan login.' },
      });
    } catch (err) {
      if (err.status === 400) {
        setError('Periksa kembali data yang kamu masukkan.');
        setFieldErrors(err.errors || []);
      } else if (err.status === 409) {
        setError('Email sudah terdaftar. Silakan gunakan email lain.');
      } else if (err.status === 429) {
        setError(
          `Terlalu banyak percobaan registrasi. Coba lagi dalam ${
            err.retryAfter || 'beberapa'
          } detik.`
        );
      } else if (err.status === 503) {
        setError('Layanan sedang sibuk. Silakan coba lagi nanti.');
      } else if (err.code === 'NETWORK_ERROR') {
        setError('Tidak dapat terhubung ke server.');
      } else {
        setError(err.message || 'Registrasi gagal. Silakan coba lagi.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="es-auth-card">
      <h1>Register Event Supply</h1>

      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor="name">Nama lengkap</label>
          <input
            id="name"
            name="name"
            type="text"
            value={form.name}
            onChange={handleChange}
            autoComplete="name"
            required
          />
        </div>

        <div>
          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            value={form.email}
            onChange={handleChange}
            autoComplete="email"
            required
          />
        </div>

        <div>
          <label htmlFor="phone">Nomor telepon (opsional)</label>
          <input
            id="phone"
            name="phone"
            type="tel"
            value={form.phone}
            onChange={handleChange}
            placeholder="Contoh: +628123456789"
          />
        </div>

        <div>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            value={form.password}
            onChange={handleChange}
            autoComplete="new-password"
            required
          />
          <small>Minimal 15 karakter.</small>
        </div>

        <div>
          <label htmlFor="role">Daftar sebagai</label>
          <select
            id="role"
            name="role"
            value={form.role}
            onChange={handleChange}
          >
            <option value="STUDENT">Student</option>
            <option value="VENDOR">Vendor</option>
          </select>
        </div>

        {error && <p role="alert">{error}</p>}

        {fieldErrors.length > 0 && (
          <ul>
            {fieldErrors.map((item, index) => (
              <li key={`${item.field}-${index}`}>
                {item.field}: {item.message}
              </li>
            ))}
          </ul>
        )}

        <button type="submit" disabled={submitting}>
          {submitting ? 'Memproses...' : 'Register'}
        </button>
      </form>

      <p>
        Sudah punya akun? <Link to="/login">Login</Link>
      </p>
    </main>
  );
}

export default Register;
