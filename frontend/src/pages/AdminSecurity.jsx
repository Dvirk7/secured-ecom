import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import useAuthStore from '../store/authStore';
import './AdminSecurity.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

function redirectIfBlocked(response, data) {
  if (response.status !== 403 || data?.code !== 'IP_BLOCKED') return false;
  try { sessionStorage.setItem('securecommerce-ip-block', JSON.stringify(data.block || {})); } catch { /* storage may be disabled */ }
  window.location.assign('/access-restricted');
  return true;
}

function AdminSecurity() {
  const navigate = useNavigate();
  const { token, user } = useAuthStore();
  const [summary, setSummary] = useState(null);
  const [events, setEvents] = useState([]);
  const [topIps, setTopIps] = useState([]);
  const [blocklist, setBlocklist] = useState([]);
  const [health, setHealth] = useState(null);
  const [level, setLevel] = useState('ALL');
  const [eventSearch, setEventSearch] = useState('');
  const [blockStatus, setBlockStatus] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const [ip, setIp] = useState('');
  const [reason, setReason] = useState('');
  const [durationHours, setDurationHours] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [savingIp, setSavingIp] = useState(false);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const loadData = useCallback(async () => {
    if (!token || user?.role !== 'admin') {
      navigate('/admin/login');
      return;
    }
    try {
      setError('');
      const [summaryResponse, eventsResponse, blockResponse, healthResponse] = await Promise.all([
        fetch(`${API_URL}/admin/security/summary`, { headers: authHeaders }),
        fetch(`${API_URL}/admin/security/events?limit=100${level !== 'ALL' ? `&level=${level}` : ''}`, { headers: authHeaders }),
        fetch(`${API_URL}/admin/security/blocklist`, { headers: authHeaders }),
        fetch(`${API_URL}/admin/security/health`, { headers: authHeaders }),
      ]);
      const [summaryData, eventsData, blockData, healthData] = await Promise.all([
        summaryResponse.json(), eventsResponse.json(), blockResponse.json(), healthResponse.json(),
      ]);
      if ([summaryResponse, eventsResponse, blockResponse, healthResponse].some((response, index) => redirectIfBlocked(response, [summaryData, eventsData, blockData, healthData][index]))) return;
      if (!summaryResponse.ok || !eventsResponse.ok || !blockResponse.ok || !healthResponse.ok) {
        throw new Error(summaryData.error || eventsData.error || blockData.error || healthData.error || 'Unable to load security data');
      }
      setSummary(summaryData.summary);
      setTopIps(summaryData.topIps || []);
      setEvents(eventsData.events || []);
      setBlocklist(blockData.entries || []);
      setHealth(healthData);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err.message || 'Unable to load security data');
    } finally {
      setLoading(false);
    }
  }, [token, user, navigate, level]);

  useEffect(() => {
    loadData();
    const timer = window.setInterval(loadData, 60000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  const addBlockedIp = async (event) => {
    event.preventDefault();
    setSavingIp(true);
    setActionMessage('');
    try {
      const response = await fetch(`${API_URL}/admin/security/blocklist`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip, reason, durationHours: durationHours ? Number(durationHours) : undefined }),
      });
      const data = await response.json();
      if (redirectIfBlocked(response, data)) return;
      if (!response.ok) throw new Error(data.error || 'Unable to add IP');
      setIp(''); setReason(''); setDurationHours('');
      setActionMessage('IP added to the internal blocklist.');
      await loadData();
    } catch (err) {
      setActionMessage(err.message);
    } finally {
      setSavingIp(false);
    }
  };

  const removeBlockedIp = async (entry) => {
    if (!window.confirm(`Remove ${entry.ip} from the blocklist?`)) return;
    try {
      const response = await fetch(`${API_URL}/admin/security/blocklist/${entry._id}`, { method: 'DELETE', headers: authHeaders });
      const data = await response.json();
      if (redirectIfBlocked(response, data)) return;
      if (!response.ok) throw new Error(data.error || 'Unable to remove IP');
      setActionMessage(`${entry.ip} removed from the blocklist.`);
      await loadData();
    } catch (err) {
      setActionMessage(err.message);
    }
  };

  const exportCsv = async () => {
    try {
      const response = await fetch(`${API_URL}/admin/security/report.csv`, { headers: authHeaders });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'CSV export failed');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = 'securecommerce-security-report.csv';
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.URL.revokeObjectURL(url);
      setActionMessage('Security CSV report exported.');
    } catch (err) {
      setActionMessage(err.message);
    }
  };

  return (
    <section className="security-page">
      <div className="security-header">
        <div>
          <p className="security-eyebrow">SECURECOMMERCE / DEFENCE CENTRE</p>
          <h1>Application Security Centre</h1>
          <p className="security-subtitle">Security-event visibility, detection signals, audit investigation and operational controls.</p>
        </div>
        <div className="security-header-actions no-print">
          <Link className="security-back" to="/admin/dashboard">← Admin dashboard</Link>
          <button className="security-refresh" onClick={loadData}>Refresh</button>
          <button className="security-export" onClick={exportCsv}>Export CSV</button>
          <button className="security-export" onClick={() => window.print()}>Export PDF</button>
        </div>
      </div>

      <div className="security-status-line">
        <span className={`live-dot ${health?.status === 'degraded' ? 'degraded' : ''}`} />
        Monitoring {health?.status || 'checking'} · auto-refreshes every 60 seconds
        {lastUpdated && <span>Last updated {lastUpdated.toLocaleTimeString()}</span>}
      </div>
      {error && <div className="security-error">{error}</div>}
      {actionMessage && <div className="security-action-message" role="status">{actionMessage}<button onClick={() => setActionMessage('')}>×</button></div>}
      {loading && <p className="security-loading">Loading security telemetry…</p>}

      <div className="security-metrics">
        <article className="security-metric"><span>Events · 24h</span><strong>{summary?.total24h ?? '—'}</strong><small>Persisted security events</small></article>
        <article className="security-metric metric-critical"><span>Critical · 24h</span><strong>{summary?.critical24h ?? '—'}</strong><small>High-priority events</small></article>
        <article className="security-metric metric-warning"><span>Warnings · 24h</span><strong>{summary?.warnings24h ?? '—'}</strong><small>Review recommended</small></article>
        <article className="security-metric"><span>Failed logins · 24h</span><strong>{summary?.failedLogins24h ?? '—'}</strong><small>Authentication failures</small></article>
        <article className="security-metric metric-critical"><span>Brute-force blocks · 24h</span><strong>{summary?.blocked24h ?? '—'}</strong><small>Existing lockout control triggered</small></article>
        <article className="security-metric metric-warning"><span>Active IP blocks</span><strong>{blocklist.filter((entry) => entry.status === 'active').length}</strong><small>Currently enforced restrictions</small></article>
        <article className="security-metric"><span>Released / expired</span><strong>{blocklist.filter((entry) => entry.status !== 'active').length}</strong><small>Historical block records</small></article>
      </div>

      <section className="security-panel health-panel">
        <div className="security-panel-heading"><div><h2>System health & monitoring services</h2><p>Current process and dependency status</p></div><span className={`health-state ${health?.status || 'unknown'}`}>{health?.status || 'checking'}</span></div>
        <div className="health-grid">
          {Object.entries(health?.services || { api: 'checking', mongodb: 'checking', redis: 'checking', securityEventPersistence: 'checking', ipBlocklist: 'checking' }).map(([name, status]) => (
            <div className="health-item" key={name}><span>{name.replace(/([A-Z])/g, ' $1')}</span><strong className={status === 'connected' || status === 'running' || status === 'available' ? 'healthy' : 'unhealthy'}>{status}</strong></div>
          ))}
        </div>
        {health?.runtime && <p className="runtime-note">Uptime {Math.floor(health.runtime.uptimeSeconds / 60)} min · Node {health.runtime.node} · Memory {health.runtime.memoryMb} MB</p>}
      </section>

      <div className="security-content-grid">
        <section className="security-panel">
          <div className="security-panel-heading">
            <div><h2>Security event timeline</h2><p>Newest events first · maximum 100 displayed</p></div>
            <input value={eventSearch} onChange={(event) => setEventSearch(event.target.value)} placeholder="Search IP, event or details" aria-label="Search security events" />
            <select value={level} onChange={(event) => setLevel(event.target.value)} aria-label="Filter events by severity">
              <option value="ALL">All severity</option><option value="CRITICAL">Critical</option><option value="WARN">Warning</option><option value="INFO">Info</option>
            </select>
          </div>
          <div className="security-table-wrap">
            <table className="security-table">
              <thead><tr><th>Time</th><th>Severity</th><th>Event</th><th>Source IP</th><th>Details</th></tr></thead>
              <tbody>
                {events.filter((event) => !eventSearch || [event.ip, event.event, event.message, event.path, event.requestId].some((value) => String(value || '').toLowerCase().includes(eventSearch.toLowerCase()))).map((event) => (
                  <tr key={event._id}>
                    <td>{new Date(event.timestamp).toLocaleString()}</td>
                    <td><span className={`severity-pill severity-${String(event.level).toLowerCase()}`}>{event.level}</span></td>
                    <td><code>{event.event}</code></td>
                    <td>{event.ip || '—'}</td>
                    <td>{event.message || event.path || '—'}{event.meta?.detectionRule && <small className="security-event-rule">Rule: {event.meta.detectionRule}</small>}</td>
                  </tr>
                ))}
                {!loading && events.length === 0 && <tr><td colSpan="5" className="security-empty">No events match this filter yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="security-panel security-ip-panel">
          <h2>IP reputation signals</h2><p>Rule-based score from recent authentication, rate-limit and access-denied events. Signals require analyst review.</p>
          {topIps.length ? topIps.map((item) => (
            <div className="ip-row" key={item.ip}><div><strong>{item.ip}</strong><small>{item.critical} critical · {item.failedLogins} failed logins</small></div><b className={`risk-${item.reputation}`}>{item.riskScore}/100</b></div>
          )) : <div className="security-empty">No source IP activity recorded yet.</div>}
          <div className="detection-note"><strong>Detection signals</strong><p>Repeated login failures, successful login after failures, rapid source-IP changes, brute-force blocks and API rate-limit events are correlated for investigation.</p></div>
        </aside>
      </div>

      <section className="security-panel blocklist-panel">
        <div className="security-panel-heading"><div><h2>Internal IP blocklist</h2><p>Active, expired and revoked IPv4/IPv6 restrictions, including who created or revoked each entry.</p></div><select value={blockStatus} onChange={(event) => setBlockStatus(event.target.value)} aria-label="Filter IP block records"><option value="all">All records</option><option value="active">Active only</option><option value="expired">Expired only</option><option value="revoked">Revoked only</option></select></div>
        <form className="blocklist-form no-print" onSubmit={addBlockedIp}>
          <label>IP address<input value={ip} onChange={(event) => setIp(event.target.value)} placeholder="203.0.113.10" required /></label>
          <label>Reason<input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Repeated abusive requests" maxLength={240} required /></label>
          <label>Expiry (hours)<input type="number" min="1" max="8760" value={durationHours} onChange={(event) => setDurationHours(event.target.value)} placeholder="Never" /></label>
          <button type="submit" disabled={savingIp}>{savingIp ? 'Adding…' : 'Block IP'}</button>
        </form>
        <div className="security-table-wrap">
          <table className="security-table blocklist-table"><thead><tr><th>IP address</th><th>Reason</th><th>Added</th><th>Expires</th><th>Status</th><th>Created by</th><th>Revoked</th><th className="no-print">Action</th></tr></thead>
            <tbody>{blocklist.filter((entry) => blockStatus === 'all' || entry.status === blockStatus).map((entry) => <tr key={entry._id}><td><code>{entry.ip}</code></td><td>{entry.reason}</td><td>{new Date(entry.lastBlockedAt || entry.createdAt).toLocaleString()}</td><td>{entry.expiresAt ? new Date(entry.expiresAt).toLocaleString() : 'Never'}</td><td><span className={`severity-pill ${entry.status === 'active' ? 'severity-warn' : 'severity-info'}`}>{entry.status || (entry.active ? 'active' : 'revoked')}</span></td><td>{entry.createdBy || '—'}</td><td>{entry.revokedAt ? `${new Date(entry.revokedAt).toLocaleString()} · ${entry.revokedBy || 'admin'}` : '—'}</td><td className="no-print">{entry.status === 'active' && <button className="unblock-button" onClick={() => removeBlockedIp(entry)}>Revoke / Allow again</button>}</td></tr>)}
              {!blocklist.length && <tr><td colSpan="8" className="security-empty">No IP block history is available.</td></tr>}</tbody>
          </table>
        </div>
      </section>
      <p className="security-footnote">The current administrator session expires after 12 hours. This is an application-level, rule-based monitoring module. Risk scores are signals, not proof of malicious activity; blocklist decisions remain administrator-controlled. It is not a replacement for a network SIEM.</p>
    </section>
  );
}

export default AdminSecurity;
