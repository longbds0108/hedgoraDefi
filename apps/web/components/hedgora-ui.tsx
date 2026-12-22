'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { formatUnits, parseUnits } from 'viem';
import { useApp } from '@/lib/app-state';
import { STATUS_MAINNET, explorerAddress, explorerTx } from '@/lib/chain';
import { commaHint, isAmbiguousComma, normalizeDecimal } from '@/lib/decimal';
import { usePortfolio, type TxStepState } from '@/lib/portfolio';
import type { PositionLive } from '@/lib/hedgora';
import { Button, ErrorState, Notice, Skeleton, TokenIcon, TxStatus, type TxState } from './ui';
import { RangeInput } from './range-input';
import { IClose, IRefresh } from './icons';

/* ---------- numbers ---------- */
/** Token amount, truncated (never rounded up), grouped. */
export function fmtTok(x: bigint, decimals: number, dp = 2): string {
  const neg = x < 0n;
  const [i, f = ''] = formatUnits(neg ? -x : x, decimals).split('.');
  const frac = f.slice(0, dp).padEnd(dp, '0');
  return `${neg ? '−' : ''}${BigInt(i).toLocaleString('en-US')}${dp ? '.' + frac : ''}`;
}
/** Parses a user amount (commas: lib/decimal.ts); null when empty or malformed or more precise than the token allows. */
export function parseAmount(s: string, decimals: number): bigint | null {
  const t = normalizeDecimal(s);
  if (t === null || !/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return null;
  const [, f = ''] = t.split('.');
  if (f.length > decimals) return null;
  try { return parseUnits(t, decimals); } catch { return null; }
}
export { amountProblem } from '@/lib/decimal';
export const plain = (x: bigint, decimals: number) => {
  const s = formatUnits(x, decimals);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
};
export const toWadUnits = (x: bigint, decimals: number) => x * 10n ** BigInt(18 - decimals);
export const ago = (secs: number) => secs < 60 ? `${Math.max(0, Math.round(secs))} s` : secs < 3600 ? `${Math.round(secs / 60)} min` : secs < 86400 ? `${(secs / 3600).toFixed(1)} h` : `${Math.round(secs / 86400)} d`;
/** Time zone for dates on screen, chosen in Settings. Limits count the last 24 hours, not a calendar day. */
export type Tz = 'local' | 'utc';
export const TZ_KEY = 'hedgora:tz';
export const savedTz = (): Tz => { try { return localStorage.getItem(TZ_KEY) === 'utc' ? 'utc' : 'local'; } catch { return 'local'; } };
export const fmtDate = (t: number) => {
  const utc = savedTz() === 'utc';
  return `${new Date(t * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', ...(utc ? { timeZone: 'UTC' } : {}) })}${utc ? ' UTC' : ''}`;
};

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
const SHARES = [25, 50, 75] as const;
/**
 * Token amount. The text typed here is what the caller parses: shortcuts and Max write an exact decimal string of the
 * base-unit amount, never a rounded one. `balance` is the line above the shortcuts ("Wallet 12.00 USDC").
 */
export function AmountField({ label, value, onChange, symbol, max, maxLabel, decimals, hint, error, disabled, shortcuts, balance }: {
  label: string; value: string; onChange: (v: string) => void; symbol: string; decimals: number;
  max?: bigint; maxLabel?: string; hint?: ReactNode; error?: string | null; disabled?: boolean; shortcuts?: boolean; balance?: ReactNode;
}) {
  const id = useId();
  if (isAmbiguousComma(value)) error = commaHint(value);
  const off = disabled || max === undefined || max <= 0n;
  const pick = (x: bigint) => onChange(plain(x, decimals));
  return (
    <div className="field">
      <div className="field-label"><label htmlFor={id}>{label}</label>{balance && <span className="tiny muted">{balance}</span>}</div>
      <div className="amount" data-invalid={!!error}>
        <div className="amount-row">
          <input id={id} inputMode="decimal" placeholder="0.00" value={value} disabled={disabled} autoComplete="off"
            onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} />
          {value !== '' && !disabled && <button type="button" className="amount-clear" onClick={() => onChange('')} aria-label={`Clear ${label.toLowerCase()}`}><IClose size={15} /></button>}
          <span className="amount-token"><TokenIcon symbol={symbol} size={24} />{symbol}</span>
        </div>
        {max !== undefined && (
          <div className="pct-row">
            {shortcuts && SHARES.map((p) => <button key={p} type="button" disabled={off} aria-pressed={!off && value !== '' && value === plain((max * BigInt(p)) / 100n, decimals)} onClick={() => pick((max * BigInt(p)) / 100n)}>{p}%</button>)}
            <button type="button" disabled={off} aria-pressed={!off && value === plain(max, decimals)} onClick={() => pick(max)}>{maxLabel ?? 'Max'}</button>
          </div>
        )}
      </div>
      {error ? <span className="field-error" id={`${id}-e`}>{error}</span> : hint ? <span className="field-hint" id={`${id}-h`}>{hint}</span> : null}
    </div>
  );
}

/** A number typed or dragged: with `range`, a slider under the field moves the same string value. */
export function NumField({ label, value, onChange, suffix, hint, error, range, tip }: {
  label: string; value: string; onChange: (v: string) => void; suffix?: string; hint?: ReactNode; error?: string | null;
  range?: { min: number; max: number; step: number; dp?: number }; tip?: ReactNode;
}) {
  const id = useId();
  if (isAmbiguousComma(value)) error = commaHint(value);
  return (
    <div className="field">
      <div className="field-label"><label htmlFor={id}>{label}</label>{tip}</div>
      <div className="input-group" data-invalid={!!error}>
        <input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} autoComplete="off" aria-describedby={error || hint ? `${id}-d` : undefined} />
        {suffix && <span className="suffix">{suffix}</span>}
      </div>
      {range && <RangeInput label={`${label}, slider`} min={range.min} max={range.max} step={range.step} value={Number(normalizeDecimal(value)) || 0} onChange={(n) => onChange(n.toFixed(range.dp ?? 0))} />}
      {error ? <span className="field-error" id={`${id}-d`}>{error}</span> : hint ? <span className="field-hint" id={`${id}-d`}>{hint}</span> : null}
    </div>
  );
}

/* ---------- transaction progress ---------- */
const STEP: Record<TxStepState, TxState> = { waiting: 'pending', simulating: 'preparing', signing: 'wallet', mining: 'confirming', done: 'confirmed', failed: 'failed' };
/**
 * Progress of the last transaction. In a dialog pass `scoped`: it then shows only what was sent from that dialog, not
 * the result of an earlier action, and scrolls itself into view inside the dialog.
 */
export function TxPanel({ scoped }: { scoped?: boolean }) {
  const { run, clearRun, busy } = usePortfolio();
  const { net } = useApp();
  const before = useRef(run?.id);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scoped && run && run.id !== before.current) ref.current?.scrollIntoView({ block: 'nearest' }); }, [scoped, run?.id, run?.done]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!run || (scoped && run.id === before.current)) return null;
  return (
    <div ref={ref}><TxStatus title={run.title} done={run.done} ok={run.ok} onDismiss={busy ? undefined : clearRun}
      steps={run.steps.map((s) => {
        // The state already says "Rejected in the wallet"; the line under it adds only what that means.
        const rejected = s.state === 'failed' && /^Rejected/.test(s.error ?? '');
        return {
          label: s.label, error: rejected ? s.error!.replace(/^Rejected in the wallet\.\s*/, '') : s.error,
          state: s.state === 'signing' && /approv|allow/i.test(s.label) ? 'approval' : rejected ? 'rejected' : STEP[s.state],
          href: s.hash ? explorerTx(net, s.hash) : s.state === 'failed' && !rejected && s.to ? explorerAddress(net, s.to) : undefined,
          hrefLabel: s.hash ? 'View tx ↗' : 'Contract ↗',
        };
      })} /></div>
  );
}

/* ---------- loading / error wrapper for live pages ---------- */
export function LiveData({ children, what }: { children: ReactNode; what: string }) {
  const { data, status, error, reload } = usePortfolio();
  if (!data) {
    if (status === 'error') return <div className="card"><ErrorState title={`Could not read ${what}`} error={error} onRetry={() => reload()} /></div>;
    return <div className="card"><Skeleton label={`Reading ${what}`} /></div>;
  }
  return (
    <>
      {status === 'error' && <Notice tone="warning" role="alert" title="Could not refresh; these are the last figures read">{error}</Notice>}
      <ReadOnlyNotice />
      {children}
    </>
  );
}

/** On a read-only network every write button is off: say so on the page, not only in a tooltip. */
function ReadOnlyNotice() {
  const { net, setNetwork } = useApp();
  if (!net.readOnly) return null;
  return (
    <Notice tone="neutral" title={`${net.label} is read-only`}>
      {STATUS_MAINNET} <button type="button" className="link" onClick={() => setNetwork('testnet')}>Use Arc Testnet</button>
    </Notice>
  );
}

export function BlockStamp() {
  const { data, status, reload } = usePortfolio();
  if (!data) return null;
  return (
    <span className="row gap-2 tiny muted">
      <span title={`Read at ${new Date(data.at).toLocaleTimeString()}`}>Block {data.block.toLocaleString('en-US')}</span>
      <Button variant="secondary" size="sm" onClick={() => reload()} loading={status === 'loading'} loadingLabel="Reading…" aria-label="Refresh on-chain data"><IRefresh size={15} />Refresh</Button>
    </span>
  );
}

