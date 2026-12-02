import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import useAuthStore from '../store/authStore';
import './AdminSecurity.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

function AdminSecurity() {
  const navigate = useNavigate();
  const { token, user } = useAuthStore();
  const [summary, setSummary] = useState(null);
  const [events, setEvents] = useState([]);
  const [topIps, setTopIps] = useState([]);
  const [level, setLevel] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  const loadData = useCallback(async () => {
    if (!token || user?.role !== 'admin') {
      navigate('/admin/login');
      return;
    }
    try {
      setError('');
      const headers = { Authorization: `Bearer ${token}` };
      const [summaryResponse, eventsResponse] = await Promise.all([
        fetch(`${API_URL}/admin/security/summary`, { headers }),
        fetch(`${API_URL}/admin/security/events?limit=100${level !== 'ALL' ? `&level=${level}` : ''}`, { headers }),
      ]);
      const [summaryData, eventsData] = await Promise.all([summaryResponse.json(), eventsResponse.json()]);
      if (!summaryResponse.ok || !eventsResponse.ok) throw new Error(summaryData.error || eventsData.error || 'Unable to load security data');
      setSummary(summaryData.summary);
      setTopIps(summaryData.topIps || []);
      setEvents(eventsData.events || []);
      setLastUpdated(new Date());
    } catch (err) {
      setError(err.message || 'Unable to load security data');
    } finally {
      setLoading(false);
    }
  }, [token, user, navigate, level]);

  useEffect(() => {
    loadData();
    const timer = window.setInterval(loadData, 15000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  return (
    <section className="security-page">
      <div className="security-header">
        <div>
          <p className="security-eyebrow">SECURECOMMERCE / DEFENCE CENTRE</p>
          <h1>Application Security Centre</h1>
          <p className="security-subtitle">Security-event visibility, detection signals and audit investigation.</p>
        </div>
        <div className="security-header-actions">
          <Link className="security-back" to="/admin/dashboard">← Admin dashboard</Link>
          <button className="security-refresh" onClick={loadData}>Refresh events</button>
        </div>
      </div>

      <div className="security-status-line">
        <span className="live-dot" /> Monitoring active · refreshes every 15 seconds
        {lastUpdated && <span>Last updated {lastUpdated.toLocaleTimeString()}</span>}
      </div>

      {error && <div className="security-error">{error}</div>}
      {loading && <p className="security-loading">Loading security telemetry…</p>}

      <div className="security-metrics">
        <article className="security-metric"><span>Events · 24h</span><strong>{summary?.total24h ?? '—'}</strong><small>Persisted security events</small></article>
        <article className="security-metric metric-critical"><span>Critical · 24h</span><strong>{summary?.critical24h ?? '—'}</strong><small>High-priority events</small></article>
        <article className="security-metric metric-warning"><span>Warnings · 24h</span><strong>{summary?.warnings24h ?? '—'}</strong><small>Review recommended</small></article>
        <article className="security-metric"><span>Failed logins · 24h</span><strong>{summary?.failedLogins24h ?? '—'}</strong><small>Authentication failures</small></article>
        <article className="security-metric metric-critical"><span>Brute-force blocks · 24h</span><strong>{summary?.blocked24h ?? '—'}</strong><small>Existing lockout control triggered</small></article>
      </div>

      <div className="security-content-grid">
        <section className="security-panel">
          <div className="security-panel-heading">
            <div><h2>Security event timeline</h2><p>Newest events first · maximum 100 displayed</p></div>
            <select value={level} onChange={(event) => setLevel(event.target.value)} aria-label="Filter events by severity">
              <option value="ALL">All severity</option><option value="CRITICAL">Critical</option><option value="WARN">Warning</option><option value="INFO">Info</option>
            </select>
          </div>
          <div className="security-table-wrap">
            <table className="security-table">
              <thead><tr><th>Time</th><th>Severity</th><th>Event</th><th>Source IP</th><th>Details</th></tr></thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event._id}>
                    <td>{new Date(event.timestamp).toLocaleString()}</td>
                    <td><span className={`severity-pill severity-${String(event.level).toLowerCase()}`}>{event.level}</span></td>
                    <td><code>{event.event}</code></td>
                    <td>{event.ip || '—'}</td>
                    <td>{event.message || event.path || '—'}{event.meta?.detectionRule && <small className="security-event-rule">Rule: {event.meta.detectionRule}</small>}</td>
                  </tr>
                ))}
                {!loading && events.length === 0 && <tr><td colSpan="5" className="security-empty">No events match this filter yet. Generate a login or access event to populate the timeline.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="security-panel security-ip-panel">
          <h2>Top source IPs</h2><p>Event volume over the last 24 hours</p>
          {topIps.length ? topIps.map((item) => (
            <div className="ip-row" key={item.ip}><div><strong>{item.ip}</strong><small>{item.critical} critical events</small></div><b>{item.events}</b></div>
          )) : <div className="security-empty">No source IP activity recorded yet.</div>}
          <div className="detection-note"><strong>Detection rule: AUTH_FAILURE_BURST</strong><p>Five or more failed authentication attempts from one IP within ten minutes create a critical suspicious-activity alert. The existing Redis brute-force lockout remains the enforcement control.</p></div>
        </aside>
      </div>
      <p className="security-footnote">This is an application-level, rule-based monitoring module. It records security events in MongoDB and the local audit log; it is not a replacement for a network SIEM.</p>
    </section>
  );
}

export default AdminSecurity;
