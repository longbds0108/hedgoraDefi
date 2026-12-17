import Link from 'next/link';

export default function NotFound() {
  return (
    <main id="main" className="not-found">
      <h1>This page does not exist.</h1>
      <p className="secondary">The link may be outdated. Hedgora only links to pages that exist.</p>
      <div className="row-wrap justify-center"><Link className="btn btn-primary" href="/home">Open the app</Link><Link className="btn btn-secondary" href="/">Home page</Link></div>
    </main>
  );
}
