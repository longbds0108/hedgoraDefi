'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PageHeader } from '@/components/app-shell';
import { MarketsArt } from '@/components/art';
import { PageHero } from '@/components/page-intro';
import { Drawer, Kv, Notice, TokenIcon, TokenLogo } from '@/components/ui';
import { MetricCard } from '@/components/cards';
import { IArrowDown, IArrowUp, IClock, IClose, ICoins, IDebt, IExternal, IFilter, IMarkets, IRefresh, ISearch, IShield, IVault } from '@/components/icons';
import type { AaveV4Reserve, AaveV4Response } from '@/lib/aave-v4';
import { ARC_MAINNET_CHAIN_ID, aaveTotals, drawnApr, hubAssetKey, hubDebtToSupplied, reserveUsd } from '@/lib/aave-v4-rows';
import { NETWORKS, explorerAddress } from '@/lib/chain';
import { useApp } from '@/lib/app-state';
import { shortAddr } from '@/lib/app-state';
import {
  APY_WINDOWS, MORPHO_READ_API, compactRaw, compactUsd, fullRaw, liquidationIncentive, marketSelector, maxBlock, morphoAppUrl,
  oracleHumanPrice, pct, sortBy, sumUsd,
  type MorphoMarket, type SortDir,
} from '@/lib/markets';
import type { MorphoResponse } from '@/lib/morpho-read';
import { readTestMarkets, type TestMarketsSnapshot } from '@/lib/hedgora';
import { aprBps } from '@/lib/liquidation';
import { FEED_NOTE, INTEGRATIONS } from '@/lib/integration-status';
import { ago, fmtTok } from '@/components/hedgora-ui';
import { CHAIN_NAME, LOGO_SOURCE_LABEL, pickTokenLogo, tokenKey } from '@/lib/token-logos';

type Source = 'hedgora' | 'morpho' | 'aave';
const ARC = NETWORKS.mainnet;
const TESTNET = NETWORKS.testnet;
/** Morpho markets Hedgora's adapter reads on Arc Mainnet. */
const ADAPTER_MARKETS = new Set(ARC.markets.map((m) => m.marketId?.toLowerCase()).filter(Boolean));
const hasAdapter = (id: string) => ADAPTER_MARKETS.has(id.toLowerCase());
/** Hedgora's own key for an adapter market (Positions deep link: /positions?manage=<key>). */
const adapterKey = (id: string) => ARC.markets.find((m) => m.marketId?.toLowerCase() === id.toLowerCase())?.key ?? null;
const STALE_AFTER_MS = 5 * 60_000;
const arcscan = (a: string) => `https://explorer.arc.io/address/${a}`;

/* ---------- Data ---------- */
/**
 * One server snapshot with its freshness. Refresh asks the route for a new read; if that fails, the last snapshot
 * stays on screen marked stale with the error, and is never presented as current.
 */
function useSnapshot<T extends { fetchedAt: number; stale: boolean; error?: string; throttled?: boolean }>(url: string, what: string) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const req = useRef(0);
  const load = useCallback(async (refresh: boolean) => {
    const id = ++req.current;
    setLoading(true);
    try {
      const r = await fetch(refresh ? `${url}?refresh=1` : url, { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (id === req.current) { setData(j as T); setErr(null); }
    } catch (e: any) {
      if (id !== req.current) return;
      const msg = e?.message || `Could not read ${what}.`;
      setData((d) => (d ? { ...d, stale: true, error: msg } : d));
      setErr(msg);
    } finally {
      if (id === req.current) setLoading(false);
    }
  }, [url, what]);
  useEffect(() => { load(false); }, [load]);
  const refresh = useCallback(() => load(true), [load]);
  return { data, err: data ? null : err, loading, refresh };
}

/* ---------- Small pieces ---------- */
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
const blockNo = (b: string) => Number(b).toLocaleString('en-US');

function useNow(every: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [every]);
  return now;
}

/** Last read time and a refresh button, kept small in the toolbar. The block read is in the tooltip; a stale snapshot is flagged. */
function FreshnessBar({ snap, block, blockLabel, blockTime, loading, onRefresh }: {
  snap: { fetchedAt: number; stale: boolean; error?: string; throttled?: boolean } | null;
  block: string | null; blockLabel: string; blockTime?: number; loading: boolean; onRefresh: () => void;
}) {
  const now = useNow(30_000);
  const old = !!snap && now - snap.fetchedAt > STALE_AFTER_MS;
  const detail = snap ? [
    `Updated ${clock(snap.fetchedAt)}`,
    block ? `${blockLabel} ${blockNo(block)}${blockTime ? ` (${clock(blockTime * 1000)})` : ''}` : null,
    snap.throttled && !snap.stale ? 'Read less than 15 s ago, showing that read' : null,
  ].filter(Boolean).join(' · ') : undefined;
  return (
    <div className="mk-fresh" aria-live="polite">
      {snap ? <span title={detail}>Updated {clock(snap.fetchedAt).replace(/\s\S+$/, '')}</span> : <span>{loading ? 'Reading…' : 'No data yet'}</span>}
      {snap && (snap.stale || old) && (
        <span className="badge badge-warning" role="status" title={snap.error}>
          Stale{snap.stale && snap.error ? `: last read failed (${snap.error})` : ''}
        </span>
      )}
      <button className="icon-btn" onClick={onRefresh} disabled={loading} aria-label="Refresh market data" title={loading && snap ? 'Refreshing…' : 'Refresh'}>
        <IRefresh size={17} />
      </button>
    </div>
  );
}

type TokenLike = { chainId: number; address: string; symbol: string | null; logoUri?: string | null };
const tokenLabel = (t: TokenLike) => t.symbol ?? shortAddr(t.address);
const tokenTitle = (t: TokenLike) => `${tokenLabel(t)} · ${CHAIN_NAME[t.chainId] ?? `chain ${t.chainId}`} · ${t.address}`;
/** Logo + symbol; the chain and full address are in the tooltip, the short address is written out when asked. */
function TokenCell({ t, showAddr }: { t: TokenLike; showAddr?: boolean }) {
  const logo = pickTokenLogo(t);
  return (
    <span className="mk-token" title={tokenTitle(t)}>
      <TokenLogo symbol={tokenLabel(t)} src={logo.src} size={22} />
      <span className="mk-token-id"><span>{tokenLabel(t)}</span>{showAddr && <span className="mk-addr mono">{shortAddr(t.address)}</span>}</span>
    </span>
  );
}

/**
 * Pair, market id and Hedgora marker. Two markets can share a pair (cirBTC / USDC twice on Arc): the short id and
 * the Adapter badge tell them apart. Token addresses are written out when a symbol is used by more than one contract.
 */
function MarketCell({ r, showAddrs, showId }: { r: MorphoMarket; showAddrs: boolean; showId: boolean }) {
  const adapter = hasAdapter(r.id);
  const sub = showId || adapter || r.missing.length > 0 || showAddrs;
  return (
    <span className="mk-market" title={`${CHAIN_NAME[r.chainId]} · market ${r.id}`}>
      <span className="pair-icons">
        <span title={tokenTitle(r.collateral)}><TokenLogo symbol={r.collateral.symbol} src={pickTokenLogo(r.collateral).src} size={30} /></span>
        <span title={tokenTitle(r.loan)}><TokenLogo symbol={r.loan.symbol} src={pickTokenLogo(r.loan).src} size={30} /></span>
      </span>
      <span className="mk-token-id">
        <span className="mk-pair"><span title={tokenTitle(r.collateral)}>{r.collateral.symbol}</span> / <span title={tokenTitle(r.loan)}>{r.loan.symbol}</span></span>
        {sub && <span className="mk-market-id">
          {showId && <span className="mono mk-addr">{shortAddr(r.id)}</span>}
          {adapter && <span className="badge badge-info" title="Read by Hedgora's Morpho adapter">Adapter</span>}
          <Partial missing={r.missing} />
          {showAddrs && <span className="mk-addr mono">{shortAddr(r.collateral.address)} / {shortAddr(r.loan.address)}</span>}
        </span>}
      </span>
    </span>
  );
}

function FilterMenu({ label, options, selected, onChange }: {
  label: string; options: { key: string; label: string; token: TokenLike; count: number }[]; selected: Set<string>; onChange: (s: Set<string>) => void;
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
  const toggle = (k: string) => { const n = new Set(selected); if (n.has(k)) n.delete(k); else n.add(k); onChange(n); };
  return (
    <div className="mk-filter" ref={ref}>
      <button className="chip" aria-expanded={open} aria-haspopup="true" data-active={selected.size > 0} onClick={() => setOpen((o) => !o)}>
        <IFilter size={14} />{label}{selected.size > 0 && <span className="mk-chip-count">{selected.size}</span>}
      </button>
      {open && (
        <div className="menu mk-menu" role="group" aria-label={label}>
          {options.length === 0 && <p className="tiny muted">Nothing to filter yet.</p>}
          {options.map((o) => (
            <label key={o.key} className="menu-item" title={`${o.token.address} on ${CHAIN_NAME[o.token.chainId]}`}>
              <input type="checkbox" checked={selected.has(o.key)} onChange={() => toggle(o.key)} />
              <TokenLogo symbol={o.label} src={pickTokenLogo(o.token).src} size={20} />
              <span>{o.label}</span><span className="mk-menu-count">{o.count}</span>
            </label>
          ))}
          {selected.size > 0 && <button className="menu-item" onClick={() => onChange(new Set())}>Clear {label.toLowerCase()}</button>}
        </div>
      )}
    </div>
  );
}

/** Filter options keyed by chain:address. Symbols shared by different contracts get their short address. */
function tokenOptions(tokens: TokenLike[]) {
  const m = new Map<string, { key: string; label: string; token: TokenLike; count: number }>();
  for (const t of tokens) {
    const k = tokenKey(t.chainId, t.address);
    const e = m.get(k);
    if (e) e.count++; else m.set(k, { key: k, label: tokenLabel(t), token: t, count: 1 });
  }
  const bySymbol = new Map<string, number>();
  for (const o of m.values()) bySymbol.set(o.label, (bySymbol.get(o.label) ?? 0) + 1);
  for (const o of m.values()) if ((bySymbol.get(o.label) ?? 0) > 1) o.label = `${o.label} · ${shortAddr(o.token.address)}`;
  return [...m.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
/** Symbols that more than one contract uses in this list. */
function sharedSymbols(tokens: TokenLike[]) {
  const seen = new Map<string, Set<string>>();
  for (const t of tokens) { const s = tokenLabel(t); (seen.get(s) ?? seen.set(s, new Set()).get(s)!).add(t.address.toLowerCase()); }
  return new Set([...seen].filter(([, a]) => a.size > 1).map(([s]) => s));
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

/** Amount from raw base units, its unit, and the USD value ("—" when there is no price). */
const Amount = ({ raw, decimals, unit, usd }: { raw: string | null; decimals: number | null; unit: string; usd: number | null }) => {
  const v = compactRaw(raw, decimals);
  return (
    <span className="mk-amt">
      <span>{v}{v !== '—' && <> {unit}</>}</span>
      {v !== '—' && <span className="mk-usd" title={usd == null ? 'No USD price from the source' : undefined}>{compactUsd(usd)}</span>}
    </span>
  );
};
function TableState({ cols, children }: { cols: number; children: ReactNode }) {
  return <tr className="mk-state"><td colSpan={cols}>{children}</td></tr>;
}
function SkeletonRows({ cols }: { cols: number }) {
  return <>{Array.from({ length: 5 }, (_, i) => (
    <tr key={i} aria-hidden>{Array.from({ length: cols }, (_, j) => <td key={j}><div className={`skeleton-loader ${j === 0 ? 'sk-first' : 'sk-cell'}`} /></td>)}</tr>
  ))}</>;
}
const Retry = ({ onClick }: { onClick: () => void }) => <button className="btn btn-secondary btn-sm mt-3 retry" onClick={onClick}><IRefresh size={16} />Try again</button>;
const Partial = ({ missing }: { missing: string[] }) =>
  missing.length ? <span className="badge badge-warning" title={`Not returned by the source: ${missing.join(', ')}`}>Partial</span> : null;

/* ---------- Hedgora test markets (Arc Testnet), read on chain ---------- */
function useTestMarkets() {
  const [data, setData] = useState<(TestMarketsSnapshot & { at: number }) | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try { const s = await readTestMarkets(TESTNET); setData({ ...s, at: Date.now() }); setErr(null); }
    catch (e: any) { setErr(e?.shortMessage || e?.message || 'Could not read the test markets.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return { data, err: data ? null : err, staleErr: data ? err : null, loading, refresh: load };
}

const aprOf = (ratePerSecond: bigint) => Number(aprBps(ratePerSecond)) / 100;

function HedgoraTable({ snap, err, q, onRetry }: { snap: TestMarketsSnapshot | null; err: string | null; q: string; onRetry: () => void }) {
  const cols = 7;
  const needle = q.trim().toLowerCase();
  const list = (snap?.rows ?? []).filter((r) => !needle || [r.market.collateral.symbol, r.market.debt, r.market.key, r.market.market].some((x) => x.toLowerCase().includes(needle)));
  return (
    <table className="data-table mk-table">
      <thead><tr>
        <th title="Collateral / debt. The markets and their price feeds are Hedgora mocks on Arc Testnet">Market</th>
        <th className="r" title="Liquidation threshold: the position is liquidatable below health factor 1.00">LT</th>
        <th className="r" title="totalDebt(): all borrowers, interest accrued to the block">Total debt</th>
        <th className="r" title="Debt token held by the market: what can be borrowed now">Liquidity</th>
        <th className="r" title="Mock borrow rate, simple interest, as an annual rate">Borrow APR</th>
        <th className="r" title="Mock feed price of one collateral unit in the debt token, and the time since the feed was last updated at the block read">Price</th>
        <th><span className="sr-only">Action</span></th>
      </tr></thead>
      <tbody>
        {err ? <TableState cols={cols}><span className="mk-error">Could not read the Hedgora test markets on Arc Testnet: {err}</span><Retry onClick={onRetry} /></TableState>
          : !snap ? <SkeletonRows cols={cols} />
          : list.length === 0 ? <TableState cols={cols}>No market matches this search.</TableState>
          : list.map((r) => {
            const d = TESTNET.tokens[r.market.debt].decimals;
            const age = snap.blockTime - r.priceUpdatedAt;
            const stale = snap.maxOracleAge !== null && age > snap.maxOracleAge;
            const col = { chainId: TESTNET.chainId, address: r.market.collateral.address, symbol: r.market.collateral.symbol };
            const debt = { chainId: TESTNET.chainId, address: TESTNET.tokens[r.market.debt].address, symbol: r.market.debt };
            return (
              <tr key={r.market.key} data-market={r.market.key}>
                <td className="mk-head-cell">
                  <span className="mk-market" title={`${r.market.label} · market ${r.market.market}`}>
                    <span className="pair-icons">
                      <TokenIcon symbol={col.symbol} size={30} />
                      <TokenIcon symbol={debt.symbol} size={30} />
                    </span>
                    <span className="mk-pair">{r.market.collateral.symbol} / {r.market.debt}</span>
                    <a className="icon-btn is-sm" href={explorerAddress(TESTNET, r.market.market)} target="_blank" rel="noreferrer" aria-label={`Market ${shortAddr(r.market.market)} on the Arc Testnet explorer`}>
                      <IExternal size={15} />
                    </a>
                  </span>
                </td>
                <td data-label="LT" className="r num">{pct(Number(r.lt) / 1e18)}</td>
                <td data-label="Total debt" className="r num">{fmtTok(r.totalDebt, d, 2)} {r.market.debt}</td>
                <td data-label="Liquidity" className="r num">{fmtTok(r.liquidity, d, 2)} {r.market.debt}</td>
                <td data-label="Borrow APR" className="r num">{r.borrowRatePerSecond === null ? '—' : `${aprOf(r.borrowRatePerSecond).toFixed(2)}%`}</td>
                <td data-label="Price" className="r num">
                  <span className="mk-amt">
                    <span>{r.price > 0n ? `${fmtTok(r.price, r.feedDecimals, 2)} ${r.market.debt}` : '—'}</span>
                    {r.priceUpdatedAt ? <span className={`mk-usd${stale ? ' is-stale' : ''}`}
                      title={stale ? `Older than the ${ago(snap.maxOracleAge!)} oracle window: protections on this market skip until the feed owner posts a price` : 'Time since the feed was last updated'}>
                      {stale ? 'Out of date, ' : ''}{ago(age)} ago</span> : null}
                  </span>
                </td>
                <td className="r"><Link className="btn btn-secondary btn-sm" href={`/positions?manage=${r.market.key}`}>Open market</Link></td>
              </tr>
            );
          })}
      </tbody>
    </table>
  );
}

/* ---------- Morpho table ---------- */
type MorphoKey = 'lltv' | 'supplied' | 'borrowed' | 'liquidity' | 'reallocatable' | 'borrowApy' | 'supplyApy';
const MORPHO_SORT: Record<MorphoKey, (r: MorphoMarket) => number | null> = {
  lltv: (r) => r.lltv, supplied: (r) => r.suppliedUsd, borrowed: (r) => r.borrowedUsd, liquidity: (r) => r.liquidityUsd,
  reallocatable: (r) => r.reallocatableUsd, borrowApy: (r) => r.borrowApy, supplyApy: (r) => r.supplyApy,
};

function MorphoTable({ rows, err, q, loanSel, colSel, showUnlisted, onOpen, onClear, onRetry }: {
  rows: MorphoMarket[] | null; err: string | null; q: string; loanSel: Set<string>; colSel: Set<string>; showUnlisted: boolean;
  onOpen: (m: MorphoMarket) => void; onClear: () => void; onRetry: () => void;
}) {
  const { sort, onSort } = useSort<MorphoKey>('borrowed');
  const list = useMemo(() => {
    if (!rows) return null;
    const needle = q.trim().toLowerCase();
    const f = rows.filter((r) => (showUnlisted || r.listed)
      && (loanSel.size === 0 || loanSel.has(tokenKey(r.chainId, r.loan.address))) && (colSel.size === 0 || colSel.has(tokenKey(r.chainId, r.collateral.address)))
      && (!needle || `${r.loan.symbol} ${r.collateral.symbol} ${r.id} ${r.loan.address} ${r.collateral.address}`.toLowerCase().includes(needle)));
    return sortBy(f, MORPHO_SORT[sort.k], sort.dir);
  }, [rows, q, loanSel, colSel, showUnlisted, sort]);
  const shared = useMemo(() => sharedSymbols((rows ?? []).flatMap((r) => [r.loan, r.collateral])), [rows]);
  const repeated = useMemo(() => { const n = new Map<string, number>(); for (const r of (rows ?? []).filter((x) => showUnlisted || x.listed)) { const k = `${r.collateral.symbol}/${r.loan.symbol}`; n.set(k, (n.get(k) ?? 0) + 1); } return n; }, [rows, showUnlisted]);
  const cols = 8;
  return (
    <table className="data-table mk-table">
      <thead><tr>
        <th title="Collateral / loan, then the market id on chain 5042. Full id and token addresses in the drawer.">Market</th>
        <SortTh k="lltv" sort={sort} onSort={onSort} title="Liquidation loan-to-value">LLTV</SortTh>
        <SortTh k="supplied" sort={sort} onSort={onSort} title="total_supply_assets">Supplied</SortTh>
        <SortTh k="borrowed" sort={sort} onSort={onSort} title="total_borrow_assets">Borrowed</SortTh>
        <SortTh k="liquidity" sort={sort} onSort={onSort} title="market_liquidity: can be borrowed from this market now">Liquidity</SortTh>
        <SortTh k="reallocatable" sort={sort} onSort={onSort} title="reallocatable_liquidity: the Public Allocator could move it in from vaults. Not guaranteed">Reallocatable</SortTh>
        <SortTh k="borrowApy" sort={sort} onSort={onSort} title="Realized average APY over the last 6 hours">Borrow APY (6h)</SortTh>
        <SortTh k="supplyApy" sort={sort} onSort={onSort} title="Realized average APY over the last 6 hours, before rewards">Lend APY (6h)</SortTh>
      </tr></thead>
      <tbody>
        {err ? <TableState cols={cols}><span className="mk-error">Could not load Morpho markets: {err}</span><Retry onClick={onRetry} /></TableState>
          : !list ? <SkeletonRows cols={cols} />
          : list.length === 0 ? <TableState cols={cols}>No markets match these filters. <button className="link" onClick={onClear}>Clear filters</button></TableState>
          : list.map((r) => (
            <tr key={r.id} className="clickable" tabIndex={0} data-market={r.id} onClick={() => onOpen(r)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r)}
              aria-label={`${r.collateral.symbol} / ${r.loan.symbol} market ${shortAddr(r.id)} details`}>
              <td className="mk-head-cell"><MarketCell r={r} showAddrs={shared.has(r.loan.symbol) || shared.has(r.collateral.symbol)} showId={(repeated.get(`${r.collateral.symbol}/${r.loan.symbol}`) ?? 0) > 1} /></td>
              <td data-label="LLTV" className="r num">{pct(r.lltv)}</td>
              <td data-label="Supplied" className="r num"><Amount raw={r.raw.supplyAssets} decimals={r.loan.decimals} unit={r.loan.symbol} usd={r.suppliedUsd} /></td>
              <td data-label="Borrowed" className="r num"><Amount raw={r.raw.borrowAssets} decimals={r.loan.decimals} unit={r.loan.symbol} usd={r.borrowedUsd} /></td>
              <td data-label="Liquidity" className="r num"><Amount raw={r.raw.marketLiquidity} decimals={r.loan.decimals} unit={r.loan.symbol} usd={r.liquidityUsd} /></td>
              <td data-label="Reallocatable" className="r num"><Amount raw={r.raw.reallocatableLiquidity} decimals={r.loan.decimals} unit={r.loan.symbol} usd={r.reallocatableUsd} /></td>
              <td data-label="Borrow APY (6h)" className="r num">{pct(r.borrowApy)}</td>
              <td data-label="Lend APY (6h)" className="r num">{pct(r.supplyApy)}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}

/* ---------- Aave V4 table ---------- */
type AaveKey = 'cf' | 'bonus' | 'supply' | 'borrow' | 'hubLiq' | 'util' | 'apr';
const aaveToken = (r: AaveV4Reserve): TokenLike => ({ chainId: ARC_MAINNET_CHAIN_ID, address: r.underlying, symbol: r.symbol, logoUri: null });

function AaveTable({ snap, err, q, assetSel, onOpen, onClear, onRetry }: {
  snap: AaveV4Response | null; err: string | null; q: string; assetSel: Set<string>; onOpen: (r: AaveV4Reserve) => void; onClear: () => void; onRetry: () => void;
}) {
  const { sort, onSort } = useSort<AaveKey>('supply');
  const list = useMemo(() => {
    if (!snap) return null;
    const pd = snap.priceDecimals;
    const key: Record<AaveKey, (r: AaveV4Reserve) => number | null> = {
      cf: (r) => r.collateralFactorBps, bonus: (r) => r.maxLiquidationBonusBps,
      supply: (r) => reserveUsd(r.spoke.supplied, r, pd), borrow: (r) => reserveUsd(r.spoke.debt, r, pd),
      hubLiq: (r) => reserveUsd(r.hubAsset.liquidity, r, pd), util: (r) => hubDebtToSupplied(r.hubAsset), apr: (r) => drawnApr(r.hubAsset.drawnRateRay),
    };
    const needle = q.trim().toLowerCase();
    const f = snap.reserves.filter((r) => (assetSel.size === 0 || assetSel.has(tokenKey(ARC_MAINNET_CHAIN_ID, r.underlying)))
      && (!needle || `${r.symbol ?? ''} ${r.underlying}`.toLowerCase().includes(needle)));
    return sortBy(f, key[sort.k], sort.dir);
  }, [snap, q, assetSel, sort]);
  const cols = 8;
  const pd = snap?.priceDecimals ?? 8;
  const shared = useMemo(() => sharedSymbols((snap?.reserves ?? []).map(aaveToken)), [snap]);
  return (
    <table className="data-table mk-table">
      <thead><tr>
        <th>Asset</th>
        <SortTh k="cf" sort={sort} onSort={onSort} title="Collateral factor on the Main Spoke. Borrow only means it cannot back a loan">Collateral factor</SortTh>
        <SortTh k="bonus" sort={sort} onSort={onSort} title="Maximum liquidation bonus on the Main Spoke">Liq. bonus</SortTh>
        <SortTh k="supply" sort={sort} onSort={onSort} title="Spoke.getReserveSuppliedAssets: supplied through the Main Spoke only">Supplied · Spoke</SortTh>
        <SortTh k="borrow" sort={sort} onSort={onSort} title="Spoke.getReserveTotalDebt: owed by Main Spoke borrowers only">Borrowed · Spoke</SortTh>
        <SortTh k="hubLiq" sort={sort} onSort={onSort} title="Hub.getAssetLiquidity: available in the Hub, shared by every Spoke">Available · Hub</SortTh>
        <SortTh k="util" sort={sort} onSort={onSort} title="Hub debt / supplied = Hub.getAssetTotalOwed ÷ Hub.getAddedAssets, all Spokes, drawn and premium debt included. Not Aave's usage ratio, which is drawn ÷ (liquidity + drawn + swept)">Hub debt / supplied</SortTh>
        <SortTh k="apr" sort={sort} onSort={onSort} title="Hub drawn rate: annual rate (APR) at this block, before each borrower's risk premium">Borrow APR · Hub</SortTh>
      </tr></thead>
      <tbody>
        {err ? <TableState cols={cols}><span className="mk-error">Could not read Aave V4 on Arc Mainnet: {err}</span><Retry onClick={onRetry} /></TableState>
          : !list ? <SkeletonRows cols={cols} />
          : list.length === 0 ? <TableState cols={cols}>No reserves match these filters. <button className="link" onClick={onClear}>Clear filters</button></TableState>
          : list.map((r) => {
            const sym = r.symbol ?? shortAddr(r.underlying);
            return (
              <tr key={r.reserveId} className="clickable" tabIndex={0} data-reserve={r.reserveId} onClick={() => onOpen(r)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r)}
                aria-label={`${sym} reserve ${r.reserveId} details`}>
                <td className="mk-head-cell"><TokenCell t={aaveToken(r)} showAddr={shared.has(sym)} /></td>
                <td data-label="Collateral factor" className="r num">{r.collateralFactorBps == null ? '—' : r.collateralFactorBps === 0 ? <span className="muted">Borrow only</span> : <>{(r.collateralFactorBps / 100).toFixed(2)}%</>}</td>
                <td data-label="Liq. bonus" className="r num">{r.maxLiquidationBonusBps == null ? '—' : `${((r.maxLiquidationBonusBps - 10_000) / 100).toFixed(2)}%`}</td>
                <td data-label="Supplied · Spoke" className="r num"><Amount raw={r.spoke.supplied} decimals={r.decimals} unit={sym} usd={reserveUsd(r.spoke.supplied, r, pd)} /></td>
                <td data-label="Borrowed · Spoke" className="r num"><Amount raw={r.spoke.debt} decimals={r.decimals} unit={sym} usd={reserveUsd(r.spoke.debt, r, pd)} /></td>
                <td data-label="Available · Hub" className="r num"><Amount raw={r.hubAsset.liquidity} decimals={r.decimals} unit={sym} usd={reserveUsd(r.hubAsset.liquidity, r, pd)} /></td>
                <td data-label="Hub debt / supplied" className="r num">{pct(hubDebtToSupplied(r.hubAsset))}</td>
                <td data-label="Borrow APR · Hub" className="r num">{pct(drawnApr(r.hubAsset.drawnRateRay))}</td>
              </tr>
            );
          })}
      </tbody>
    </table>
  );
}

/* ---------- Morpho market drawer ---------- */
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
    if (m.oracle && m.loan.decimals != null && m.collateral.decimals != null) {
      const ld = m.loan.decimals, cd = m.collateral.decimals;
      get(`/v0/oracles/${m.chainId}:${m.oracle}/state`)
        .then((j) => { if (j.data?.price) setOracle({ price: oracleHumanPrice(j.data.price, ld, cd), at: Number(j.data.last_updated_at) }); })
        .catch(() => {});
    }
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

/** Identity of a token for the drawers: chain, full address with explorer link, and where its logo came from. */
function TokenIdentity({ t, href }: { t: TokenLike & { name?: string | null; decimals?: number | null }; href: string }) {
  const logo = pickTokenLogo(t);
  return (
    <span className="mk-ident">
      <span className="mk-ident-head"><TokenLogo symbol={tokenLabel(t)} src={logo.src} size={18} />{tokenLabel(t)}{t.name ? <span className="muted"> · {t.name}</span> : null}</span>
      <span className="tiny muted">{CHAIN_NAME[t.chainId]} ({t.chainId}){t.decimals != null && <> · {t.decimals} decimals</>}</span>
      <a className="link mono mk-full" href={href} target="_blank" rel="noreferrer">{t.address}&nbsp;↗</a>
      <span className="tiny muted">Logo: {LOGO_SOURCE_LABEL[logo.source]}</span>
    </span>
  );
}

function MarketDrawer({ m, onClose }: { m: MorphoMarket | null; onClose: () => void }) {
  const adapter = m ? hasAdapter(m.id) : false;
  // These markets live on Arc Mainnet. Positions shows the network selected in Hedgora, so when that is another
  // network the button says so and switches Hedgora first; the wallet is then asked to switch on Positions.
  const { network, net, setNetwork } = useApp();
  const router = useRouter();
  const onArc = network === ARC.id;
  const key = m ? adapterKey(m.id) : null;
  const positionHref = key ? `/positions?manage=${key}` : '/positions';
  const { history, oracle, err } = useMarketExtras(m);
  const addr = (a: string | null | undefined) => (a ? <a className="link mono" href={explorerAddress(ARC, a)} target="_blank" rel="noreferrer">{shortAddr(a)}&nbsp;↗</a> : '—');
  const windows = APY_WINDOWS.filter((w) => w !== '1y');
  const f = (raw: string | null) => (m ? `${fullRaw(raw, m.loan.decimals)}${raw != null && m.loan.decimals != null ? ` ${m.loan.symbol}` : ''}` : '');
  const src = (field: string, raw: string | null, block: string | null) => (
    <span className="mk-src"><span>{f(raw)}</span><span className="tiny muted mono">{field} = {raw ?? 'not returned'}{block ? ` · block ${blockNo(block)}` : ''}</span></span>
  );
  return (
    <Drawer open={!!m} onClose={onClose}
      title={m ? <span className="mk-drawer-title"><span className="pair-icons">
        <TokenLogo symbol={m.collateral.symbol} src={pickTokenLogo(m.collateral).src} size={30} /><TokenLogo symbol={m.loan.symbol} src={pickTokenLogo(m.loan).src} size={30} />
      </span>{m.collateral.symbol} / {m.loan.symbol}</span> : ''}
      sub={m ? <>Morpho · {CHAIN_NAME[m.chainId]} · LLTV {pct(m.lltv)} · market <span className="mono">{shortAddr(m.id)}</span></> : undefined}
      footer={m && <>
        {adapter && key && (onArc
          ? <Link className="btn btn-primary" href={positionHref}>View position</Link>
          : <button className="btn btn-primary" onClick={() => { setNetwork(ARC.id); router.push(positionHref); }}>Switch to {ARC.label} and view</button>)}
        <a className="btn btn-secondary" href={morphoAppUrl(m.id)} target="_blank" rel="noreferrer">Open on Morpho <IExternal size={14} /></a>
      </>}>
      {m ? <div className="stack">
        {m.missing.length > 0 && <p className="tiny mk-warn" role="status">Partial data: the source did not return {m.missing.join(', ')}. Those figures show “—”.</p>}
        <div className="mk-stats">
          <div><span>Borrowed</span><strong>{compactRaw(m.raw.borrowAssets, m.loan.decimals)} {m.loan.symbol}</strong><em>{compactUsd(m.borrowedUsd)}</em></div>
          <div><span>Supplied</span><strong>{compactRaw(m.raw.supplyAssets, m.loan.decimals)} {m.loan.symbol}</strong><em>{compactUsd(m.suppliedUsd)}</em></div>
          <div><span>Liquidity now</span><strong>{compactRaw(m.raw.marketLiquidity, m.loan.decimals)} {m.loan.symbol}</strong><em>{compactUsd(m.liquidityUsd)}</em></div>
          <div><span>Reallocatable (not guaranteed)</span><strong>{compactRaw(m.raw.reallocatableLiquidity, m.loan.decimals)} {m.loan.symbol}</strong><em>{compactUsd(m.reallocatableUsd)}</em></div>
          <div><span>Borrow APY (6h avg)</span><strong>{pct(m.borrowApy)}</strong></div>
          <div><span>Lend APY (6h avg)</span><strong>{pct(m.supplyApy)}</strong></div>
        </div>
        <div className="mk-protect" data-on={adapter}>
          <strong>{adapter ? 'Read by the Hedgora adapter' : 'No Hedgora adapter'}</strong>
          <span>{adapter
            ? `Hedgora's Morpho adapter (v1, integration testing) reads positions in this market on ${ARC.label}. Positions shows your health factor here.`
            : 'Hedgora does not read or protect positions in this market.'}</span>
          {adapter && !onArc && <span className="mk-warn" role="status">Hedgora is set to {net.label}. This market is on {ARC.label}: switch Hedgora to {ARC.label} to see your position, then switch your wallet when Positions asks.</span>}
        </div>
        {err ? <p className="tiny mk-error">Could not load APY history: {err}</p> : history ? <ApyChart points={history} /> : <div className="skeleton-loader sk-chart" aria-hidden />}
        <div className="mk-avg" role="table" aria-label="Average APY by window">
          <div role="row"><span role="columnheader" />{windows.map((w) => <span role="columnheader" key={w}>{w}</span>)}</div>
          <div role="row"><span role="rowheader">Borrow</span>{windows.map((w) => <span role="cell" key={w}>{pct(m.borrowApys[w])}</span>)}</div>
          <div role="row"><span role="rowheader">Lend</span>{windows.map((w) => <span role="cell" key={w}>{pct(m.supplyApys[w])}</span>)}</div>
        </div>
        <details className="fold">
          <summary>Technical details</summary>
          <div className="mk-idblock">
            <span>Market id · {CHAIN_NAME[m.chainId]} ({m.chainId})</span>
            <code className="mono">{m.id}</code>
          </div>
          <Kv items={[
            ['Loan token', <TokenIdentity key="l" t={m.loan} href={explorerAddress(ARC, m.loan.address)} />],
            ['Collateral token', <TokenIdentity key="c" t={m.collateral} href={explorerAddress(ARC, m.collateral.address)} />],
            ['Supplied', src('total_supply_assets', m.raw.supplyAssets, m.blocks.state)],
            ['Borrowed', src('total_borrow_assets', m.raw.borrowAssets, m.blocks.state)],
            ['Liquidity now', src('market_liquidity', m.raw.marketLiquidity, m.blocks.liquidity)],
            ['Reallocatable', src('reallocatable_liquidity', m.raw.reallocatableLiquidity, m.blocks.liquidity)],
            ['APY averages', m.blocks.apy ? `apy-averages · block ${blockNo(m.blocks.apy)}` : 'not returned'],
            ['Oracle price', oracle ? `${oracle.price.toLocaleString('en-US', { maximumFractionDigits: oracle.price < 10 ? 6 : 2 })} ${m.loan.symbol} per ${m.collateral.symbol}` : '—'],
            ['Loan token USD price', m.loan.priceUsd == null ? '— (none from the source)' : `$${m.loan.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 6 })}`],
            ['Liquidation LTV', pct(m.lltv)],
            ['Liquidation bonus', pct(liquidationIncentive(m.lltv) - 1)],
            ['Utilization', pct(m.utilization)],
            ['Protocol fee', pct(m.fee)],
            ['Listed on Morpho', m.listed ? 'Yes' : 'No'],
            ['Oracle', addr(m.oracle)],
            ['Interest rate model', addr(m.irm)],
          ]} />
          <p className="tiny muted wrap-anywhere">
            Morpho Read API, market {m.chainId}:{m.id}. Amounts are the API&apos;s raw base units, scaled by the loan token&apos;s decimals for display.
            APYs are realized averages over each window and exclude Merkl rewards. Liquidity now is what can be borrowed from this market;
            reallocatable liquidity could be moved in by the Public Allocator but is not guaranteed. Liquidation bonus = min(15%, 1 / (0.3 × LLTV + 0.7) − 1).
            USD values use the API&apos;s token price.
          </p>
        </details>
      </div> : null}
    </Drawer>
  );
}

/* ---------- Aave V4 reserve drawer ---------- */
function ReserveDrawer({ r, snap, onClose }: { r: AaveV4Reserve | null; snap: AaveV4Response | null; onClose: () => void }) {
  if (!r || !snap) return <Drawer open={false} onClose={onClose} title=""><span /></Drawer>;
  const pd = snap.priceDecimals;
  const sym = r.symbol ?? shortAddr(r.underlying);
  const amt = (raw: string | null) => (raw == null ? '— (read failed)' : `${fullRaw(raw, r.decimals)} ${sym}`);
  const usdOf = (raw: string | null) => compactUsd(reserveUsd(raw, r, pd));
  const price = r.priceRaw == null ? null : Number(fullRaw(r.priceRaw, pd).replace(/,/g, ''));
  const sharing = snap.reserves.filter((x) => hubAssetKey(x) === hubAssetKey(r)).length;
  const t = aaveToken(r);
  return (
    <Drawer open onClose={onClose}
      title={<span className="mk-drawer-title"><TokenLogo symbol={sym} src={pickTokenLogo(t).src} size={30} />{sym}</span>}
      sub={<>Aave V4 · Arc Mainnet · Main Spoke reserve #{r.reserveId}</>}
      footer={<a className="btn btn-secondary" href={arcscan(r.underlying)} target="_blank" rel="noreferrer">Token on Arc Explorer <IExternal size={14} /></a>}>
      <div className="stack">
        <div className="mk-stats">
          <div><span>Supplied · Main Spoke</span><strong>{compactRaw(r.spoke.supplied, r.decimals)} {sym}</strong><em>{usdOf(r.spoke.supplied)}</em></div>
          <div><span>Borrowed · Main Spoke</span><strong>{compactRaw(r.spoke.debt, r.decimals)} {sym}</strong><em>{usdOf(r.spoke.debt)}</em></div>
          <div><span>Available · Hub</span><strong>{compactRaw(r.hubAsset.liquidity, r.decimals)} {sym}</strong><em>{usdOf(r.hubAsset.liquidity)}</em></div>
          <div><span>Borrow APR · Hub</span><strong>{pct(drawnApr(r.hubAsset.drawnRateRay))}</strong><em>annual rate at block {blockNo(snap.block)}</em></div>
        </div>
        <details className="fold">
          <summary>Technical details</summary>
          <Kv items={[
            ['Token', <TokenIdentity key="t" t={{ ...t, decimals: r.decimals }} href={arcscan(r.underlying)} />],
            ['Main Spoke supplied', <span key="s" className="mk-src"><span>{amt(r.spoke.supplied)}</span><span className="tiny muted mono">getReserveSuppliedAssets({r.reserveId}) = {r.spoke.supplied ?? 'failed'}</span></span>],
            ['Main Spoke debt', <span key="d" className="mk-src"><span>{amt(r.spoke.debt)}</span><span className="tiny muted mono">getReserveTotalDebt({r.reserveId}) = {r.spoke.debt ?? 'failed'}</span></span>],
            ['Hub added (all Spokes)', <span key="a" className="mk-src"><span>{amt(r.hubAsset.added)}</span><span className="tiny muted mono">getAddedAssets({r.assetId}) = {r.hubAsset.added ?? 'failed'}</span></span>],
            ['Hub owed (all Spokes)', <span key="o" className="mk-src"><span>{amt(r.hubAsset.owed)}</span><span className="tiny muted mono">getAssetTotalOwed({r.assetId}) = {r.hubAsset.owed ?? 'failed'}</span></span>],
            ['Hub available', <span key="l" className="mk-src"><span>{amt(r.hubAsset.liquidity)}</span><span className="tiny muted mono">getAssetLiquidity({r.assetId}) = {r.hubAsset.liquidity ?? 'failed'}</span></span>],
            ['Hub debt / supplied', <span key="u" className="mk-src"><span>{pct(hubDebtToSupplied(r.hubAsset))}</span><span className="tiny muted">getAssetTotalOwed ÷ getAddedAssets. Aave&apos;s rate model uses drawn ÷ (liquidity + drawn + swept) instead.</span></span>],
            ['Borrow APR · Hub', <span key="r" className="mk-src"><span>{pct(drawnApr(r.hubAsset.drawnRateRay), 3)} APR, before risk premium</span><span className="tiny muted mono">getAssetDrawnRate({r.assetId}) = {r.hubAsset.drawnRateRay ?? 'failed'} (RAY)</span></span>],
            ['Oracle price', price == null ? '— (read failed)' : <span key="p" className="mk-src"><span>${price.toLocaleString('en-US', { maximumFractionDigits: 6 })}</span><span className="tiny muted mono">getReservePrice({r.reserveId}) = {r.priceRaw} ({pd} decimals)</span></span>],
            ['Collateral factor', r.collateralFactorBps == null ? '—' : r.collateralFactorBps === 0 ? 'Borrow only' : `${(r.collateralFactorBps / 100).toFixed(2)}%`],
            ['Max liquidation bonus', r.maxLiquidationBonusBps == null ? '—' : `${((r.maxLiquidationBonusBps - 10_000) / 100).toFixed(2)}%`],
            ['Hub', <span key="h" className="mk-src"><a className="link mono" href={arcscan(r.hub)} target="_blank" rel="noreferrer">{shortAddr(r.hub)}&nbsp;↗</a><span className="tiny muted">asset id {r.assetId}{sharing > 1 ? ` · shared by ${sharing} reserves here` : ''}</span></span>],
            ['Spoke', <a key="sp" className="link mono" href={arcscan(snap.spoke)} target="_blank" rel="noreferrer">{shortAddr(snap.spoke)}&nbsp;↗</a>],
            ['Read at', `block ${blockNo(snap.block)} (${clock(snap.blockTime * 1000)})`],
          ]} />
          <p className="tiny muted">
            Read on-chain at one block. Main Spoke figures cover this Spoke&apos;s users only. Hub figures are shared by every Spoke on the Hub
            and are counted once per Hub asset in the totals. The borrow APR is the Hub&apos;s drawn rate, an annual rate at this block;
            each borrower also pays a risk premium on top. USD values use the Aave oracle price at the same block.
          </p>
        </details>
      </div>
    </Drawer>
  );
}

/* ---------- Page ---------- */
const usd0 = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
type Sum = { total: number | null; missing: number; count: number } | null;
const sumFoot = (s: Sum, unit: string, text: string) => (s && s.missing > 0 ? <span className="t-warning">Incomplete: {s.missing} of {s.count} {unit} have no USD value</span> : text);
const sumValue = (s: Sum) => (s ? (s.total != null ? usd0(s.total) : '—') : undefined);

/** What each column means, written out: the header tooltips only show on hover. */
const GUIDE: Record<Source, [string, string][]> = {
  hedgora: [
    ['LT', 'Liquidation threshold. A loan can be liquidated when its health factor falls below 1.00.'], ['Total debt', 'What all borrowers owe, with interest up to the block read.'],
    ['Liquidity', 'The debt token the market holds: what can be borrowed now.'], ['Borrow APR', 'Simple interest, as an annual rate.'], ['Price', 'One collateral unit in the debt token, and how old that price is.'],
  ],
  morpho: [
    ['LLTV', 'Liquidation loan-to-value: above it a loan can be liquidated.'], ['Supplied / Borrowed', 'Totals for the market, in the loan token.'], ['Liquidity', 'What can be borrowed from this market now.'],
    ['Reallocatable', 'What the Public Allocator could move in from vaults. Not guaranteed.'], ['Borrow / Lend APY (6h)', 'Realized averages over the last 6 hours, before rewards.'],
  ],
  aave: [
    ['Collateral factor', 'How much can be borrowed against the asset on the Main Spoke. “Borrow only” cannot back a loan.'], ['Liq. bonus', 'The most a liquidator can receive on top.'], ['Supplied / Borrowed · Spoke', 'Through the Main Spoke only.'],
    ['Available · Hub', 'Held by the Hub and shared by every Spoke.'], ['Hub debt / supplied', 'All Spokes together, premium debt included. Aave’s own usage ratio is computed differently.'], ['Borrow APR · Hub', 'Annual rate at this block, before each borrower’s risk premium.'],
  ],
};
const SOURCE_TABS: { key: Source; name: string; logo: string; net: string; readOnly: boolean }[] = [
  { key: 'hedgora', name: 'Hedgora', logo: '/brand/hedgora-mark.png', net: 'Arc Testnet', readOnly: false },
  { key: 'morpho', name: 'Morpho', logo: '/eco/morpho.png', net: 'Arc Mainnet', readOnly: true },
  { key: 'aave', name: 'Aave V4', logo: '/eco/aave.png', net: 'Arc Mainnet', readOnly: true },
];
function setUrl(s: Source, id: string | null) {
  const p = new URLSearchParams();
  if (s !== 'hedgora') p.set('source', s);
  if (id) p.set(s === 'aave' ? 'reserve' : 'market', id);
  const qs = p.toString();
  window.history.replaceState(null, '', qs ? `/markets?${qs}` : '/markets');
}

export default function MarketsPage() {
  const { source: walletSource, walletNetwork, chainId } = useApp();
  const [source, setSource] = useState<Source>('hedgora');
  const [q, setQ] = useState('');
  const [loanSel, setLoanSel] = useState<Set<string>>(new Set());
  const [colSel, setColSel] = useState<Set<string>>(new Set());
  const [assetSel, setAssetSel] = useState<Set<string>>(new Set());
  const [showUnlisted, setShowUnlisted] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [openReserve, setOpenReserve] = useState<number | null>(null);
  const morpho = useSnapshot<MorphoResponse>('/api/morpho-arc', 'Morpho markets');
  const aave = useSnapshot<AaveV4Response>('/api/aave-v4', 'Aave V4');
  const test = useTestMarkets();
  const rows = morpho.data?.markets ?? null;

  // ?source=aave, ?market=<id> and ?reserve=<n> are read once, so links from other pages land on the right view.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('source') === 'morpho') setSource('morpho');
    if (p.get('source') === 'aave') { setSource('aave'); const n = p.get('reserve'); if (n && /^\d+$/.test(n)) setOpenReserve(Number(n)); }
    const id = p.get('market');
    if (id) { setSource('morpho'); setOpenId(id.toLowerCase()); }
  }, []);
  const pickSource = (s: Source) => { setSource(s); setOpenId(null); setOpenReserve(null); setUrl(s, null); };
  const openMarket = (m: MorphoMarket) => { setOpenId(m.id.toLowerCase()); setUrl('morpho', m.id); };
  const closeMarket = useCallback(() => { setOpenId(null); setUrl('morpho', null); }, []);
  const openAave = (r: AaveV4Reserve) => { setOpenReserve(r.reserveId); setUrl('aave', String(r.reserveId)); };
  const closeAave = useCallback(() => { setOpenReserve(null); setUrl('aave', null); }, []);
  const open = useMemo(() => rows?.find((r) => r.id.toLowerCase() === openId) ?? null, [rows, openId]);
  const reserve = useMemo(() => aave.data?.reserves.find((r) => r.reserveId === openReserve) ?? null, [aave.data, openReserve]);

  const visibleMorpho = useMemo(() => rows?.filter((r) => showUnlisted || r.listed) ?? [], [rows, showUnlisted]);
  const loanOpts = useMemo(() => tokenOptions(visibleMorpho.map((r) => r.loan)), [visibleMorpho]);
  const colOpts = useMemo(() => tokenOptions(visibleMorpho.map((r) => r.collateral)), [visibleMorpho]);
  const assetOpts = useMemo(() => tokenOptions((aave.data?.reserves ?? []).map(aaveToken)), [aave.data]);
  const unlistedCount = (rows ?? []).filter((r) => !r.listed).length;

  const morphoTotals = useMemo(() => (rows ? { loans: sumUsd(visibleMorpho.map((r) => r.borrowedUsd)), liq: sumUsd(visibleMorpho.map((r) => r.liquidityUsd)) } : null), [rows, visibleMorpho]);
  const aaveTot = useMemo(() => (aave.data ? aaveTotals(aave.data) : null), [aave.data]);
  const morphoBlock = useMemo(() => maxBlock((rows ?? []).flatMap((r) => [r.blocks.state, r.blocks.liquidity, r.blocks.apy])), [rows]);
  const anyFilter = q !== '' || (source === 'morpho' ? loanSel.size + colSel.size > 0 || showUnlisted : source === 'aave' ? assetSel.size > 0 : false);
  const testSum = (sym: 'USDC' | 'EURC', get: (r: TestMarketsSnapshot['rows'][number]) => bigint) => test.data ? `${fmtTok(test.data.rows.filter((r) => r.market.debt === sym).reduce((a, r) => a + get(r), 0n), TESTNET.tokens[sym].decimals, 2)} ${sym}` : undefined;
  const morphoSupplied = useMemo(() => (rows ? sumUsd(visibleMorpho.map((r) => r.suppliedUsd)) : null), [rows, visibleMorpho]);
  const counts: Record<Source, number | undefined> = { hedgora: test.data?.rows.length, morpho: rows ? visibleMorpho.length : undefined, aave: aave.data?.reserves.length };
  const tabInfo = SOURCE_TABS.find((t) => t.key === source)!;
  const failed = source === 'hedgora' ? test.err : source === 'morpho' ? morpho.err : aave.err;
  const shown = <T,>(v: T | undefined) => (failed ? '—' : v);
  const clear = () => { setQ(''); setLoanSel(new Set()); setColSel(new Set()); setAssetSel(new Set()); setShowUnlisted(false); };

  return (
    <div className="page-container">
      <PageHeader title="Markets" sub="Lending markets Hedgora can protect, and the Arc Mainnet markets it reads." />

      <PageHero id="markets-hero" title="Compare markets, then pick one to protect" art={<MarketsArt />}
        body="Borrow on Hedgora's own test markets, or look up rates and liquidity on Morpho and Aave V4." />
      <div className="mk-tabs" role="tablist" aria-label="Protocol">
        {SOURCE_TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={source === t.key} onClick={() => pickSource(t.key)}>
            <img src={t.logo} alt="" aria-hidden />
            <span><b>{t.name}</b><small>{t.net}{counts[t.key] !== undefined ? `, ${counts[t.key]} ${t.key === 'aave' ? 'assets' : 'markets'}` : ''}</small></span>
            <span className={`badge ${t.readOnly ? '' : 'badge-success'}`}>{t.readOnly ? 'Read-only' : 'Protection'}</span>
          </button>
        ))}
      </div>
      <dl className="mk-nets">
        <div><dt>Market data from</dt><dd><img src="/eco/arc.png" alt="" aria-hidden width={22} height={22} />{tabInfo.net}</dd></div>
        <div><dt>Your wallet is on</dt><dd>{walletSource === 'disconnected' ? <span className="muted">Not connected</span> : walletNetwork ? <><img src="/eco/arc.png" alt="" aria-hidden width={22} height={22} />{walletNetwork.label}</> : <>Chain {chainId ?? 'unknown'}</>}</dd></div>
        <div><dt>On this tab you can</dt><dd>{tabInfo.readOnly ? <><ISearch size={18} />Look only, no transactions</> : <><IShield size={18} />Borrow and protect</>}</dd></div>
      </dl>
      {!tabInfo.readOnly && walletSource !== 'disconnected' && chainId && walletNetwork?.label !== tabInfo.net && <Notice tone="warning" title={`Your wallet is not on ${tabInfo.net}`}>These markets are on {tabInfo.net}. Switch the wallet before you open a loan.</Notice>}

      <div className="grid-4">
        {source === 'hedgora' ? <>
          <MetricCard icon={<IMarkets size={20} />} label="Active markets" value={shown(test.data?.rows.length)} foot={tabInfo.net} />
          <MetricCard icon={<IDebt size={20} />} label="Borrowed, USDC" value={shown(testSum('USDC', (r) => r.totalDebt))} foot="All borrowers" />
          <MetricCard icon={<IDebt size={20} />} label="Borrowed, EURC" value={shown(testSum('EURC', (r) => r.totalDebt))} foot="All borrowers" />
          <MetricCard icon={<ICoins size={20} />} tone="success" label="Available to borrow" value={shown(testSum('USDC', (r) => r.liquidity))} foot={test.data && `and ${testSum('EURC', (r) => r.liquidity)}`} />
        </> : source === 'morpho' ? <>
          <MetricCard icon={<IMarkets size={20} />} label="Active markets" value={shown(counts.morpho)} foot={showUnlisted ? 'Unlisted markets included' : 'Listed by Morpho'} />
          <MetricCard icon={<ICoins size={20} />} label="Supplied" value={shown(sumValue(morphoSupplied))} foot={sumFoot(morphoSupplied, 'markets', 'Over the markets shown')} />
          <MetricCard icon={<IDebt size={20} />} label="Borrowed" value={shown(sumValue(morphoTotals?.loans ?? null))} foot={sumFoot(morphoTotals?.loans ?? null, 'markets', 'Over the markets shown')} />
          <MetricCard icon={<IVault size={20} />} tone="success" label="Liquidity now" value={shown(sumValue(morphoTotals?.liq ?? null))} foot={sumFoot(morphoTotals?.liq ?? null, 'markets', 'Reallocatable not included')} />
        </> : <>
          <MetricCard icon={<IMarkets size={20} />} label="Assets" value={shown(counts.aave)} foot="Main Spoke" />
          <MetricCard icon={<IDebt size={20} />} label="Borrowed, Main Spoke" value={shown(sumValue(aaveTot?.spokeDebtUsd ?? null))} foot={sumFoot(aaveTot?.spokeDebtUsd ?? null, 'reserves', 'At the Aave oracle price')} />
          <MetricCard icon={<IVault size={20} />} tone="success" label="Available, Hub" value={shown(sumValue(aaveTot?.hubLiquidityUsd ?? null))} foot={sumFoot(aaveTot?.hubLiquidityUsd ?? null, 'Hub assets', 'Shared by every Spoke')} />
          <MetricCard icon={<IClock size={20} />} label="Read at block" value={shown(aave.data ? blockNo(aave.data.block) : undefined)} foot={aave.data && clock(aave.data.blockTime * 1000)} />
        </>}
      </div>

      <section className="mk-card" aria-label={`${tabInfo.name} markets`}>
        <div className="mk-toolbar">
          <label className="mk-search">
            <ISearch size={17} aria-hidden />
            <input aria-label={source === 'aave' ? 'Search assets' : 'Search markets'} placeholder={source === 'aave' ? 'Symbol or address' : 'Symbol, id or address'} value={q} onChange={(e) => setQ(e.target.value)} />
            {q && <button type="button" aria-label="Clear search" onClick={() => setQ('')}><IClose size={15} /></button>}
          </label>
          <div className="mk-toolbar-left">
            {source === 'hedgora' ? null : source === 'morpho' ? <>
              <FilterMenu label="Loan" options={loanOpts} selected={loanSel} onChange={setLoanSel} />
              <FilterMenu label="Collateral" options={colOpts} selected={colSel} onChange={setColSel} />
              <button className="chip" aria-pressed={showUnlisted} data-active={showUnlisted} onClick={() => setShowUnlisted((v) => !v)}
                title="Markets Morpho does not list in its app, mostly test and dust markets">
                {showUnlisted ? <IClose size={14} /> : <IFilter size={14} />}Unlisted{unlistedCount > 0 && <span className="mk-chip-count">{unlistedCount}</span>}
              </button>
            </> : <FilterMenu label="Asset" options={assetOpts} selected={assetSel} onChange={setAssetSel} />}
            {anyFilter && <button className="btn btn-ghost btn-sm" onClick={clear}>Clear filters</button>}
          </div>
          <div className="mk-toolbar-right">
            {source === 'hedgora'
              ? <FreshnessBar snap={test.data ? { fetchedAt: test.data.at, stale: !!test.staleErr, error: test.staleErr ?? undefined } : null} block={test.data ? test.data.block.toString() : null} blockLabel="Arc Testnet block" blockTime={test.data?.blockTime} loading={test.loading} onRefresh={test.refresh} />
              : source === 'morpho'
              ? <FreshnessBar snap={morpho.data} block={morphoBlock} blockLabel="indexed to Arc block" loading={morpho.loading} onRefresh={morpho.refresh} />
              : <FreshnessBar snap={aave.data} block={aave.data?.block ?? null} blockLabel="Arc Mainnet block" blockTime={aave.data?.blockTime} loading={aave.loading} onRefresh={aave.refresh} />}
          </div>
        </div>
        <div className="mk-scroll">
          {source === 'hedgora'
            ? <HedgoraTable snap={test.data} err={test.err} q={q} onRetry={test.refresh} />
            : source === 'morpho'
            ? <MorphoTable rows={rows} err={morpho.err} q={q} loanSel={loanSel} colSel={colSel} showUnlisted={showUnlisted} onOpen={openMarket} onClear={clear} onRetry={morpho.refresh} />
            : <AaveTable snap={aave.data} err={aave.err} q={q} assetSel={assetSel} onOpen={openAave} onClear={clear} onRetry={aave.refresh} />}
        </div>
      </section>

      <details className="card fold">
        <summary>What the columns mean, and where the data comes from</summary>
        <dl className="mk-guide">{GUIDE[source].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <p className="small secondary mt-4">
          {source === 'hedgora' ? <>
            {INTEGRATIONS.hedgoraTestMarkets.detail} {FEED_NOTE} A price older than the oracle window makes protections on that market skip until the feed owner posts a new price.
          </> : source === 'morpho' ? <>
            {INTEGRATIONS.morpho.detail}{' '}
            Powered by Morpho. Markets on {ARC.label} (chain {ARC.chainId}) from the Morpho Read API, identified by chain and market id.
            Liquidity now is what can be borrowed from a market; reallocatable liquidity could be moved in by the Public Allocator and is shown apart.
            APYs are realized 6-hour averages, before Merkl rewards. A “—” means the source returned nothing for that figure; totals marked Incomplete leave those markets out.
            Unlisted markets are hidden by default; idle markets with no collateral, oracle or rate model are never shown.
            Two markets share the cirBTC / USDC pair: the one marked Adapter is the market Hedgora&apos;s Morpho adapter (v1, integration testing) reads on the Positions page.
          </> : <>
            Aave V4 Main Spoke on Arc Mainnet (the Main Market on Aave&apos;s app), read on-chain at one block. The Forex Spoke (USDC, EURC) is not shown. Supplied and Borrowed are this Spoke&apos;s reserves only; Available, Hub debt / supplied and Borrow APR
            are the Hub&apos;s, shared by every Spoke, and each Hub asset is counted once in the totals. The borrow APR is the Hub&apos;s drawn rate, an annual rate at the block shown,
            before each borrower&apos;s risk premium. {INTEGRATIONS.aaveV4.detail}
          </>}
          {' '}RWA collateral such as BUIDL is not supported: eligibility, transfer restrictions, NAV and liquidity are unverified.
        </p>
      </details>

      <MarketDrawer m={open} onClose={closeMarket} />
      <ReserveDrawer r={source === 'aave' ? reserve : null} snap={aave.data} onClose={closeAave} />
    </div>
  );
}
