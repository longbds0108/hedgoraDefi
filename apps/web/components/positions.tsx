'use client';

import Link from 'next/link';
import { fmtAmt, fmtHf, fmtMoney, fmtPct, toNum } from '@/lib/risk';
import type { PositionView } from '@/lib/derive';
import { useApp } from '@/lib/app-state';
import { RiskCurve } from './charts';
import { Drawer, HfValue, Kv, Notice, Pair, PolicyBadge, RiskBadge } from './ui';
import { IChevron } from './icons';

export function PositionTable({ rows, onSelect, compact }: { rows: PositionView[]; onSelect: (id: string) => void; compact?: boolean }) {
  return (
    <>
      <div className="data-table-wrapper table-desktop">
        <table className="data-table">
          <thead>
            <tr>
              <th>Asset pair</th><th>Protocol</th><th className="r">Collateral</th><th className="r">Debt</th><th className="r">HF</th>
              {!compact && <th className="r">LTV</th>}<th>Risk</th><th>Protection</th><th><span className="sr-only">Action</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ p, policy, r }) => (
              <tr key={p.id} className="clickable" onClick={() => onSelect(p.id)}>
                <td><Pair c={p.collateral} d={p.debt} sub={<span className="mono">{p.id}</span>} /></td>
                <td><span className="row" style={{ gap: 8 }}>{p.protocol}<span className="badge badge-demo">mock</span></span></td>
                <td className="r mono">{fmtMoney(r.collateralValue, p.debt.symbol)}</td>
                <td className="r mono">{fmtAmt(p.debt.amount)} {p.debt.symbol}</td>
                <td className="r"><HfValue hf={r.hf} trigger={policy?.trigger} /></td>
                {!compact && <td className="r mono">{fmtPct(r.ltv)}</td>}
                <td><RiskBadge hf={r.hf} trigger={policy?.trigger} /></td>
                <td><PolicyBadge status={!p.supported ? 'unsupported' : policy ? policy.status : 'none'} /></td>
                <td className="r">
                  <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); onSelect(p.id); }} aria-label={`Details for ${p.collateral.symbol}/${p.debt.symbol} ${p.id}`}>
                    Details <IChevron size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="cards-mobile">
        {rows.map(({ p, policy, r }) => (
          <button key={p.id} className="inset stack-sm" style={{ textAlign: 'left', width: '100%' }} onClick={() => onSelect(p.id)}>
            <div className="between"><Pair c={p.collateral} d={p.debt} sub={p.protocol} /><HfValue hf={r.hf} trigger={policy?.trigger} /></div>
            <div className="between small"><span className="muted">Collateral</span><span className="mono">{fmtMoney(r.collateralValue, p.debt.symbol)}</span></div>
            <div className="between small"><span className="muted">Debt</span><span className="mono">{fmtAmt(p.debt.amount)} {p.debt.symbol}</span></div>
            <div className="row-wrap"><RiskBadge hf={r.hf} trigger={policy?.trigger} /><PolicyBadge status={!p.supported ? 'unsupported' : policy ? policy.status : 'none'} /></div>
          </button>
        ))}
      </div>
    </>
  );
}

export function PositionDrawer({ view, onClose }: { view: PositionView | null; onClose: () => void }) {
  const { activity } = useApp();
  if (!view) return null;
  const { p, policy, r } = view;
  const events = activity.filter((e) => e.positionId === p.id).slice(0, 4);
  return (
    <Drawer open onClose={onClose} title={`${p.collateral.symbol} / ${p.debt.symbol}`} sub={<span className="mono">{p.protocol} · {p.id} · demo snapshot</span>}
      footer={p.supported ? (
        <>
          <Link className="btn btn-secondary" href="/simulator">Simulate</Link>
          {policy ? <Link className="btn btn-primary" href="/protection">Manage policy</Link> : <Link className="btn btn-primary" href={`/protection?new=${p.id}`}>Enable protection</Link>}
        </>
      ) : undefined}>
      {!p.supported && <Notice tone="warning" title="Unsupported position">{p.unsupportedReason} Protection cannot be enabled.</Notice>}
      <div className="grid-3" style={{ gap: 10 }}>
        <div className="inset"><div className="tiny muted">Health factor</div><div className="mono" style={{ fontSize: 22 }}><HfValue hf={r.hf} trigger={policy?.trigger} /></div></div>
        <div className="inset"><div className="tiny muted">LTV</div><div className="mono" style={{ fontSize: 22 }}>{fmtPct(r.ltv)}</div></div>
        <div className="inset"><div className="tiny muted">Est. liq. price</div><div className="mono" style={{ fontSize: 22 }}>{r.liquidationPrice ? fmtMoney(r.liquidationPrice, p.debt.symbol) : '—'}</div></div>
      </div>
      <section className="stack-sm">
        <h3 className="card-title">Collateral</h3>
        <Kv items={[
          ['Asset', p.collateral.symbol], ['Quantity', fmtAmt(p.collateral.quantity, 4)], [p.debt.symbol === 'EURC' ? 'Oracle price in EUR (mock)' : 'Oracle price (mock)', fmtMoney(p.collateral.price, p.debt.symbol)],
          ['Value', fmtMoney(r.collateralValue, p.debt.symbol)], ['Liquidation threshold', fmtPct(p.lt, 1)], ['Adjusted collateral', fmtMoney(r.adjustedCollateral, p.debt.symbol)],
        ]} />
      </section>
      <section className="stack-sm">
        <h3 className="card-title">Debt</h3>
        <Kv items={[['Asset', p.debt.symbol], ['Outstanding', `${fmtAmt(p.debt.amount, 2)} ${p.debt.symbol}`], ['Updated', 'demo snapshot (no block)']]} />
      </section>
      {policy && (
        <section className="stack-sm">
          <div className="between"><h3 className="card-title">Policy #{policy.id}</h3><PolicyBadge status={policy.status} /></div>
          <Kv items={[
            ['Trigger / target', `${fmtHf(policy.trigger)} → ${fmtHf(policy.target)}`], ['Reserve allocation', `${fmtAmt(policy.allocation)} ${p.debt.symbol}`],
            ['Daily remaining', `${fmtAmt(policy.dailyLimit - policy.spentToday)} / ${fmtAmt(policy.dailyLimit)} ${p.debt.symbol}`], ['Expiry', policy.expiry],
          ]} />
        </section>
      )}
      {p.supported && p.debt.amount > 0n && (
        <section className="stack-sm">
          <h3 className="card-title">Price sensitivity</h3>
          <RiskCurve sign={p.debt.symbol === 'EURC' ? '€' : '$'} price={toNum(p.collateral.price)} quantity={toNum(p.collateral.quantity)} lt={toNum(p.lt)} debt={toNum(p.debt.amount)}
            postDebt={toNum(r.postDebt)} trigger={toNum(policy?.trigger ?? 0n) || 1.3} target={toNum(policy?.target ?? 0n) || 1.6} />
        </section>
      )}
      {events.length > 0 && (
        <section className="stack-sm">
          <h3 className="card-title">Event history</h3>
          <ol className="timeline">
            {events.map((e) => <li key={e.id} data-tone={e.kind === 'repayment' ? 'success' : e.kind === 'monitoring' ? 'info' : undefined}><span className="t-title">{e.title}</span><span className="t-meta">{e.time} · {e.status === 'skipped' ? 'off-chain skip' : 'simulated'}</span></li>)}
          </ol>
        </section>
      )}
    </Drawer>
  );
}
