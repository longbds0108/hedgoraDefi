import Link from 'next/link';
import type { ReactNode } from 'react';
import { IArrowRight } from './icons';
import { SkeletonText } from './ui';

type Tone = 'primary' | 'success' | 'warning' | 'danger' | 'neutral';
const tile = (t: Tone = 'primary') => `icon-tile${t === 'primary' ? '' : ` is-${t}`}`;

/** One figure: icon and label, the value, one line of context. `value` undefined means it is still being read. */
export function MetricCard({ icon, label, tip, value, foot, tone }: { icon: ReactNode; label: string; tip?: ReactNode; value: ReactNode; foot?: ReactNode; tone?: Tone }) {
  return (
    <article className="card metric">
      <div className="metric-top"><span className={tile(tone)} aria-hidden>{icon}</span><h2 className="label">{label}</h2>{tip}</div>
      <div className="value">{value === undefined ? <SkeletonText label={`Reading ${label}`} /> : value}</div>
      {foot && <div className="metric-foot">{foot}</div>}
    </article>
  );
}

/** A whole card that leads somewhere: the next thing to do. */
export function ActionCard({ icon, title, text, href, tone }: { icon: ReactNode; title: string; text: string; href: string; tone?: Tone }) {
  return (
    <Link href={href} className="card is-interactive action-card">
      <span className={tile(tone)} aria-hidden>{icon}</span>
      <span><b>{title}</b><span className="tiny muted">{text}</span></span>
      <span className="go" aria-hidden><IArrowRight size={18} /></span>
    </Link>
  );
}

/** Icon, title, a short text. Not a link, so it has no hover state. */
export function InfoCard({ icon, title, children, tone }: { icon: ReactNode; title: string; children: ReactNode; tone?: Tone }) {
  return (
    <article className="card info-card">
      <span className={tile(tone)} aria-hidden>{icon}</span>
      <h3 className="card-title">{title}</h3>
      <p>{children}</p>
    </article>
  );
}

/** Chart frame: what is plotted, and an optional control on the right. */
export function ChartCard({ title, sub, aside, children, featured }: { title: ReactNode; sub?: ReactNode; aside?: ReactNode; children: ReactNode; featured?: boolean }) {
  return (
    <section className={`card${featured ? ' is-featured' : ''}`}>
      <div className="card-header"><div><h2 className="card-title">{title}</h2>{sub && <div className="card-sub">{sub}</div>}</div>{aside}</div>
      {children}
    </section>
  );
}
