'use client';

/** On-chain events of this wallet as a list: one row per event, with the full record in a drawer. */
import { useState, type ReactNode } from 'react';
import { explorerAddress, explorerTx, type ArcNetwork } from '@/lib/chain';
import type { ActivityItem } from '@/lib/hedgora';
import { fmtDate, fmtTok } from './hedgora-ui';
import { copyText } from './toast';
import { Drawer, Kv, TokenIcon } from './ui';
import { IAlert, IArrowDown, IArrowUp, ICheck, ICopy, IExternal, IShield, ISliders, IVault } from './icons';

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
const short = (a: unknown) => `${String(a).slice(0, 6)}…${String(a).slice(-4)}`;

interface View { title: string; detail: string; icon: ReactNode; tone: '' | 'is-success' | 'is-warning' | 'is-danger' | 'is-neutral'; token?: string; amount?: string; rows: [ReactNode, ReactNode][] }

function tokenOf(i: ActivityItem, net: ArcNetwork) {
  const addr = String((i.args as Record<string, unknown>).token ?? '').toLowerCase();
  const s = (['USDC', 'EURC'] as const).find((k) => net.tokens[k].address.toLowerCase() === addr);
  return s ? { s, d: net.tokens[s].decimals } : null;
}
/** The stablecoin an event moved, when it names one. */
export function activityAsset(i: ActivityItem, net: ArcNetwork): 'USDC' | 'EURC' | null {
  if (i.kind === 'Liquidated') return net.markets.find((x) => x.market.toLowerCase() === i.emitter.toLowerCase())?.debt ?? null;
  return tokenOf(i, net)?.s ?? null;
}

function describe(i: ActivityItem, net: ArcNetwork): View {
  const a = i.args as Record<string, any>;
  const t = tokenOf(i, net) ?? { s: 'tokens', d: 6 };
  switch (i.kind) {
    case 'Deposited': return { title: 'Reserve deposit', detail: 'Wallet → reserve', icon: <IArrowDown size={18} />, tone: 'is-success', token: t.s, amount: `+${fmtTok(a.amount, t.d, 2)}`, rows: [['Amount', `${fmtTok(a.amount, t.d, 6)} ${t.s}`]] };
    case 'Withdrawn': return { title: 'Reserve withdrawal', detail: 'Reserve → wallet', icon: <IArrowUp size={18} />, tone: 'is-neutral', token: t.s, amount: `−${fmtTok(a.amount, t.d, 2)}`, rows: [['Amount', `${fmtTok(a.amount, t.d, 6)} ${t.s}`]] };
    case 'PolicyCreated': return { title: 'Protection created', detail: `Policy #${a.id}, repays ${t.s} debt`, icon: <IShield size={18} />, tone: '', rows: [['Policy', `#${a.id}`], ['Repays', `${t.s} debt`]] };
    case 'PolicyUpdated': return { title: 'Protection changed', detail: `Policy #${a.id}, version ${a.version}`, icon: <ISliders size={18} />, tone: '', rows: [['Policy', `#${a.id}`], ['Version', String(a.version)]] };
    case 'PolicyStatusChanged': { const st = STATUS[Number(a.status)] ?? String(a.status); return { title: `Protection ${st === 'Revoked' ? 'stopped' : st.toLowerCase()}`, detail: `Policy #${a.id}`, icon: <IShield size={18} />, tone: 'is-neutral', rows: [['Policy', `#${a.id}`], ['New status', st]] }; }
    case 'AllocationChanged': return { title: 'Protection funds changed', detail: `Policy #${a.id}, now ${fmtTok(a.allocation, 6, 2)}`, icon: <IVault size={18} />, tone: '', rows: [['Policy', `#${a.id}`], ['Set aside now', fmtTok(a.allocation, 6, 6)]] };
    case 'ProtectionExecuted': return {
      title: 'Automatic repayment', detail: `Health factor ${fmtHf3(a.hfBefore)} → ${fmtHf3(a.hfAfter)}`, icon: <IShield size={18} />, tone: 'is-success', token: t.s, amount: fmtTok(a.amount, t.d, 2),
      rows: [['Policy', `#${a.id}`], ['Repaid', `${fmtTok(a.amount, t.d, 6)} ${t.s}`], ['Debt', `${fmtTok(a.debtBefore, t.d, 6)} → ${fmtTok(a.debtAfter, t.d, 6)} ${t.s}`], ['Health factor', `${fmtHf3(a.hfBefore)} → ${fmtHf3(a.hfAfter)}`],
        ...(typeof a.tip === 'bigint' && a.tip > 0n ? [['Fee to the sender', `${fmtTok(a.tip, t.d, 6)} ${t.s}`] as [string, string]] : []),
        ['Sent by', <a key="k" className="link mono" href={explorerAddress(net, String(a.keeper))} target="_blank" rel="noreferrer">{short(a.keeper)}</a>]],
    };
    case 'Liquidated': {
      const m = net.markets.find((x) => x.market.toLowerCase() === i.emitter.toLowerCase());
      const d = m ? net.tokens[m.debt].decimals : 6;
      const debt = m?.debt ?? 'debt';
      const col = m?.collateral ?? { symbol: 'collateral', decimals: 8 };
      return {
        title: 'Liquidated', detail: `${fmtTok(a.collateralSeized, col.decimals, 8)} ${col.symbol} taken`, icon: <IAlert size={18} />, tone: 'is-danger', token: debt, amount: fmtTok(a.repaid, d, 2),
        rows: [...(m ? [['Market', m.label] as [string, string]] : []), ['Debt repaid', `${fmtTok(a.repaid, d, 6)} ${debt}`], ['Collateral taken', `${fmtTok(a.collateralSeized, col.decimals, 8)} ${col.symbol}`], ['Health factor before', fmtHf3(a.hfBefore)],
          ['Liquidator', <a key="l" className="link mono" href={explorerAddress(net, String(a.liquidator))} target="_blank" rel="noreferrer">{short(a.liquidator)}</a>]],
      };
    }
  }
}

export function ActivityList({ items, net }: { items: ActivityItem[]; net: ArcNetwork }) {
  const [open, setOpen] = useState<ActivityItem | null>(null);
  const view = open ? describe(open, net) : null;
  return (
    <>
      <ul className="act-list">
        {items.map((i) => {
          const v = describe(i, net);
          return (
            <li key={`${i.tx}-${i.logIndex}`}>
              <button type="button" className="act-row" onClick={() => setOpen(i)}>
                <span className={`icon-tile ${v.tone}`} aria-hidden>{v.icon}</span>
                <span className="act-text"><b>{v.title}</b><span className="tiny muted">{v.detail}</span></span>
                <span className="act-amount">{v.amount && <><b>{v.amount}</b>{v.token && <><TokenIcon symbol={v.token} size={18} /><span className="tiny muted">{v.token}</span></>}</>}</span>
                <span className="act-time tiny muted">{i.time ? fmtDate(i.time) : `Block ${i.block.toLocaleString('en-US')}`}</span>
                <span className="act-status badge badge-success"><ICheck size={13} />Confirmed</span>
              </button>
            </li>
          );
        })}
      </ul>
      <Drawer open={!!open} onClose={() => setOpen(null)} title={view?.title ?? ''} sub={view?.detail}
        footer={open && <><button className="btn btn-secondary" onClick={() => copyText(open.tx, 'Hash copied')}><ICopy size={17} />Copy hash</button>
          <a className="btn btn-primary" href={explorerTx(net, open.tx)} target="_blank" rel="noreferrer"><IExternal size={17} />Open in explorer</a></>}>
        {open && view && <Kv items={[
          ['Status', <span key="s" className="badge badge-success"><ICheck size={13} />Confirmed</span>],
          ...view.rows,
          ['Time', open.time ? fmtDate(open.time) : '—'],
          ['Block', open.block.toLocaleString('en-US')],
          ['Network', net.label],
          ['Contract', <a key="c" className="link mono" href={explorerAddress(net, open.emitter)} target="_blank" rel="noreferrer">{short(open.emitter)}</a>],
          ['Transaction', <span key="t" className="mono">{open.tx.slice(0, 12)}…{open.tx.slice(-8)}</span>],
        ]} />}
      </Drawer>
    </>
  );
}
