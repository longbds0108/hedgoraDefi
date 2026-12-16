'use client';

import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IAlert, ICheck, IClose, IInfo, IRefresh } from './icons';
import { InfoTip } from './info-tip';
import { HEALTH_TIER_TEXT } from './health-tier-copy';
import { fmtHf, riskTier, toNum, type RiskTier } from '@/lib/risk';
import type { PolicyStatus } from '@/lib/types';
import type { IntegrationStatus } from '@/lib/chain';

const GLYPH: Record<string, string> = { cirBTC: '₿', WETH: 'Ξ', USDC: '$', EURC: '€', TBD: '?', BUIDL: 'B' };
/** Token artwork from CoinGecko, self-hosted under /public/tokens. */
export const TOKEN_IMG: Record<string, string> = { cirBTC: '/tokens/btc.png', mcirBTC: '/tokens/btc.png', BTC: '/tokens/btc.png', WETH: '/tokens/eth.png', ETH: '/tokens/eth.png', USDC: '/tokens/usdc.png', EURC: '/tokens/eurc.png', WBTC: '/tokens/wbtc.png', USDT: '/tokens/usdt.png', LINK: '/tokens/link.png', AAVE: '/tokens/aave-token.png', wstETH: '/tokens/wsteth.png', cbBTC: '/tokens/cbbtc.webp', weETH: '/tokens/weeth.png', GHO: '/tokens/gho.png', frxUSD: '/tokens/frxusd.png', USDG: '/tokens/usdg.png', RLUSD: '/tokens/rlusd.png' };
export function TokenIcon({ symbol, color, size, logo }: { symbol: string; color?: string; size?: number; logo?: string }) {
  const src = TOKEN_IMG[symbol] ?? logo;
  // --size sets the icon size; a context such as the landing coin sets --icon to override it without !important.
  const st = size ? ({ '--size': `${size}px` } as CSSProperties) : undefined;
  if (src) return <img className="token-icon token-img" src={src} alt="" aria-hidden style={st} />;
  // Brand colour of a token without artwork (data, not a theme colour).
  const cs = { ...st, ...(color ? { '--token-bg': color } : {}) } as CSSProperties;
  return <span className="token-icon" style={cs} aria-hidden>{GLYPH[symbol] ?? symbol.replace(/^cir/, '').slice(0, 1)}</span>;
}

/**
 * A logo chosen by the caller from the token's chain + address (lib/token-logos). With no src, or when the image
 * fails to load, it draws a neutral circle with the symbol's first character. Decorative: the symbol and address
 * are always written next to it, so the logo never stands in for the token's identity.
 */
export function TokenLogo({ symbol, src, size = 22 }: { symbol: string; src: string | null; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const st = { '--size': `${size}px` } as CSSProperties;
  if (src && failed !== src) return <img className="token-icon token-img" src={src} alt="" aria-hidden style={st} onError={() => setFailed(src)} data-logo="image" />;
  const ch = symbol.replace(/[^A-Za-z0-9]/g, '').slice(0, 1).toUpperCase() || '?';
  return <span className="token-icon token-fallback" style={st} aria-hidden data-logo="fallback">{ch}</span>;
}

export function Pair({ c, d, sub }: { c: { symbol: string; color: string; logo?: string }; d: { symbol: string; color: string; logo?: string }; sub?: ReactNode }) {
  return (
    <span className="pair">
      <span className="pair-icons"><TokenIcon {...c} /><TokenIcon {...d} /></span>
      <span>
        <span className="fw-500">{c.symbol} / {d.symbol}</span>
        {sub && <span className="tiny muted block">{sub}</span>}
      </span>
    </span>
  );
}

/** Tiers from lib/risk riskTier: watch is up to 0.20 above the trigger, near liquidation is below 1.05. */
const TIER: Record<RiskTier, { cls: string; glyph: string; label: string }> = {
  safe: { cls: 'badge-hf-safe', glyph: '●', label: 'Safe' },
  watch: { cls: 'badge-hf-watch', glyph: '◐', label: 'Watch' },
  risk: { cls: 'badge-hf-trigger', glyph: '▲', label: 'Trigger reached' },
  critical: { cls: 'badge-hf-critical', glyph: '■', label: 'Near liquidation' },
  none: { cls: '', glyph: '○', label: 'No debt' },
};
export const healthLabel = (hf: bigint | null, trigger?: bigint) => TIER[riskTier(hf, trigger)].label;
/** Health factor with its tier in words and a glyph: never colour alone. */
export function HealthBadge({ hf, trigger, showHf = true }: { hf: bigint | null; trigger?: bigint; showHf?: boolean }) {
  const tier = riskTier(hf, trigger);
  const t = TIER[tier];
  return (
    <span className="health-badge">
      <span className={`badge badge-health ${t.cls}`}>
        <span className="glyph" aria-hidden>{t.glyph}</span>
        {t.label}{showHf && hf !== null ? <span className="mono"> · HF {fmtHf(hf)}</span> : null}
      </span>
      <InfoTip term={t.label}>{HEALTH_TIER_TEXT[tier](trigger !== undefined ? fmtHf(trigger) : undefined)}</InfoTip>
    </span>
  );
}

/**
 * Health factor on a scale with marks for liquidation (1.00), the trigger and the target, and a pointer for the current
 * value; `after` adds a hollow pointer for a preview (for example after a repayment). The label says it all in words.
 */
export function HealthBar({ hf, trigger, target, after, afterLabel = 'after' }: { hf: bigint | null; trigger?: bigint; target?: bigint; after?: bigint | null; afterLabel?: string }) {
  const n = (x: bigint | null | undefined) => (x === null || x === undefined ? null : toNum(x));
  const v = n(hf), t = n(trigger ?? null), g = n(target ?? null), a = n(after);
  const lo = 0.8;
  const hi = Math.min(4, Math.max(2, (g ?? 0) + 0.4, (v ?? 0) + 0.2, (a ?? 0) + 0.2));
  const pos = (x: number) => `${(Math.min(Math.max((x - lo) / (hi - lo), 0), 1) * 100).toFixed(2)}%`;
  const words = [
    v === null ? 'No debt' : `Health factor ${fmtHf(hf)}, ${healthLabel(hf, trigger).toLowerCase()}`,
    a !== null && after !== undefined ? `${afterLabel} ${fmtHf(after)}` : null,
    'liquidation at 1.00',
    t !== null ? `trigger ${fmtHf(trigger!)}` : null,
    g !== null ? `target ${fmtHf(target!)}` : null,
  ].filter(Boolean).join('; ');
  const vars = { '--p-liq': pos(1), '--p-trig': pos(t ?? 1), '--p-tgt': pos(g ?? t ?? 1) } as CSSProperties;
  return (
    <div className="health-bar" role="img" aria-label={words}>
      <div className="health-track" style={vars}>
        <span className="health-mark is-liq" />
        {t !== null && <span className="health-mark is-trig" />}
        {g !== null && <span className="health-mark is-tgt" />}
        {a !== null && <span className="health-pointer is-after" style={{ '--p': pos(a) } as CSSProperties} />}
        {v !== null && <span className="health-pointer" style={{ '--p': pos(v) } as CSSProperties} />}
      </div>
      <div className="health-legend" aria-hidden>
        <span><i className="is-liq" />Liquidation 1.00</span>
        {t !== null && <span><i className="is-trig" />Trigger {fmtHf(trigger!)}</span>}
        {g !== null && <span><i className="is-tgt" />Target {fmtHf(target!)}</span>}
        {v !== null && <span><i className="is-now" />Now {fmtHf(hf)}</span>}
        {a !== null && after !== undefined && <span><i className="is-after" />{afterLabel[0].toUpperCase() + afterLabel.slice(1)} {fmtHf(after)}</span>}
      </div>
    </div>
  );
}
export function HfValue({ hf, trigger }: { hf: bigint | null; trigger?: bigint }) {
  const tier = riskTier(hf, trigger);
  const cls = tier === 'safe' ? 't-hf-safe' : tier === 'watch' ? 't-hf-watch' : tier === 'risk' ? 't-hf-trigger' : tier === 'critical' ? 't-hf-critical' : 'muted';
  return <span className={`mono ${cls}`}>{fmtHf(hf)}</span>;
}

const PSTAT: Record<PolicyStatus, { cls: string; label: string; glyph: string }> = {
  active: { cls: 'badge-success', label: 'Active', glyph: '●' },
  paused: { cls: 'badge-warning', label: 'Paused', glyph: '‖' },
  expired: { cls: '', label: 'Expired', glyph: '○' },
  revoked: { cls: 'badge-danger', label: 'Revoked', glyph: '✕' },
};
export function PolicyBadge({ status }: { status: PolicyStatus | 'none' | 'unsupported' }) {
  if (status === 'none') return <span className="badge"><span className="glyph">○</span>Unprotected</span>;
  if (status === 'unsupported') return <span className="badge"><span className="glyph">⊘</span>Unsupported</span>;
  const s = PSTAT[status];
  return <span className={`badge ${s.cls}`}><span className="glyph" aria-hidden>{s.glyph}</span>{s.label}</span>;
}

const ISTAT: Record<IntegrationStatus, { cls: string; label: string }> = {
  live: { cls: 'badge-success', label: 'Live' },
  testnet: { cls: 'badge-info', label: 'Testnet' },
  planned: { cls: 'badge-accent', label: 'Planned' },
  unknown: { cls: '', label: 'Unverified' },
};
export function IntegrationBadge({ status }: { status: IntegrationStatus }) {
  return <span className={`badge ${ISTAT[status].cls}`}>{ISTAT[status].label}</span>;
}

export function Metric({ label, value, foot, icon, tag }: { label: string; value: ReactNode; foot?: ReactNode; icon?: ReactNode; tag?: ReactNode }) {
  return (
    <div className="metric-card">
      <div className="between"><span className="metric-label">{icon}{label}</span>{tag}</div>
      <div className="metric-value">{value}</div>
      {foot && <div className="metric-foot">{foot}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      <p>{body}</p>
      {action && <div className="row-wrap justify-center mt-2">{action}</div>}
    </div>
  );
}

export function Notice({ tone = 'info', title, children, role }: { tone?: 'info' | 'warning' | 'danger' | 'neutral'; title?: ReactNode; children?: ReactNode; role?: 'status' | 'alert' }) {
  const Icon = tone === 'info' || tone === 'neutral' ? IInfo : IAlert;
  return (
    <div className={`notice notice-${tone}`} role={role}>
      <Icon size={16} className="notice-icon" />
      <div className="stack-sm gap-1">{title && <strong>{title}</strong>}{children && <div>{children}</div>}</div>
    </div>
  );
}

export type NoticeItem = { key: string; tone: 'info' | 'warning' | 'danger' | 'neutral'; title?: ReactNode; body?: ReactNode; role?: 'status' | 'alert' };
/**
 * Page rule for notices: one stands out (the first danger, else the first warning, else the first one); the rest fold
 * into "n more things to check".
 */
export function NoticeStack({ items }: { items: NoticeItem[] }) {
  if (!items.length) return null;
  const lead = items.find((x) => x.tone === 'danger') ?? items.find((x) => x.tone === 'warning') ?? items[0];
  const rest = items.filter((x) => x !== lead);
  return (
    <div className="notice-stack">
      <Notice tone={lead.tone} title={lead.title} role={lead.role}>{lead.body}</Notice>
      {rest.length > 0 && (
        <details className="notice-more">
          <summary>{rest.length} more {rest.length === 1 ? 'thing' : 'things'} to check</summary>
          <div className="stack-sm">{rest.map((x) => <Notice key={x.key} tone={x.tone} title={x.title} role={x.role}>{x.body}</Notice>)}</div>
        </details>
      )}
    </div>
  );
}

/** Placeholder rows while data loads; screen readers hear the label. */
export function Skeleton({ lines = 3, label = 'Loading' }: { lines?: number; label?: string }) {
  return (
    <div className="skeleton stack-sm" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, i) => <div key={i} className="skeleton-loader" aria-hidden />)}
    </div>
  );
}

/** An inline placeholder for one value that is still being read. */
export function SkeletonText({ label = 'Reading' }: { label?: string }) {
  return <span className="skeleton-text" role="status" aria-busy="true"><span className="sr-only">{label}</span></span>;
}

/** A failed read or call: the real error text and a way to try again. */
export function ErrorState({ title, error, onRetry, retryLabel = 'Try again' }: { title: string; error: ReactNode; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div role="alert">
      <EmptyState icon={<IAlert />} title={title} body={error}
        action={onRetry ? <button type="button" className="btn btn-secondary" onClick={onRetry}><IRefresh size={14} />{retryLabel}</button> : undefined} />
    </div>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
  /** Shows a spinner and `loadingLabel` (for example "Confirming in wallet…") and disables the button. */
  loading?: boolean;
  loadingLabel?: ReactNode;
  /** Why the button is disabled, written under it (a `title` alone is invisible on touch screens). */
  disabledReason?: ReactNode;
};
export function Button({ variant = 'primary', size = 'md', block, loading, loadingLabel, disabledReason, disabled, className, children, type = 'button', ...rest }: ButtonProps) {
  const id = useId();
  const off = disabled || loading;
  const showReason = !!disabledReason && disabled && !loading;
  const cls = ['btn', `btn-${variant}`, size !== 'md' && `btn-${size}`, block && 'btn-block', className].filter(Boolean).join(' ');
  const button = (
    <button type={type} className={cls} disabled={off} aria-busy={loading || undefined} aria-describedby={showReason ? id : undefined} {...rest}>
      {loading ? <><span className="spinner" aria-hidden />{loadingLabel ?? children}</> : children}
    </button>
  );
  if (!showReason) return button;
  return <span className={`btn-wrap${block ? ' is-block' : ''}`}>{button}<span id={id} className="btn-reason">{disabledReason}</span></span>;
}

export function Card({ title, sub, actions, children, className }: { title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={`card${className ? ' ' + className : ''}`}>
      {(title || actions) && (
        <div className="card-header">
          <div>{title && <h2 className="card-title">{title}</h2>}{sub && <div className="card-sub">{sub}</div>}</div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** A labelled number; `tip` explains the label, `delta` shows a change next to the value. */
export function Stat({ label, value, delta, tip }: { label: ReactNode; value: ReactNode; delta?: ReactNode; tip?: { term: string; text: ReactNode } }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}{tip && <InfoTip term={tip.term}>{tip.text}</InfoTip>}</span>
      <span className="stat-value">{value}{delta !== undefined && <span className="stat-delta">{delta}</span>}</span>
    </div>
  );
}

export type StepState = 'done' | 'current' | 'upcoming';
/** Steps of a flow; the current one carries aria-current="step". */
export function Stepper({ steps, current, label = 'Progress' }: { steps: { label: ReactNode; sub?: ReactNode }[]; current: number; label?: string }) {
  return (
    <ol className="stepper" aria-label={label}>
      {steps.map((s, i) => {
        const state: StepState = i < current ? 'done' : i === current ? 'current' : 'upcoming';
        return (
          <li key={i} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="stepper-dot" aria-hidden>{state === 'done' ? <ICheck size={12} /> : i + 1}</span>
            <span className="stepper-text">
              <span className="stepper-label">{s.label}<span className="sr-only">{state === 'done' ? ' (done)' : state === 'upcoming' ? ' (not started)' : ''}</span></span>
              {s.sub && <span className="stepper-sub">{s.sub}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export type TxState = 'pending' | 'wallet' | 'confirming' | 'confirmed' | 'failed';
const TX_TEXT: Record<TxState, string> = { pending: 'Waiting', wallet: 'Confirm in wallet', confirming: 'Confirming on chain', confirmed: 'Confirmed', failed: 'Failed' };
export type TxStep = { label: ReactNode; state: TxState; note?: string; href?: string; hrefLabel?: string; error?: ReactNode };
/** One line per transaction step, read out politely as it changes. */
export function TxStatus({ title, steps, done, ok, onDismiss }: { title: ReactNode; steps: TxStep[]; done?: boolean; ok?: boolean; onDismiss?: () => void }) {
  return (
    <div className={`tx-panel${done ? (ok ? ' is-ok' : ' is-failed') : ''}`} role="status" aria-live="polite">
      <div className="between">
        <strong>{title}</strong>
        {onDismiss && <button type="button" className="icon-btn" onClick={onDismiss} aria-label="Dismiss"><IClose size={16} /></button>}
      </div>
      <ol className="tx-steps">
        {steps.map((s, i) => (
          <li key={i} data-state={s.state}>
            <span className="tx-dot" aria-hidden>{s.state === 'confirmed' ? <ICheck size={12} /> : s.state === 'failed' ? <IAlert size={12} /> : i + 1}</span>
            <span className="tx-label">
              <span className="tx-title">{s.label}</span>
              <span className="tx-meta">
                <span className="tx-state">{s.note ?? TX_TEXT[s.state]}</span>
                {s.href && <a className="link" href={s.href} target="_blank" rel="noreferrer">{s.hrefLabel ?? 'View tx ↗'}</a>}
              </span>
              {s.error && <span className="tx-error">{s.error}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Kv({ items }: { items: [ReactNode, ReactNode][] }) {
  return <dl className="kv">{items.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/* ---------- Focus-trapped overlays ---------- */
function useOverlay(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusables = () => Array.from(el?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])') ?? []);
    requestAnimationFrame(() => (focusables()[0] ?? el)?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab') {
        const f = focusables(); if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    const ov = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ov; prev?.focus?.(); };
  }, [open, onClose]);
  return ref;
}

function Portal({ children }: { children: ReactNode }) {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m ? createPortal(children, document.body) : null;
}

export function Drawer({ open, onClose, title, sub, children, footer, side = 'right' }: { open: boolean; onClose: () => void; title: ReactNode; sub?: ReactNode; children: ReactNode; footer?: ReactNode; side?: 'right' | 'left' }) {
  const ref = useOverlay(open, onClose);
  const id = useId();
  if (!open) return null;
  return (
    <Portal>
      <div className="overlay" onClick={onClose} />
      <div ref={ref} className={`drawer${side === 'left' ? ' drawer-left' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <div className="drawer-head">
          <div><h2 id={id} className="drawer-title">{title}</h2>{sub && <div className="card-sub">{sub}</div>}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><IClose /></button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </div>
    </Portal>
  );
}

export function Modal({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const ref = useOverlay(open, onClose);
  const id = useId();
  if (!open) return null;
  return (
    <Portal>
      <div className="overlay" onClick={onClose} />
      <div ref={ref} className="modal" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <div className="drawer-head"><h2 id={id} className="drawer-title">{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><IClose /></button></div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </div>
    </Portal>
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title, children, confirmLabel, danger }: { open: boolean; onClose: () => void; onConfirm: () => void; title: string; children: ReactNode; confirmLabel: string; danger?: boolean }) {
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
      <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
      <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</button>
    </>}>{children}</Modal>
  );
}

/** Tweens between values instead of resetting to zero (Blueprint §9-D). */
export function AnimatedNumber({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = performance.now(), a = from.current, b = value;
    if (a === b || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(b); from.current = b; return; }
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 240);
      const e = 1 - Math.pow(1 - k, 3);
      const v = a + (b - a) * e;
      setShown(v); from.current = v;
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{format(shown)}</>;
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)} />;
}
