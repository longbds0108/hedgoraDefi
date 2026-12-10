'use client';

import { useId, type ReactNode } from 'react';
import { formatUnits, parseUnits } from 'viem';
import { useApp } from '@/lib/app-state';
import { explorerAddress, explorerTx } from '@/lib/chain';
import { usePortfolio, type TxStepState } from '@/lib/portfolio';
import type { PositionLive } from '@/lib/hedgora';
import { EmptyState, Notice } from './ui';
import { IAlert, ICheck, IClose, IRefresh } from './icons';

/* ---------- numbers ---------- */
/** Token amount, truncated (never rounded up), grouped. */
export function fmtTok(x: bigint, decimals: number, dp = 2): string {
  const neg = x < 0n;
  const [i, f = ''] = formatUnits(neg ? -x : x, decimals).split('.');
  const frac = f.slice(0, dp).padEnd(dp, '0');
  return `${neg ? '−' : ''}${BigInt(i).toLocaleString('en-US')}${dp ? '.' + frac : ''}`;
}
/** Parses a user amount; null when empty or malformed or more precise than the token allows. */
export function parseAmount(s: string, decimals: number): bigint | null {
  const t = s.trim().replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return null;
  const [, f = ''] = t.split('.');
  if (f.length > decimals) return null;
  try { return parseUnits(t, decimals); } catch { return null; }
}
export const plain = (x: bigint, decimals: number) => {
  const s = formatUnits(x, decimals);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
};
export const toWadUnits = (x: bigint, decimals: number) => x * 10n ** BigInt(18 - decimals);
export const ago = (secs: number) => secs < 60 ? `${Math.max(0, Math.round(secs))} s` : secs < 3600 ? `${Math.round(secs / 60)} min` : secs < 86400 ? `${(secs / 3600).toFixed(1)} h` : `${Math.round(secs / 86400)} d`;
export const fmtDate = (t: number) => new Date(t * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Oracle price as WAD, quoted in the debt asset. */
export const priceWad = (p: PositionLive) => toWadUnits(p.price, p.feedDecimals);
/** Collateral price at which the position reaches health factor `hfLevel` (WAD). Null without debt. */
export function priceAtHf(p: PositionLive, hfLevel: bigint): bigint | null {
  if (!p.hf || p.hf === 0n) return null;
  return (priceWad(p) * hfLevel) / p.hf;
}
/** Health factor after changing debt by `dDebt` and collateral value by `dValue` (debt base units). */
export function hfAfter(p: PositionLive, dDebt: bigint, dValue = 0n): bigint | null {
  const debt = p.debt + dDebt;
  if (debt <= 0n) return null;
  const v = p.collateralValue + dValue;
  return v <= 0n ? 0n : (v * p.lt) / debt;
}
export const oracleAge = (p: PositionLive, blockTime: number) => blockTime - p.priceUpdatedAt;

/* ---------- inputs ---------- */
export function AmountField({ label, value, onChange, symbol, max, maxLabel, decimals, hint, error, disabled }: {
  label: string; value: string; onChange: (v: string) => void; symbol: string; decimals: number;
  max?: bigint; maxLabel?: string; hint?: ReactNode; error?: string | null; disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}</label>
      <div className="input-group" data-invalid={!!error}>
        <input id={id} inputMode="decimal" placeholder="0.00" value={value} disabled={disabled} autoComplete="off"
          onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : `${id}-h`} />
        {max !== undefined && <button type="button" className="btn btn-ghost btn-sm" style={{ marginRight: 4 }} disabled={disabled || max <= 0n}
          onClick={() => onChange(plain(max, decimals))}>{maxLabel ?? 'Max'}</button>}
        <span className="suffix">{symbol}</span>
      </div>
      {error ? <span className="field-error" id={`${id}-e`}>{error}</span> : hint ? <span className="field-hint" id={`${id}-h`}>{hint}</span> : null}
    </div>
  );
}

export function NumField({ label, value, onChange, suffix, hint, error }: { label: string; value: string; onChange: (v: string) => void; suffix?: string; hint?: ReactNode; error?: string | null }) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}</label>
      <div className="input-group" data-invalid={!!error}>
        <input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} autoComplete="off" />
        {suffix && <span className="suffix">{suffix}</span>}
      </div>
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}

/* ---------- transaction progress ---------- */
const STEP_TEXT: Record<TxStepState, string> = {
  waiting: 'Waiting', simulating: 'Checking on-chain', signing: 'Confirm in wallet', mining: 'Confirming on Arc', done: 'Confirmed', failed: 'Failed',
};
export function TxPanel() {
  const { run, clearRun, busy } = usePortfolio();
  const { net } = useApp();
  if (!run) return null;
  return (
    <div className={`tx-panel${run.done ? (run.ok ? ' is-ok' : ' is-failed') : ''}`} role="status" aria-live="polite">
      <div className="between">
        <strong>{run.title}</strong>
        {!busy && <button className="icon-btn" onClick={clearRun} aria-label="Dismiss"><IClose size={16} /></button>}
      </div>
      <ol className="tx-steps">
        {run.steps.map((s, i) => (
          <li key={i} data-state={s.state}>
            <span className="tx-dot" aria-hidden>{s.state === 'done' ? <ICheck size={12} /> : s.state === 'failed' ? <IAlert size={12} /> : i + 1}</span>
            <span className="tx-label">
              <span className="tx-title">{s.label}</span>
              <span className="tx-meta">
                <span className="tx-state">{STEP_TEXT[s.state]}</span>
                {s.hash && <a className="link" href={explorerTx(net, s.hash)} target="_blank" rel="noreferrer">View tx ↗</a>}
                {!s.hash && s.state === 'failed' && s.to && <a className="link" href={explorerAddress(net, s.to)} target="_blank" rel="noreferrer">Contract ↗</a>}
              </span>
              {s.error && <span className="tx-error">{s.error}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------- loading / error wrapper for live pages ---------- */
export function LiveData({ children, what }: { children: ReactNode; what: string }) {
  const { data, status, error, reload } = usePortfolio();
  if (!data) {
    if (status === 'error') return (
      <div className="card"><EmptyState icon={<IAlert />} title={`Could not read ${what}`} body={<>{error} Nothing is shown in its place.</>}
        action={<button className="btn btn-secondary" onClick={() => reload()}><IRefresh size={14} />Retry</button>} /></div>
    );
    return <div className="card stack-sm" aria-busy="true"><div className="skeleton-loader" /><div className="skeleton-loader" /><div className="skeleton-loader" /></div>;
  }
  return (
    <>
      {status === 'error' && <Notice tone="warning" role="alert" title="Latest read failed, showing the previous block as stale">{error}</Notice>}
      {children}
    </>
  );
}

export function BlockStamp() {
  const { data, status, reload } = usePortfolio();
  if (!data) return null;
  return (
    <span className="row tiny muted" style={{ gap: 8 }}>
      Block {data.block.toLocaleString('en-US')} · {new Date(data.at).toLocaleTimeString()}
      <button className="btn btn-ghost btn-sm" onClick={() => reload()} disabled={status === 'loading'} aria-label="Refresh on-chain data"><IRefresh size={14} />{status === 'loading' ? 'Reading…' : 'Refresh'}</button>
    </span>
  );
}

