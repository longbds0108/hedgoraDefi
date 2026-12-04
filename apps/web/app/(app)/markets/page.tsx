'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { Drawer, Kv, Notice, Pair } from '@/components/ui';
import { ICards, IRows, ISearch } from '@/components/icons';
import { useApp } from '@/lib/app-state';

type Compat = 'mock' | 'planned' | 'unsupported';
interface Market { id: string; protocol: string; collateral: { symbol: string; color: string }; borrow: { symbol: string; color: string }; network: string; lt: string; compat: Compat; oracle: string; note: string }

const MARKETS: Market[] = [
  { id: 'mock-cirbtc-usdc', protocol: 'Mock Lending', collateral: { symbol: 'cirBTC', color: '#f7931a' }, borrow: { symbol: 'USDC', color: '#2775ca' }, network: 'Arc Testnet', lt: '80%', compat: 'mock', oracle: 'Mock price controller (demo only)', note: 'Demo market for the end-to-end flow. Not a real protocol.' },
  { id: 'mock-weth-usdc', protocol: 'Mock Lending', collateral: { symbol: 'WETH', color: '#627eea' }, borrow: { symbol: 'USDC', color: '#2775ca' }, network: 'Arc Testnet', lt: '82.5%', compat: 'mock', oracle: 'Mock price controller (demo only)', note: 'Demo market for the end-to-end flow. Not a real protocol.' },
  { id: 'mock-cirbtc-eurc', protocol: 'Mock Lending', collateral: { symbol: 'cirBTC', color: '#f7931a' }, borrow: { symbol: 'EURC', color: '#1e40af' }, network: 'Arc Testnet', lt: '80%', compat: 'mock', oracle: 'Mock cirBTC/EUR price (demo only)', note: 'Euro-denominated demo market. Protected from an EURC reserve, repaid in EURC with no FX conversion.' },
  { id: 'aave-v4', protocol: 'Aave V4', collateral: { symbol: 'TBD', color: '#64748b' }, borrow: { symbol: 'USDC', color: '#2775ca' }, network: 'Unverified', lt: '—', compat: 'planned', oracle: 'Protocol oracle, to verify', note: 'Hub/Spoke position model, debt shares, oracle and repay semantics must be verified first. V3 ABIs will not be used to imitate V4.' },
  { id: 'morpho', protocol: 'Morpho', collateral: { symbol: 'TBD', color: '#64748b' }, borrow: { symbol: 'USDC', color: '#2775ca' }, network: 'Unverified', lt: '—', compat: 'planned', oracle: 'Market-specific', note: 'Separate risk model and adapter tests required.' },
  { id: 'rwa', protocol: 'RWA collateral', collateral: { symbol: 'BUIDL', color: '#0f172a' }, borrow: { symbol: 'USDC', color: '#2775ca' }, network: 'Unverified', lt: '—', compat: 'unsupported', oracle: 'NAV-based, unverified', note: 'Not assumed to be eligible collateral. Needs eligibility, transfer restrictions, NAV and liquidity review.' },
];
const COMPAT: Record<Compat, { label: string; cls: string }> = {
  mock: { label: 'Mock · not deployed', cls: 'badge-demo' },
  planned: { label: 'Planned', cls: 'badge-accent' },
  unsupported: { label: 'Unsupported', cls: '' },
};

export default function MarketsPage() {
  const { net } = useApp();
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
      <PageHeader title="Markets" sub="Lending markets and their compatibility with Hedgora. APY and liquidity are shown only when verified, so none are shown yet." />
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
              <option value="all">All compatibility</option><option value="mock">Mock (testnet)</option><option value="planned">Planned</option><option value="unsupported">Unsupported</option>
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
      <Drawer open={!!sel} onClose={() => setSel(null)} title={sel ? `${sel.collateral.symbol} / ${sel.borrow.symbol}` : ''} sub={sel?.protocol}
        footer={<button className="btn btn-primary" disabled aria-describedby="mk-why">View market</button>}>
        {sel && <>
          <Notice tone={sel.compat === 'mock' ? 'warning' : 'neutral'} title={COMPAT[sel.compat].label}>{sel.note}</Notice>
          <Kv items={[
            ['Liquidation threshold', sel.lt], ['Borrow asset', sel.borrow.symbol], ['Oracle', sel.oracle], ['Network', sel.network],
            ['Adapter', sel.compat === 'mock' ? 'MockLendingAdapter' : '—'], ['Adapter address', 'Not deployed'], ['Explorer', 'No verified address to link'],
          ]} />
          <p id="mk-why" className="tiny muted">{sel.compat === 'mock' && !net.deployed ? 'Actions are disabled until the mock adapter is deployed and verified on Arc Testnet. Mock markets never run on mainnet.' : sel.compat === 'planned' ? 'Planned markets never accept transactions.' : 'This asset is not supported as collateral.'}</p>
        </>}
      </Drawer>
    </div>
  );
}
