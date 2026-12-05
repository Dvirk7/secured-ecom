import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import './AccessRestricted.css';

function AccessRestricted() {
  const block = useMemo(() => {
    try { return JSON.parse(sessionStorage.getItem('securecommerce-ip-block') || '{}'); }
    catch { return {}; }
  }, []);
  const blockedAt = block.blockedAt ? new Date(block.blockedAt) : null;
  const expiresAt = block.expiresAt ? new Date(block.expiresAt) : null;

  return (
    <main className="restricted-page">
      <section className="restricted-card" aria-labelledby="restricted-title">
        <div className="restricted-brand"><span className="restricted-mark">S</span><span>SecureCommerce</span><span className="restricted-tag">SECURITY GATE</span></div>
        <div className="restricted-icon" aria-hidden="true">!</div>
        <p className="restricted-kicker">HTTP 403 · NETWORK ACCESS CONTROL</p>
        <h1 id="restricted-title">Access temporarily restricted</h1>
        <p className="restricted-lead">This connection has been denied by the website’s application security policy. No account or payment action can be completed from this connection while the restriction is active.</p>
        <div className="restricted-details">
          <div><span>Detected IP address</span><strong>{block.ip || 'Not available'}</strong></div>
          <div><span>Reason recorded</span><strong>{block.reason || 'Security policy restriction'}</strong></div>
          <div><span>Restriction started</span><strong>{blockedAt && !Number.isNaN(blockedAt.getTime()) ? blockedAt.toLocaleString() : 'Time not provided'}</strong></div>
          <div><span>Restriction expiry</span><strong>{expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt.toLocaleString() : block.expiresAt === null ? 'No automatic expiry' : 'Not specified'}</strong></div>
          <div><span>Reference ID</span><strong className="restricted-reference">{block.reference || 'Unavailable'}</strong></div>
        </div>
        <div className="restricted-guidance"><strong>Think this is a mistake?</strong><p>Contact the website administrator and share the detected IP address and reference ID. Administrators can review the blocklist and revoke an incorrect restriction. Do not share your password or verification codes.</p></div>
        <div className="restricted-actions"><button type="button" onClick={() => window.location.reload()}>Check access again</button><Link to="/login">Return to sign in</Link></div>
        <p className="restricted-foot">SecureCommerce Application Security Centre · This page does not expose internal detection rules or administrator information.</p>
      </section>
    </main>
  );
}
export default AccessRestricted;
