'use client';

import { explorerTx, type ArcNetwork } from '@/lib/chain';
import type { ActivityItem } from '@/lib/hedgora';
import { fmtDate, fmtTok } from './hedgora-ui';

export function ActivityTable({ items, net, compact }: { items: ActivityItem[]; net: ArcNetwork; compact?: boolean }) {
  if (compact) return (
    <ul className="act-list">
      {items.map((i) => {
        const [title, detail] = describe(i, net);
        return (
          <li key={`${i.tx}-${i.logIndex}`}>
            <div><strong>{title}</strong><span className="tiny muted">{detail}</span></div>
            <div className="act-meta tiny"><span className="muted">{i.time ? fmtDate(i.time) : '—'}</span><a className="link" href={explorerTx(net, i.tx)} target="_blank" rel="noreferrer">tx ↗</a></div>
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="data-table-wrapper"><table className="data-table">
      <thead><tr><th>Event</th><th>Details</th><th className="r">Block</th><th className="r">Time</th><th className="r">Tx</th></tr></thead>
      <tbody>{items.map((i) => {
        const [title, detail] = describe(i, net);
        return (
          <tr key={`${i.tx}-${i.logIndex}`}>
            <td>{title}</td><td className="ws-normal">{detail}</td>
            <td className="r mono">{i.block.toLocaleString('en-US')}</td>
            <td className="r">{i.time ? fmtDate(i.time) : '—'}</td>
            <td className="r"><a className="link" href={explorerTx(net, i.tx)} target="_blank" rel="noreferrer">{i.tx.slice(0, 8)}… ↗</a></td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

/** Filter groups for the Activity page. */
export type ActivityGroup = 'repayment' | 'policy' | 'reserve' | 'liquidation';
export function activityGroup(i: ActivityItem): ActivityGroup {
  switch (i.kind) {
    case 'ProtectionExecuted': return 'repayment';
    case 'Liquidated': return 'liquidation';
    case 'Deposited': case 'Withdrawn': return 'reserve';
    default: return 'policy';
  }
}

const STATUS = ['None', 'Active', 'Paused', 'Revoked'];
const fmtHf3 = (x: bigint) => (x > 10n ** 30n ? '∞' : (Number(x / 10n ** 12n) / 1e6).toFixed(3));
function describe(i: ActivityItem, net: ArcNetwork): [string, string] {
  const a = i.args as Record<string, any>;
  const tok = (addr: string | undefined) => {
    const s = (['USDC', 'EURC'] as const).find((k) => net.tokens[k].address.toLowerCase() === String(addr ?? '').toLowerCase());
    return s ? { s, d: net.tokens[s].decimals } : { s: 'tokens', d: 6 };
  };
  switch (i.kind) {
    case 'Deposited': { const t = tok(a.token); return ['Reserve deposit', `${fmtTok(a.amount, t.d, 2)} ${t.s}`]; }
    case 'Withdrawn': { const t = tok(a.token); return ['Reserve withdrawal', `${fmtTok(a.amount, t.d, 2)} ${t.s}`]; }
    case 'PolicyCreated': { const t = tok(a.token); return ['Policy created', `#${a.id} · repays ${t.s} debt`]; }
    case 'PolicyUpdated': return ['Policy updated', `#${a.id} · version ${a.version}`];
    case 'PolicyStatusChanged': return ['Policy status', `#${a.id} → ${STATUS[Number(a.status)] ?? a.status}`];
    case 'AllocationChanged': return ['Allocation changed', `#${a.id} · now ${fmtTok(a.allocation, 6, 2)}`];
    case 'ProtectionExecuted': { const t = tok(a.token); const tip = typeof a.tip === 'bigint' && a.tip > 0n ? ` · tip ${fmtTok(a.tip, t.d, 6)} ${t.s}` : ''; return ['Protection repayment', `Policy #${a.id} · repaid ${fmtTok(a.amount, t.d, 6)} ${t.s} · debt ${fmtTok(a.debtBefore, t.d, 6)} → ${fmtTok(a.debtAfter, t.d, 6)} · HF ${fmtHf3(a.hfBefore)} → ${fmtHf3(a.hfAfter)} · executor ${String(a.keeper).slice(0, 6)}…${String(a.keeper).slice(-4)}${tip}`]; }
    case 'Liquidated': {
      const m = net.markets.find((x) => x.market.toLowerCase() === i.emitter.toLowerCase());
      const d = m ? net.tokens[m.debt].decimals : 6;
      const debt = m?.debt ?? 'debt';
      const col = m?.collateral ?? { symbol: 'collateral', decimals: 8 };
      return ['Liquidated', `${m ? `${m.label} · ` : ''}repaid ${fmtTok(a.repaid, d, 6)} ${debt} · seized ${fmtTok(a.collateralSeized, col.decimals, 8)} ${col.symbol} · HF before ${fmtHf3(a.hfBefore)} · by ${String(a.liquidator).slice(0, 6)}…${String(a.liquidator).slice(-4)}`];
    }
  }
}
