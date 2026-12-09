'use client';

import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { Drawer, Kv, Notice, Pair, TokenIcon } from '@/components/ui';
import type { AaveV4Reserve, AaveV4Snapshot } from '@/lib/aave-v4';
import { ICards, IRows, ISearch } from '@/components/icons';

type Compat = 'planned' | 'unsupported';
interface Market { id: string; protocol: string; collateral: { symbol: string; color: string }; borrow: { symbol: string; color: string }; network: string; lt: string; compat: Compat; oracle: string; note: string }

const MARKETS: Market[] = [
  { id: 'rwa', protocol: 'RWA collateral', collateral: { symbol: 'BUIDL', color: '#0f172a' }, borrow: { symbol: 'USDC', color: '#2775ca' }, network: 'Unverified', lt: '—', compat: 'unsupported', oracle: 'NAV-based, unverified', note: 'Not assumed to be eligible collateral. Needs eligibility, transfer restrictions, NAV and liquidity review.' },
];
const COMPAT: Record<Compat, { label: string; cls: string }> = {
  planned: { label: 'Planned', cls: 'badge-accent' },
  unsupported: { label: 'Unsupported', cls: '' },
};

type MorphoAsset = { symbol: string; color: string; logo?: string };
interface MorphoRow { collateral: MorphoAsset; loan: MorphoAsset; lltv: number | null; supplyApy: number | null; borrowApy: number | null; supplyUsd: number | null; borrowUsd: number | null; utilization: number | null }

const MORPHO_ARC_QUERY = '{ markets(first: 50, where: { chainId_in: [5042] }) { items { lltv loanAsset { symbol logoURI } collateralAsset { symbol logoURI } state { supplyAssetsUsd borrowAssetsUsd supplyApy borrowApy utilization } } } }';
const pct = (x: number | null) => (x == null ? '—' : `${(x * 100).toFixed(2)}%`);
const usd = (x: number | null) => (x == null ? '—' : `$${x.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);

/** Token from the Morpho API; the logo is Morpho's CDN URL when the API has one. */
const morphoAsset = (a: { symbol?: string; logoURI?: string | null } | null | undefined): MorphoAsset => ({ symbol: a?.symbol ?? 'Unknown', color: '#64748b', logo: a?.logoURI || undefined });

/** Morpho markets on Arc Mainnet from the public Morpho API. Read-only, third-party indexed, not verified on-chain. */
function MorphoArcSection() {
  const [rows, setRows] = useState<MorphoRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch('https://api.morpho.org/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: MORPHO_ARC_QUERY }), signal: ctrl.signal })
      .then((r) => r.json())
      .then((j) => {
        if (j.errors) throw new Error(j.errors[0].message);
        setRows(j.data.markets.items.map((m: any) => ({
          collateral: morphoAsset(m.collateralAsset), loan: morphoAsset(m.loanAsset),
          lltv: m.lltv != null ? Number(m.lltv) / 1e18 : null,
          supplyApy: m.state?.supplyApy ?? null, borrowApy: m.state?.borrowApy ?? null,
          supplyUsd: m.state?.supplyAssetsUsd ?? null, borrowUsd: m.state?.borrowAssetsUsd ?? null,
          utilization: m.state?.utilization ?? null,
        })));
      })
      .catch((e) => { if (e.name !== 'AbortError') setErr(e.message || 'Could not read Morpho markets.'); });
    return () => ctrl.abort();
  }, []);

  return (
    <section className="stack" style={{ marginTop: 24 }} aria-labelledby="morpho-arc-title">
      <div className="between">
        <h2 id="morpho-arc-title" style={{ fontSize: 18 }}>Morpho · Arc Mainnet</h2>
        <span className="tiny muted">Read-only · Morpho API · not protected by Hedgora</span>
      </div>
      {err ? <p className="muted small">Could not load Morpho markets: {err}</p>
        : !rows ? <p className="muted small">Loading Morpho markets…</p>
        : rows.length === 0 ? <p className="muted small">No Morpho markets found on Arc Mainnet.</p>
        : (
          <div className="data-table-wrapper">
            <table className="data-table">
              <thead><tr><th>Market</th><th className="r">Supply APY</th><th className="r">Borrow APY</th><th className="r">Supplied</th><th className="r">Borrowed</th><th className="r">Utilization</th><th className="r">LLTV</th></tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={i}>
                  <td><Pair c={r.collateral} d={r.loan} /></td><td className="r mono">{pct(r.supplyApy)}</td><td className="r mono">{pct(r.borrowApy)}</td>
                  <td className="r mono">{usd(r.supplyUsd)}</td><td className="r mono">{usd(r.borrowUsd)}</td>
                  <td className="r mono">{pct(r.utilization)}</td><td className="r mono">{pct(r.lltv)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      <p className="muted tiny">
        The cirBTC / USDC market (86% LLTV) was checked on-chain: parameters, live oracle and its BTC/USD feed.
        Hedgora&apos;s Morpho adapter is deployed on Arc Mainnet (v1, for integration testing) and reads this market on the Positions page.
      </p>
    </section>
  );
}

/** Aave V4 Main Spoke on Ethereum mainnet, read on-chain by /api/aave-v4. Read-only: Hedgora does not run on Ethereum. */
function AaveV4MainnetSection() {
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
  const sorted = useMemo(() => snap && [...snap.reserves].sort((a, b) => (b.supplyUsd ?? 0) - (a.supplyUsd ?? 0)), [snap]);
  const cf = (r: AaveV4Reserve) => (r.collateralFactor == null ? '—' : r.collateralFactor === 0 ? 'Borrow only' : `${r.collateralFactor.toFixed(2)}%`);

  return (
    <section className="stack" style={{ marginTop: 24 }} aria-labelledby="aave-v4-title">
      <div className="between">
        <h2 id="aave-v4-title" style={{ fontSize: 18 }}>Aave V4 · Ethereum Mainnet</h2>
        <span className="tiny muted">Read-only · on-chain · Main Spoke · not protected by Hedgora</span>
      </div>
      {err ? <p className="muted small">Could not read Aave V4 on Ethereum: {err}</p>
        : !sorted ? <p className="muted small">Reading Aave V4 reserves on Ethereum…</p>
        : (
          <div className="data-table-wrapper">
            <table className="data-table">
              <thead><tr><th>Asset</th><th className="r">Borrow APR</th><th className="r">Supplied</th><th className="r">Borrowed</th><th className="r">Utilization</th><th className="r">Collateral</th><th className="r">Liq. bonus</th></tr></thead>
              <tbody>{sorted.map((r) => (
                <tr key={r.id}>
                  <td><span className="pair"><span className="pair-icons"><TokenIcon symbol={r.symbol} color="#64748b" /></span><span style={{ fontWeight: 500 }}>{r.symbol}</span></span></td>
                  <td className="r mono">{pct(r.borrowApr)}</td>
                  <td className="r mono">{usd(r.supplyUsd)}</td>
                  <td className="r mono">{usd(r.borrowUsd)}</td>
                  <td className="r mono">{r.utilization == null ? '—' : `${r.utilization.toFixed(2)}%`}</td>
                  <td className="r">{cf(r)}</td>
                  <td className="r mono">{r.liquidationBonus == null ? '—' : `${(r.liquidationBonus - 100).toFixed(2)}%`}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      <p className="muted tiny">
        Market totals on the Ethereum hub, across every spoke: supplied = liquidity + owed, utilization = owed ÷ supplied.
        Borrow APR is the hub&apos;s drawn rate. Supply APY is not shown.
        Hedgora: the AaveV4Adapter is written and passes its fork tests against this Spoke, but Aave V4 has no Spoke on Arc, so Hedgora cannot protect these positions yet.
        {snap && <> Block {Number(snap.block).toLocaleString('en-US')}.</>}
      </p>
    </section>
  );
}

export default function MarketsPage() {
  const [q, setQ] = useState('');
  const [protocol, setProtocol] = useState('all');
  const [compat, setCompat] = useState<'all' | Compat>('all');
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [sel, setSel] = useState<Market | null>(null);
  const list = useMemo(() => MARKETS.filter((m) =>
    (protocol === 'all' || m.protocol === protocol) && (compat === 'all' || m.compat === compat) &&
    `${m.protocol} ${m.collateral.symbol} ${m.borrow.symbol} ${m.network}`.toLowerCase().includes(q.toLowerCase())), [q, protocol, compat]);

  return (
    <div className="page-container">
      <PageHeader title="Markets" sub="Lending markets and their compatibility with Hedgora. Below: Aave V4 reserves on Ethereum Mainnet, read on-chain, and Morpho's Arc Mainnet markets, read from the Morpho API." />
      <div className="card stack">
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <div className="row-wrap">
            <div className="input-group" style={{ width: 240 }}>
              <span className="suffix" aria-hidden><ISearch size={16} /></span>
              <input aria-label="Search markets" placeholder="Search asset or protocol" value={q} onChange={(e) => setQ(e.target.value)} style={{ fontFamily: 'var(--font-ui)', paddingLeft: 0 }} />
            </div>
            <select aria-label="Protocol" className="form-field" style={{ width: 180 }} value={protocol} onChange={(e) => setProtocol(e.target.value)}>
              <option value="all">All protocols</option>{[...new Set(MARKETS.map((m) => m.protocol))].map((p) => <option key={p}>{p}</option>)}
            </select>
            <select aria-label="Compatibility" className="form-field" style={{ width: 190 }} value={compat} onChange={(e) => setCompat(e.target.value as any)}>
              <option value="all">All compatibility</option><option value="planned">Planned</option><option value="unsupported">Unsupported</option>
            </select>
          </div>
          <div className="segmented" role="group" aria-label="View">
            <button aria-pressed={view === 'table'} onClick={() => setView('table')} aria-label="Table view"><IRows size={16} /></button>
            <button aria-pressed={view === 'cards'} onClick={() => setView('cards')} aria-label="Card view"><ICards size={16} /></button>
          </div>
        </div>
        {list.length === 0 ? <p className="muted small" style={{ padding: '24px 0' }}>No markets match these filters.</p> : view === 'table' ? (
          <div className="data-table-wrapper">
            <table className="data-table">
              <thead><tr><th>Market</th><th>Protocol</th><th>Network</th><th className="r">Supply APY</th><th className="r">Liquidity</th><th className="r">Liq. threshold</th><th>Status</th></tr></thead>
              <tbody>{list.map((m) => (
                <tr key={m.id} className="clickable" onClick={() => setSel(m)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(m)}>
                  <td><Pair c={m.collateral} d={m.borrow} /></td><td>{m.protocol}</td><td>{m.network}</td>
                  <td className="r muted">Unverified</td><td className="r muted">Unverified</td><td className="r mono">{m.lt}</td>
                  <td><span className={`badge ${COMPAT[m.compat].cls}`}>{COMPAT[m.compat].label}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : (
          <div className="grid-3">
            {list.map((m) => (
              <button key={m.id} className="card interactive-card stack" style={{ textAlign: 'left' }} onClick={() => setSel(m)}>
                <div className="between"><Pair c={m.collateral} d={m.borrow} sub={m.protocol} /><span className={`badge ${COMPAT[m.compat].cls}`}>{COMPAT[m.compat].label}</span></div>
                <div className="kv small"><div><dt>Network</dt><dd>{m.network}</dd></div><div><dt>Liq. threshold</dt><dd>{m.lt}</dd></div></div>
                <p className="tiny muted">{m.note}</p>
              </button>
            ))}
          </div>
        )}
      </div>
      <AaveV4MainnetSection />
      <MorphoArcSection />
      <Drawer open={!!sel} onClose={() => setSel(null)} title={sel ? `${sel.collateral.symbol} / ${sel.borrow.symbol}` : ''} sub={sel?.protocol}
        footer={<button className="btn btn-primary" disabled aria-describedby="mk-why">View market</button>}>
        {sel && <>
          <Notice tone="neutral" title={COMPAT[sel.compat].label}>{sel.note}</Notice>
          <Kv items={[
            ['Liquidation threshold', sel.lt], ['Borrow asset', sel.borrow.symbol], ['Oracle', sel.oracle], ['Network', sel.network],
            ['Adapter', '—'], ['Adapter address', 'Not deployed'], ['Explorer', 'No verified address to link'],
          ]} />
          <p id="mk-why" className="tiny muted">{sel.compat === 'planned' ? 'Planned markets never accept transactions.' : 'This asset is not supported as collateral.'}</p>
        </>}
      </Drawer>
    </div>
  );
}
