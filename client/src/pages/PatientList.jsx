import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { formatDob } from '../dates';

export default function PatientList() {
  const { api, user } = useAuth();
  const nav = useNavigate();
  const [patients, setPatients] = useState(null);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState(null);

  // Search runs on the server so each lookup lands in the audit log.
  // Debounced so typing a name writes one audit row, not one per keystroke.
  // A slower earlier response must not overwrite a newer one, so stale replies are ignored.
  useEffect(() => {
    let stale = false;
    const t = setTimeout(() => {
      const params = new URLSearchParams();
      const query = q.trim();
      if (query) params.set('q', query);
      if (page > 1) params.set('page', String(page));
      const qs = params.toString();
      api(`/patients${qs ? `?${qs}` : ''}`)
        .then((d) => {
          if (stale) return;
          setPatients(d.patients);
          setTotal(d.total ?? d.patients.length);
          setPageSize(d.pageSize ?? d.patients.length);
          setError(null);
        })
        .catch((e) => { if (!stale) setError(e.message); });
    }, q && page === 1 ? 400 : 0);
    return () => { stale = true; clearTimeout(t); };
  }, [api, q, page]);

  if (!patients && !error) return <p className="muted" role="status">Loading patients…</p>;

  const filtered = patients || [];
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <div className="page-head">
        <h1>Patients</h1>
        <div className="page-head-actions">
          <input
            className="search"
            placeholder="Search by name"
            value={q}
            maxLength={60}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            aria-label="Search patients by name"
          />
          {user.permissions.createPatient && (
            <button className="btn btn-primary" onClick={() => nav('/patients/new')}>New patient</button>
          )}
        </div>
      </div>
      <p className="muted small">This list shows demographics only. Sensitive fields decrypt on the record page. Every search and every record open is written to the audit log.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <table className="table">
        <thead>
          <tr><th>Name</th><th>Date of birth</th><th>Phone</th><th className="td-open"><span className="sr-only">Open</span></th></tr>
        </thead>
        <tbody>
          {filtered.map((p) => (
            <tr key={p.id}>
              <td><Link to={`/patients/${p.id}`}>{p.lastName}, {p.firstName}</Link></td>
              <td className="mono">{formatDob(p.dob)}</td>
              <td className="mono">{p.phone}</td>
              <td className="td-open"><Link to={`/patients/${p.id}`}>Open record →</Link></td>
            </tr>
          ))}
          {filtered.length === 0 && (
            <tr><td colSpan="4" className="muted">No patients match that name.</td></tr>
          )}
        </tbody>
      </table>
      {pages > 1 && (
        <nav className="pager" aria-label="Patient list pages">
          <button className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button>
          <span className="muted small" aria-live="polite">
            Page {page} of {pages} · {total} patients
          </span>
          <button className="btn btn-ghost btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next →</button>
        </nav>
      )}
    </div>
  );
}
