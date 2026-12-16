'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IAlert, IClose, IInfo } from './icons';
import { fmtHf, riskTier, type RiskTier } from '@/lib/risk';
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
  return <span className="token-icon" style={{ background: color, ...st }} aria-hidden>{GLYPH[symbol] ?? symbol.replace(/^cir/, '').slice(0, 1)}</span>;
}

/**
 * A logo chosen by the caller from the token's chain + address (lib/token-logos). With no src, or when the image
 * fails to load, it draws a neutral circle with the symbol's first character. Decorative: the symbol and address
 * are always written next to it, so the logo never stands in for the token's identity.
 */
export function TokenLogo({ symbol, src, size = 22 }: { symbol: string; src: string | null; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const st = { width: size, height: size };
  if (src && failed !== src) return <img className="token-icon token-img" src={src} alt="" aria-hidden style={st} onError={() => setFailed(src)} data-logo="image" />;
  const ch = symbol.replace(/[^A-Za-z0-9]/g, '').slice(0, 1).toUpperCase() || '?';
  return <span className="token-icon token-fallback" style={{ ...st, fontSize: Math.round(size * 0.45) }} aria-hidden data-logo="fallback">{ch}</span>;
}

export function Pair({ c, d, sub }: { c: { symbol: string; color: string; logo?: string }; d: { symbol: string; color: string; logo?: string }; sub?: ReactNode }) {
  return (
    <span className="pair">
      <span className="pair-icons"><TokenIcon {...c} /><TokenIcon {...d} /></span>
      <span>
        <span style={{ fontWeight: 500 }}>{c.symbol} / {d.symbol}</span>
        {sub && <span className="tiny muted" style={{ display: 'block' }}>{sub}</span>}
      </span>
    </span>
  );
}

const TIER: Record<RiskTier, { cls: string; glyph: string; label: string }> = {
  safe: { cls: 'badge-hf-safe', glyph: '●', label: 'Safe' },
  watch: { cls: 'badge-hf-watch', glyph: '◐', label: 'Watch' },
  risk: { cls: 'badge-hf-trigger', glyph: '▲', label: 'At risk' },
  critical: { cls: 'badge-hf-critical', glyph: '■', label: 'Critical' },
  none: { cls: '', glyph: '○', label: 'No debt' },
};
/** Risk is always shown with glyph + text, never colour alone. */
export function RiskBadge({ hf, trigger, showHf }: { hf: bigint | null; trigger?: bigint; showHf?: boolean }) {
  const t = TIER[riskTier(hf, trigger)];
  return (
    <span className={`badge ${t.cls}`}>
      <span className="glyph" aria-hidden>{t.glyph}</span>
      {t.label}{showHf && hf !== null ? <span className="mono"> · {fmtHf(hf)}</span> : null}
    </span>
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
      {action && <div className="row-wrap" style={{ justifyContent: 'center', marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function Notice({ tone = 'info', title, children, role }: { tone?: 'info' | 'warning' | 'danger' | 'neutral'; title?: ReactNode; children?: ReactNode; role?: 'status' | 'alert' }) {
  const Icon = tone === 'info' || tone === 'neutral' ? IInfo : IAlert;
  const color = tone === 'warning' ? 'var(--warning)' : tone === 'danger' ? 'var(--danger)' : tone === 'info' ? 'var(--primary)' : 'var(--muted)';
  return (
    <div className={`notice notice-${tone}`} role={role}>
      <Icon size={16} className="notice-icon" style={{ color }} />
      <div className="stack-sm" style={{ gap: 2 }}>{title && <strong>{title}</strong>}{children && <div>{children}</div>}</div>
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
          <div><h2 id={id} style={{ fontSize: 18 }}>{title}</h2>{sub && <div className="card-sub">{sub}</div>}</div>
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
        <div className="drawer-head"><h2 id={id} style={{ fontSize: 18 }}>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><IClose /></button></div>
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
