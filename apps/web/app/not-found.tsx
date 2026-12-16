import Link from 'next/link';
export default function NotFound() {
  return (
    <main id="main" className="landing-container not-found">
      <div className="stack justify-items-center">
        <span className="eyebrow">404</span>
        <h1>This page does not exist.</h1>
        <p className="muted">The link may be outdated. Hedgora only links to pages that exist.</p>
        <div className="row-wrap justify-center"><Link className="btn btn-primary" href="/">Home</Link><Link className="btn btn-secondary" href="/home">Open app</Link></div>
      </div>
    </main>
  );
}
