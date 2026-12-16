'use client';

import { useId, type ReactNode } from 'react';
import { formatUnits, parseUnits } from 'viem';
import { useApp } from '@/lib/app-state';
import { explorerAddress, explorerTx } from '@/lib/chain';
import { usePortfolio, type TxStepState } from '@/lib/portfolio';
import type { PositionLive } from '@/lib/hedgora';
import { ErrorState, Notice, Skeleton, TxStatus, type TxState } from './ui';
import { IRefresh } from './icons';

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
        {max !== undefined && <button type="button" className="btn btn-ghost btn-sm mr-1" disabled={disabled || max <= 0n}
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
const STEP: Record<TxStepState, { state: TxState; note?: string }> = {
  waiting: { state: 'pending' }, simulating: { state: 'pending', note: 'Checking on-chain' }, signing: { state: 'wallet' },
  mining: { state: 'confirming', note: 'Confirming on Arc' }, done: { state: 'confirmed' }, failed: { state: 'failed' },
};
export function TxPanel() {
  const { run, clearRun, busy } = usePortfolio();
  const { net } = useApp();
  if (!run) return null;
  return (
    <TxStatus title={run.title} done={run.done} ok={run.ok} onDismiss={busy ? undefined : clearRun}
      steps={run.steps.map((s) => ({
        label: s.label, ...STEP[s.state], error: s.error,
        href: s.hash ? explorerTx(net, s.hash) : s.state === 'failed' && s.to ? explorerAddress(net, s.to) : undefined,
        hrefLabel: s.hash ? 'View tx ↗' : 'Contract ↗',
      }))} />
  );
}

/* ---------- loading / error wrapper for live pages ---------- */
export function LiveData({ children, what }: { children: ReactNode; what: string }) {
  const { data, status, error, reload } = usePortfolio();
  if (!data) {
    if (status === 'error') return <div className="card"><ErrorState title={`Could not read ${what}`} error={<>{error} Nothing is shown in its place.</>} onRetry={() => reload()} /></div>;
    return <div className="card"><Skeleton label={`Reading ${what}`} /></div>;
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
    <span className="row gap-2 tiny muted">
      Block {data.block.toLocaleString('en-US')} · {new Date(data.at).toLocaleTimeString()}
      <button className="btn btn-ghost btn-sm" onClick={() => reload()} disabled={status === 'loading'} aria-label="Refresh on-chain data"><IRefresh size={14} />{status === 'loading' ? 'Reading…' : 'Refresh'}</button>
    </span>
  );
}

