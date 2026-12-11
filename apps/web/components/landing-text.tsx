import type { CSSProperties, ElementType } from 'react';

/** One piece of a two-tone headline: plain text, a second-tone clause, or a forced line break. */
export type HeadlinePart = string | { tone: string } | { br: true };

/**
 * Two-tone headline whose words rise from a mask when it scrolls into view (LandingMotion adds `is-in`).
 * Words are split on the server, so React never re-renders mutated text. Without JS, or with reduced motion,
 * the words simply show (see `.split` in globals.css).
 */
export function SplitHeading({ as: Tag = 'h2', parts, className, id, delay = 0 }: {
  as?: ElementType; parts: HeadlinePart[]; className?: string; id?: string; delay?: number;
}) {
  let i = 0;
  const words = (text: string) => text.split(/\s+/).filter(Boolean).map((w, k, all) => (
    <span key={k}>
      <span className="w-mask"><span className="w-in" style={{ '--wi': i++ } as CSSProperties}>{w}</span></span>
      {k < all.length - 1 ? ' ' : null}
    </span>
  ));
  return (
    <Tag id={id} className={`split ${className ?? ''}`} data-split="" style={delay ? ({ '--d': `${delay}ms` } as CSSProperties) : undefined}>
      {parts.map((p, n) => {
        if (typeof p === 'string') return <span key={n}>{words(p)}{n < parts.length - 1 ? ' ' : null}</span>;
        if ('br' in p) return <br key={n} />;
        return <span key={n} className="tone">{words(p.tone)}{n < parts.length - 1 ? ' ' : null}</span>;
      })}
    </Tag>
  );
}

/** Paragraph that inks in word by word as it travels up the viewport (LandingMotion sets `--a` per word). */
export function ScrubText({ text, className }: { text: string; className?: string }) {
  const ws = text.split(/\s+/).filter(Boolean);
  return (
    <p className={className} data-scrub="">
      {ws.map((w, k) => <span key={k}><span className="sw">{w}</span>{k < ws.length - 1 ? ' ' : null}</span>)}
    </p>
  );
}
