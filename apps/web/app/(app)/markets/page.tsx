'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/app-shell';
import { Drawer, Kv, TokenIcon } from '@/components/ui';
import { IArrowDown, IArrowUp, IClose, IExternal, IFilter, ISearch } from '@/components/icons';
import type { AaveV4Reserve, AaveV4Snapshot } from '@/lib/aave-v4';
import { NETWORKS, explorerAddress } from '@/lib/chain';
import { shortAddr } from '@/lib/app-state';
import {
  APY_WINDOWS, MORPHO_READ_API, compact, compactUsd, liquidationIncentive, marketSelector, morphoAppUrl, oracleHumanPrice, pct, sortBy,
  type MorphoMarket, type SortDir,
} from '@/lib/markets';
import type { MorphoSnapshot } from '@/lib/morpho-read';

type Source = 'morpho' | 'aave';
const ARC = NETWORKS.mainnet;
/** Morpho markets Hedgora's adapter reads on Arc Mainnet. */
const ADAPTER_MARKETS = new Set(ARC.markets.map((m) => m.marketId?.toLowerCase()).filter(Boolean));
const hasAdapter = (id: string) => ADAPTER_MARKETS.has(id.toLowerCase());

/* ---------- Data ---------- */
function useMorphoArc() {
  const [rows, setRows] = useState<MorphoMarket[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/morpho-arc', { signal: ctrl.signal })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'read failed'); return j as MorphoSnapshot; })
      .then((j) => setRows(j.markets))
      .catch((e) => { if (e.name !== 'AbortError') setErr(e.message || 'Could not read Morpho markets.'); });
    return () => ctrl.abort();
  }, []);
  return { rows, err };
}

function useAaveV4() {
  const [snap, setSnap] = useState<AaveV4Snapshot | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/aave-v4', { signal: ctrl.signal })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'read failed'); return j as AaveV4Snapshot; })
      .then(setSnap)
      .catch((e) => { if (e.name !== 'AbortError') setErr(e.message || 'Could not read Aave V4.'); });
    return () => ctrl.abort();
  }, []);
  return { snap, err };
}

/* ---------- Toolbar pieces ---------- */
function FilterMenu({ label, options, selected, onChange }: {
  label: string; options: { symbol: string; logo?: string; count: number }[]; selected: Set<string>; onChange: (s: Set<string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const toggle = (s: string) => { const n = new Set(selected); if (n.has(s)) n.delete(s); else n.add(s); onChange(n); };
  return (
    <div className="mk-filter" ref={ref}>
      <button className="mk-chip" aria-expanded={open} aria-haspopup="true" data-active={selected.size > 0} onClick={() => setOpen((o) => !o)}>
        <IFilter size={14} />{label}{selected.size > 0 && <span className="mk-chip-count">{selected.size}</span>}
      </button>
      {open && (
        <div className="menu mk-menu" role="group" aria-label={label}>
          {options.length === 0 && <p className="tiny muted" style={{ padding: 8 }}>Nothing to filter yet.</p>}
          {options.map((o) => (
            <label key={o.symbol} className="menu-item mk-menu-item">
              <input type="checkbox" checked={selected.has(o.symbol)} onChange={() => toggle(o.symbol)} />
              <TokenIcon symbol={o.symbol} logo={o.logo} color="#64748b" size={20} />
              <span>{o.symbol}</span><span className="mk-menu-count">{o.count}</span>
            </label>
          ))}
          {selected.size > 0 && <button className="menu-item mk-menu-clear" onClick={() => onChange(new Set())}>Clear {label.toLowerCase()}</button>}
        </div>
      )}
    </div>
  );
}

function SortTh<K extends string>({ k, sort, onSort, children, title }: { k: K; sort: { k: K; dir: SortDir }; onSort: (k: K) => void; children: ReactNode; title?: string }) {
  const on = sort.k === k;
  return (
    <th className="r" aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button className="mk-sort" data-on={on} onClick={() => onSort(k)} title={title}>
        {children}{on && sort.dir === 'asc' ? <IArrowUp size={12} /> : <IArrowDown size={12} />}
      </button>
    </th>
  );
}

function useSort<K extends string>(initial: K) {
  const [sort, setSort] = useState<{ k: K; dir: SortDir }>({ k: initial, dir: 'desc' });
  const onSort = useCallback((k: K) => setSort((s) => (s.k === k ? { k, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { k, dir: 'desc' })), []);
  return { sort, onSort };
}

const Token = ({ symbol, logo }: { symbol: string; logo?: string }) => (
  <span className="mk-token"><TokenIcon symbol={symbol} logo={logo} color="#64748b" size={22} /><span>{symbol}</span></span>
);
const Amount = ({ value, unit, usd }: { value: string; unit?: string; usd?: string }) => (
  <span className="mk-amt"><span>{value}{unit && <> {unit}</>}</span>{usd && <span className="mk-usd">{usd}</span>}</span>
);
function TableState({ cols, children }: { cols: number; children: ReactNode }) {
  return <tr className="mk-state"><td colSpan={cols}>{children}</td></tr>;
}
function SkeletonRows({ cols }: { cols: number }) {
  return <>{Array.from({ length: 5 }, (_, i) => (
    <tr key={i} aria-hidden>{Array.from({ length: cols }, (_, j) => <td key={j}><div className="skeleton-loader" style={{ width: j === 0 ? 90 : 64, marginLeft: j === 0 ? 0 : 'auto' }} /></td>)}</tr>
  ))}</>;
}

/* ---------- Morpho table ---------- */
type MorphoKey = 'lltv' | 'borrowed' | 'liquidity' | 'borrowApy' | 'supplyApy';
const MORPHO_SORT: Record<MorphoKey, (r: MorphoMarket) => number | null> = {
  lltv: (r) => r.lltv, borrowed: (r) => r.borrowedUsd, liquidity: (r) => r.liquidityUsd, borrowApy: (r) => r.borrowApy, supplyApy: (r) => r.supplyApy,
};

function MorphoTable({ rows, err, q, loanSel, colSel, showUnlisted, onOpen, onClear }: {
  rows: MorphoMarket[] | null; err: string | null; q: string; loanSel: Set<string>; colSel: Set<string>; showUnlisted: boolean;
  onOpen: (m: MorphoMarket) => void; onClear: () => void;
}) {
  const { sort, onSort } = useSort<MorphoKey>('borrowed');
  const list = useMemo(() => {
    if (!rows) return null;
    const needle = q.trim().toLowerCase();
    const f = rows.filter((r) => (showUnlisted || r.listed)
      && (loanSel.size === 0 || loanSel.has(r.loan.symbol)) && (colSel.size === 0 || colSel.has(r.collateral.symbol))
      && (!needle || `${r.loan.symbol} ${r.collateral.symbol} ${r.id}`.toLowerCase().includes(needle)));
    return sortBy(f, MORPHO_SORT[sort.k], sort.dir);
  }, [rows, q, loanSel, colSel, showUnlisted, sort]);
  const cols = 8;
  return (
    <table className="data-table mk-table">
      <thead><tr>
        <th>Loan</th><th>Collateral</th>
        <SortTh k="lltv" sort={sort} onSort={onSort} title="Liquidation loan-to-value">LLTV</SortTh>
        <th>Hedgora</th>
        <SortTh k="borrowed" sort={sort} onSort={onSort}>Outstanding loans</SortTh>
        <SortTh k="liquidity" sort={sort} onSort={onSort}>Total liquidity</SortTh>
        <SortTh k="borrowApy" sort={sort} onSort={onSort} title="Realized average over the last 6 hours">Borrow APY (6h)</SortTh>
        <SortTh k="supplyApy" sort={sort} onSort={onSort} title="Realized average over the last 6 hours, before rewards">Lend APY (6h)</SortTh>
      </tr></thead>
      <tbody>
        {err ? <TableState cols={cols}><span className="mk-error">Could not load Morpho markets: {err}</span></TableState>
          : !list ? <SkeletonRows cols={cols} />
          : list.length === 0 ? <TableState cols={cols}>No markets match these filters. <button className="link" onClick={onClear}>Clear filters</button></TableState>
          : list.map((r) => (
            <tr key={r.id} className="clickable" tabIndex={0} onClick={() => onOpen(r)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r)} aria-label={`${r.collateral.symbol} / ${r.loan.symbol} market details`}>
              <td><Token symbol={r.loan.symbol} logo={r.loan.logo} /></td>
              <td><Token symbol={r.collateral.symbol} logo={r.collateral.logo} /></td>
              <td className="r mono">{pct(r.lltv)}</td>
              <td>{hasAdapter(r.id) ? <span className="badge badge-info"><span className="mk-dot" aria-hidden />Adapter</span> : <span className="muted">—</span>}</td>
              <td className="r mono"><Amount value={compact(r.borrowed)} unit={r.loan.symbol} usd={compactUsd(r.borrowedUsd)} /></td>
              <td className="r mono"><Amount value={compact(r.liquidity)} unit={r.loan.symbol} usd={compactUsd(r.liquidityUsd)} /></td>
              <td className="r mono">{pct(r.borrowApy)}</td>
              <td className="r mono">{pct(r.supplyApy)}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}

/* ---------- Aave V4 table ---------- */
type AaveKey = 'cf' | 'bonus' | 'supply' | 'borrow' | 'util' | 'apr';
const AAVE_SORT: Record<AaveKey, (r: AaveV4Reserve) => number | null> = {
  cf: (r) => r.collateralFactor, bonus: (r) => r.liquidationBonus, supply: (r) => r.supplyUsd, borrow: (r) => r.borrowUsd, util: (r) => r.utilization, apr: (r) => r.borrowApr,
};

function AaveTable({ snap, err, q, assetSel, onClear }: { snap: AaveV4Snapshot | null; err: string | null; q: string; assetSel: Set<string>; onClear: () => void }) {
  const { sort, onSort } = useSort<AaveKey>('supply');
  const list = useMemo(() => {
    if (!snap) return null;
    const needle = q.trim().toLowerCase();
    const f = snap.reserves.filter((r) => (assetSel.size === 0 || assetSel.has(r.symbol)) && (!needle || r.symbol.toLowerCase().includes(needle)));
    return sortBy(f, AAVE_SORT[sort.k], sort.dir);
  }, [snap, q, assetSel, sort]);
  const cols = 7;
  return (
    <table className="data-table mk-table">
      <thead><tr>
        <th>Asset</th>
        <SortTh k="cf" sort={sort} onSort={onSort} title="Collateral factor. Borrow only means it cannot back a loan">Collateral factor</SortTh>
        <SortTh k="bonus" sort={sort} onSort={onSort}>Liq. bonus</SortTh>
        <SortTh k="supply" sort={sort} onSort={onSort}>Supplied</SortTh>
        <SortTh k="borrow" sort={sort} onSort={onSort}>Borrowed</SortTh>
        <SortTh k="util" sort={sort} onSort={onSort}>Utilization</SortTh>
        <SortTh k="apr" sort={sort} onSort={onSort}>Borrow APR</SortTh>
      </tr></thead>
      <tbody>
        {err ? <TableState cols={cols}><span className="mk-error">Could not read Aave V4 on Ethereum: {err}</span></TableState>
          : !list ? <SkeletonRows cols={cols} />
          : list.length === 0 ? <TableState cols={cols}>No reserves match these filters. <button className="link" onClick={onClear}>Clear filters</button></TableState>
          : list.map((r) => (
            <tr key={r.id}>
              <td><Token symbol={r.symbol} /></td>
              <td className="r">{r.collateralFactor == null ? '—' : r.collateralFactor === 0 ? <span className="muted">Borrow only</span> : <span className="mono">{r.collateralFactor.toFixed(2)}%</span>}</td>
              <td className="r mono">{r.liquidationBonus == null ? '—' : `${(r.liquidationBonus - 100).toFixed(2)}%`}</td>
              <td className="r mono">{compactUsd(r.supplyUsd)}</td>
              <td className="r mono">{compactUsd(r.borrowUsd)}</td>
              <td className="r mono">{r.utilization == null ? '—' : `${r.utilization.toFixed(2)}%`}</td>
              <td className="r mono">{pct(r.borrowApr)}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}

/* ---------- Market drawer ---------- */
type ApyPoint = { t: number; supply: number | null; borrow: number | null };
/** Per-market reads made when the drawer opens: 30-day APY history and the oracle price. Straight from the Read API. */
function useMarketExtras(m: MorphoMarket | null) {
  const [history, setHistory] = useState<ApyPoint[] | null>(null);
  const [oracle, setOracle] = useState<{ price: number; at: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const id = m?.id;
  useEffect(() => {
    setHistory(null); setOracle(null); setErr(null);
    if (!m || !id) return;
    const ctrl = new AbortController();
    const get = (path: string) => fetch(`${MORPHO_READ_API}${path}`, { signal: ctrl.signal }).then((r) => { if (!r.ok) throw new Error(`Morpho API ${r.status}`); return r.json(); });
    get(`/v0/blue/markets/${marketSelector(id)}/apy/history?lookback=thirty_days`)
      .then((j) => setHistory((j.data as any[]).map((p) => ({ t: Number(p.timestamp), supply: p.supply_apy ?? null, borrow: p.borrow_apy ?? null })).sort((a, b) => a.t - b.t)))
      .catch((e) => { if (e.name !== 'AbortError') setErr(e.message); });
    if (m.oracle) get(`/v0/oracles/${ARC.chainId}:${m.oracle}/state`)
      .then((j) => { if (j.data?.price) setOracle({ price: oracleHumanPrice(j.data.price, m.loan.decimals, m.collateral.decimals), at: Number(j.data.last_updated_at) }); })
      .catch(() => {});
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return { history, oracle, err };
}

function ApyChart({ points }: { points: ApyPoint[] }) {
  const W = 320, H = 110, P = 4;
  const vals = points.flatMap((p) => [p.supply, p.borrow]).filter((v): v is number => v != null);
  if (points.length < 2 || vals.length === 0) return <p className="tiny muted">Not enough history yet.</p>;
  const max = Math.max(...vals) * 1.1 || 0.01;
  const t0 = points[0].t, t1 = points[points.length - 1].t;
  const x = (t: number) => P + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * P);
  const y = (v: number) => H - P - (v / max) * (H - 2 * P);
  const line = (k: 'supply' | 'borrow') => points.filter((p) => p[k] != null).map((p) => `${x(p.t).toFixed(1)},${y(p[k]!).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const day = (t: number) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return (
    <figure className="mk-chart">
      <figcaption className="between">
        <span>APY, last 30 days</span>
        <span className="mk-legend"><i data-k="borrow" />Borrow {pct(last.borrow)}<i data-k="supply" />Lend {pct(last.supply)}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
        aria-label={`Daily borrow and lend APY from ${day(t0)} to ${day(t1)}. Peak ${pct(Math.max(...vals))}.`}>
        <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} className="mk-axis" />
        <polyline points={line('borrow')} className="mk-line" data-k="borrow" />
        <polyline points={line('supply')} className="mk-line" data-k="supply" />
      </svg>
      <div className="between tiny muted mono"><span>{day(t0)}</span><span>max {pct(max / 1.1)}</span><span>{day(t1)}</span></div>
    </figure>
  );
}

function MarketDrawer({ m, onClose }: { m: MorphoMarket | null; onClose: () => void }) {
  const adapter = m ? hasAdapter(m.id) : false;
  const { history, oracle, err } = useMarketExtras(m);
  const addr = (a: string | null | undefined) => (a ? <a className="link" href={explorerAddress(ARC, a)} target="_blank" rel="noreferrer">{shortAddr(a)} ↗</a> : '—');
  const windows = APY_WINDOWS.filter((w) => w !== '1y');
  return (
    <Drawer open={!!m} onClose={onClose}
      title={m ? <span className="mk-drawer-title"><span className="pair-icons"><TokenIcon symbol={m.collateral.symbol} logo={m.collateral.logo} color="#64748b" /><TokenIcon symbol={m.loan.symbol} logo={m.loan.logo} color="#64748b" /></span>{m.collateral.symbol} / {m.loan.symbol}</span> : ''}
      sub={m ? `Morpho · ${ARC.label} · LLTV ${pct(m.lltv)}` : undefined}
      footer={m && <>
        {adapter && <Link className="btn btn-primary" href="/positions">View position</Link>}
        <a className="btn btn-secondary" href={morphoAppUrl(m.id)} target="_blank" rel="noreferrer">Open on Morpho <IExternal size={14} /></a>
      </>}>
      {m ? <div className="mk-drawer-stack">
        <div className="mk-stats">
          <div><span>Outstanding loans</span><strong>{compact(m.borrowed)} {m.loan.symbol}</strong><em>{compactUsd(m.borrowedUsd)}</em></div>
          <div><span>Total liquidity</span><strong>{compact(m.liquidity)} {m.loan.symbol}</strong><em>{m.reallocatable ? `+${compact(m.reallocatable)} reallocatable` : compactUsd(m.liquidityUsd)}</em></div>
          <div><span>Borrow APY (6h)</span><strong>{pct(m.borrowApy)}</strong></div>
          <div><span>Lend APY (6h)</span><strong>{pct(m.supplyApy)}</strong></div>
        </div>
        <div className="mk-protect" data-on={adapter}>
          <strong>{adapter ? 'Read by the Hedgora adapter' : 'No Hedgora adapter'}</strong>
          <span>{adapter
            ? `Hedgora's Morpho adapter (v1, integration testing) reads positions in this market on ${ARC.label}. Positions shows your health factor here.`
            : 'Hedgora does not read or protect positions in this market.'}</span>
        </div>
        {err ? <p className="tiny mk-error">Could not load APY history: {err}</p> : history ? <ApyChart points={history} /> : <div className="skeleton-loader" style={{ height: 140 }} aria-hidden />}
        <div className="mk-avg" role="table" aria-label="Average APY by window">
          <div role="row"><span role="columnheader" />{windows.map((w) => <span role="columnheader" key={w}>{w}</span>)}</div>
          <div role="row"><span role="rowheader">Borrow</span>{windows.map((w) => <span role="cell" key={w}>{pct(m.borrowApys[w])}</span>)}</div>
          <div role="row"><span role="rowheader">Lend</span>{windows.map((w) => <span role="cell" key={w}>{pct(m.supplyApys[w])}</span>)}</div>
        </div>
        <Kv items={[
          ['Oracle price', oracle ? `${oracle.price.toLocaleString('en-US', { maximumFractionDigits: oracle.price < 10 ? 6 : 2 })} ${m.loan.symbol} per ${m.collateral.symbol}` : '—'],
          ['Liquidation LTV', pct(m.lltv)],
          ['Liquidation bonus', pct(liquidationIncentive(m.lltv) - 1)],
          ['Utilization', pct(m.utilization)],
          ['Supplied', `${compact(m.supplied)} ${m.loan.symbol}`],
          ['Reallocatable liquidity', m.reallocatable == null ? '—' : `${compact(m.reallocatable)} ${m.loan.symbol}`],
          ['Protocol fee', pct(m.fee)],
          ['Listed on Morpho', m.listed ? 'Yes' : 'No'],
          ['Loan token', addr(m.loan.address)],
          ['Collateral token', addr(m.collateral.address)],
          ['Oracle', addr(m.oracle)],
          ['Interest rate model', addr(m.irm)],
          ['Market id', <span key="id" title={m.id}>{shortAddr(m.id)}</span>],
        ]} />
        <p className="tiny muted">
          Morpho Read API{m.lastBlock && <>, indexed to block {Number(m.lastBlock).toLocaleString('en-US')}</>}. APYs are realized averages and exclude Merkl rewards.
          Liquidation bonus = min(15%, 1 / (0.3 × LLTV + 0.7) − 1). Reallocatable liquidity can move in through the Public Allocator but is not guaranteed.
          USD values use the API&apos;s token prices.
        </p>
      </div> : null}
    </Drawer>
  );
}

/* ---------- Page ---------- */
const usd0 = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
function options(syms: { symbol: string; logo?: string }[]) {
  const m = new Map<string, { symbol: string; logo?: string; count: number }>();
  for (const s of syms) { const e = m.get(s.symbol); if (e) e.count++; else m.set(s.symbol, { symbol: s.symbol, logo: s.logo, count: 1 }); }
  return [...m.values()].sort((a, b) => b.count - a.count || a.symbol.localeCompare(b.symbol));
}
function setUrl(s: Source, id: string | null) {
  const p = new URLSearchParams();
  if (s === 'aave') p.set('source', 'aave');
  if (id) p.set('market', id);
  const qs = p.toString();
  window.history.replaceState(null, '', qs ? `/markets?${qs}` : '/markets');
}

export default function MarketsPage() {
  const [source, setSource] = useState<Source>('morpho');
  const [q, setQ] = useState('');
  const [loanSel, setLoanSel] = useState<Set<string>>(new Set());
  const [colSel, setColSel] = useState<Set<string>>(new Set());
  const [assetSel, setAssetSel] = useState<Set<string>>(new Set());
  const [showUnlisted, setShowUnlisted] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const morpho = useMorphoArc();
  const aave = useAaveV4();

  // ?source=aave and ?market=<id> are read once, so links from other pages land on the right view.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('source') === 'aave') setSource('aave');
    const id = p.get('market');
    if (id) { setSource('morpho'); setOpenId(id.toLowerCase()); }
  }, []);
  const pickSource = (s: Source) => { setSource(s); setOpenId(null); setUrl(s, null); };
  const openMarket = (m: MorphoMarket) => { setOpenId(m.id.toLowerCase()); setUrl('morpho', m.id); };
  const closeMarket = useCallback(() => { setOpenId(null); setUrl('morpho', null); }, []);
  const open = useMemo(() => morpho.rows?.find((r) => r.id.toLowerCase() === openId) ?? null, [morpho.rows, openId]);

  const visibleMorpho = useMemo(() => morpho.rows?.filter((r) => showUnlisted || r.listed) ?? [], [morpho.rows, showUnlisted]);
  const loanOpts = useMemo(() => options(visibleMorpho.map((r) => r.loan)), [visibleMorpho]);
  const colOpts = useMemo(() => options(visibleMorpho.map((r) => r.collateral)), [visibleMorpho]);
  const assetOpts = useMemo(() => options((aave.snap?.reserves ?? []).map((r) => ({ symbol: r.symbol }))), [aave.snap]);
  const unlistedCount = (morpho.rows ?? []).filter((r) => !r.listed).length;

  const reserves = aave.snap?.reserves ?? [];
  const totals = source === 'morpho'
    ? { loans: visibleMorpho.reduce((s, r) => s + (r.borrowedUsd ?? 0), 0), liq: visibleMorpho.reduce((s, r) => s + (r.liquidityUsd ?? 0), 0), ready: !!morpho.rows }
    : { loans: reserves.reduce((s, r) => s + (r.borrowUsd ?? 0), 0), liq: reserves.reduce((s, r) => s + Math.max(0, (r.supplyUsd ?? 0) - (r.borrowUsd ?? 0)), 0), ready: !!aave.snap };
  const anyFilter = q !== '' || (source === 'morpho' ? loanSel.size + colSel.size > 0 || showUnlisted : assetSel.size > 0);
  const clear = () => { setQ(''); setLoanSel(new Set()); setColSel(new Set()); setAssetSel(new Set()); setShowUnlisted(false); };

  return (
    <div className="page-container">
      <PageHeader title="Markets" sub="Lending markets Hedgora reads: Morpho on Arc Mainnet from the Morpho API, and Aave V4 on Ethereum read on-chain."
        actions={<div className="mk-pills">
          <span className="mk-pill"><span>Outstanding loans</span><strong>{totals.ready ? usd0(totals.loans) : '—'}</strong></span>
          <span className="mk-pill"><span>Total liquidity</span><strong>{totals.ready ? usd0(totals.liq) : '—'}</strong></span>
        </div>} />

      <section className="mk-card" aria-label="Markets">
        <div className="mk-toolbar">
          <div className="mk-toolbar-left">
            <div className="segmented mk-source" role="tablist" aria-label="Source">
              <button role="tab" aria-selected={source === 'morpho'} onClick={() => pickSource('morpho')}>
                <img src="/eco/morpho.png" alt="" aria-hidden />Morpho · Arc{morpho.rows && <span className="mk-count">{visibleMorpho.length}</span>}
              </button>
              <button role="tab" aria-selected={source === 'aave'} onClick={() => pickSource('aave')}>
                <img src="/eco/aave.png" alt="" aria-hidden />Aave V4 · Ethereum{aave.snap && <span className="mk-count">{aave.snap.reserves.length}</span>}
              </button>
            </div>
            {source === 'morpho' ? <>
              <FilterMenu label="Loan" options={loanOpts} selected={loanSel} onChange={setLoanSel} />
              <FilterMenu label="Collateral" options={colOpts} selected={colSel} onChange={setColSel} />
              <button className="mk-chip" aria-pressed={showUnlisted} data-active={showUnlisted} onClick={() => setShowUnlisted((v) => !v)}
                title="Markets Morpho does not list in its app, mostly test and dust markets">
                {showUnlisted ? <IClose size={14} /> : <IFilter size={14} />}Unlisted{unlistedCount > 0 && <span className="mk-chip-count">{unlistedCount}</span>}
              </button>
            </> : <FilterMenu label="Asset" options={assetOpts} selected={assetSel} onChange={setAssetSel} />}
            {anyFilter && <button className="mk-reset" onClick={clear}>Reset</button>}
          </div>
          <label className="mk-search">
            <ISearch size={15} aria-hidden />
            <input aria-label={source === 'morpho' ? 'Filter markets' : 'Filter assets'} placeholder={source === 'morpho' ? 'Filter markets' : 'Filter assets'} value={q} onChange={(e) => setQ(e.target.value)} />
            {q && <button type="button" aria-label="Clear search" onClick={() => setQ('')}><IClose size={13} /></button>}
          </label>
        </div>
        <div className="mk-scroll">
          {source === 'morpho'
            ? <MorphoTable rows={morpho.rows} err={morpho.err} q={q} loanSel={loanSel} colSel={colSel} showUnlisted={showUnlisted} onOpen={openMarket} onClear={clear} />
            : <AaveTable snap={aave.snap} err={aave.err} q={q} assetSel={assetSel} onClear={clear} />}
        </div>
      </section>

      <p className="muted tiny mk-foot">
        {source === 'morpho' ? <>
          Powered by Morpho. Markets on {ARC.label} from the Morpho Read API, refreshed every minute. APYs are realized 6-hour averages, before Merkl rewards.
          Unlisted markets are hidden by default; idle markets with no collateral, oracle or rate model are never shown.
          The cirBTC / USDC market (86% LLTV) was checked on-chain, and Hedgora&apos;s Morpho adapter (v1, integration testing) reads it on the Positions page.
        </> : <>
          Aave V4 Main Spoke on Ethereum, read on-chain{aave.snap && <> at block {Number(aave.snap.block).toLocaleString('en-US')}</>}. Totals are hub-wide across every spoke: supplied = liquidity + owed.
          Borrow APR is the hub&apos;s drawn rate. Hedgora&apos;s AaveV4Adapter passes fork tests against this Spoke, but Aave V4 has no Spoke on Arc, so Hedgora cannot protect these positions yet.
        </>}
        {' '}RWA collateral such as BUIDL is not supported: eligibility, transfer restrictions, NAV and liquidity are unverified.
      </p>

      <MarketDrawer m={open} onClose={closeMarket} />
    </div>
  );
}
