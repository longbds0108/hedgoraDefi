import Link from 'next/link';
export default function NotFound() {
  return (
    <main id="main" className="landing-container" style={{ minHeight: '70dvh', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
      <div className="stack" style={{ justifyItems: 'center' }}>
        <span className="eyebrow">404</span>
        <h1 style={{ fontSize: 40 }}>This page does not exist.</h1>
        <p className="muted">The link may be outdated. ArcShield only links to pages that exist.</p>
        <div className="row-wrap" style={{ justifyContent: 'center' }}><Link className="btn btn-primary" href="/">Home</Link><Link className="btn btn-secondary" href="/dashboard">Open app</Link></div>
      </div>
    </main>
  );
}
