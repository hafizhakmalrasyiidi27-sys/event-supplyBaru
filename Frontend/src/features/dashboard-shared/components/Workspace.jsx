import { useCallback, useEffect, useRef, useState } from 'react';
import { ManagementPageHeader, ManagementState } from './ManagementComponents.jsx';
import '../styles/workspace.css';

export function useResource(load) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const reload = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    let active = true;
    Promise.resolve().then(load).then(
      data => { if (active) setResult({ load, revision, data }); },
      error => { if (active) setResult({ load, revision, error }); },
    );
    return () => { active = false; };
  }, [load, revision]);
  return { ...(result?.load === load && result.revision === revision ? result : { loading: true }), reload };
}

export function useMutation() {
  const working = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  async function run(action, success, refresh) {
    if (working.current) return;
    working.current = true;
    setPending(true);
    setError(null);
    try {
      const data = await action();
      success?.(data);
    } catch (reason) {
      setError(reason);
      if ([409, 412, 428].includes(reason.status)) refresh?.();
    } finally {
      working.current = false;
      setPending(false);
    }
  }
  return { run, pending, error };
}

export function RequestError({ error }) {
  if (!error) return null;
  return <div className="es-workspace-error" role="alert">
    <strong>{error.message}</strong>
    {Array.isArray(error.errors) && <ul>{error.errors.map((item, index) =>
      <li key={index}>{item.field} · {item.message}</li>)}</ul>}
  </div>;
}

export function Resource({ result, children }) {
  if (result.loading) return <ManagementState status="loading" />;
  if (result.error) return <><RequestError error={result.error} /><button onClick={result.reload}>Coba lagi</button></>;
  return children(result.data);
}

export function Workspace({ title, icon, children }) {
  return <section className="es-workspace">
    <ManagementPageHeader title={title} icon={icon} />
    {children}
  </section>;
}

export function PageControls({ pagination, setPage }) {
  if (!pagination) return null;
  const { page, totalPages, totalItems } = pagination;
  return <nav className="es-workspace-actions" aria-label="Halaman">
    <button disabled={page <= 1} onClick={() => setPage(page - 1)}>Sebelumnya</button>
    <span>{page} / {Math.max(totalPages, 1)} · {totalItems} data</span>
    <button disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Berikutnya</button>
  </nav>;
}

export function Records({ headers, rows }) {
  if (!rows.length) return <ManagementState status="empty" title="Belum ada data" />;
  return <div className="es-workspace-scroll"><table>
    <thead><tr>{headers.map(header => <th scope="col" key={header}>{header}</th>)}</tr></thead>
    <tbody>{rows.map(([key, ...cells]) => <tr key={key}>{cells.map((cell, index) =>
      <td key={index}>{cell ?? '—'}</td>)}</tr>)}</tbody>
  </table></div>;
}
