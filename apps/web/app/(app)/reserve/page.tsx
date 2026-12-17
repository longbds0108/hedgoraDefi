'use client';

import { useState } from 'react';
import Link from 'next/link';
import { erc20Abi } from 'viem';
import { PageHeader } from '@/components/app-shell';
import { ReserveIntro } from '@/components/page-intro';
import { SourceGate } from '@/components/source-gate';
import { AmountField, BlockStamp, LiveData, TxPanel, fmtTok, amountProblem, parseAmount } from '@/components/hedgora-ui';
import { InfoTip } from '@/components/info-tip';
import { MetricCard } from '@/components/cards';
import { Donut } from '@/components/charts';
import { useTotals } from '@/components/loan-view';
import { Kv, Modal, Notice, Pair, TokenIcon } from '@/components/ui';
import { IArrowDown, IArrowUp, IShield, IVault, IWallet } from '@/components/icons';
import { reserveVaultAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, STABLES, explorerAddress, type Stable } from '@/lib/chain';
import { usePortfolio, type TxStepDef } from '@/lib/portfolio';

/** Native USDC pays gas on Arc: keep a little in the wallet so the next transaction can be paid for. */
const GAS_BUFFER = 100_000n; // 0.10 USDC (6 dp)

export default function ReservePage() {
  return (
    <div className="page-container">
      <PageHeader title="Reserve vault" sub="USDC and EURC kept ready for automatic repayments. Only you can withdraw what is free."
        actions={<BlockStamp />} />
      <SourceGate what="your reserve balance" intro={<ReserveIntro />} live={<LiveData what="your reserve"><ReserveLive /></LiveData>} />
    </div>
  );
}

type Mode = 'deposit' | 'withdraw';
function ReserveLive() {
  const { net } = useApp();
  const { data, readOnly } = usePortfolio();
  const totals = useTotals();
  const [form, setForm] = useState<{ mode: Mode; token: Stable } | null>(null);
  const r = data!.reserves;
  const total = totals((s) => r[s].free + r[s].allocated), free = totals((s) => r[s].free), held = totals((s) => r[s].allocated);
  const policies = data!.policies.filter((p) => p.allocation > 0n);
  return (
    <div className="stack">
      {!form && <TxPanel />}
      <div className="grid-3">
        <MetricCard icon={<IVault size={20} />} label="Total in the vault" value={total.main} foot={total.rest} />
        <MetricCard icon={<IWallet size={20} />} tone="success" label="Free to withdraw" value={free.main} foot={free.rest}
          tip={<InfoTip term="Free">Withdrawable any time. Not used by any policy until you set it aside.</InfoTip>} />
        <MetricCard icon={<IShield size={20} />} label="Set aside for loans" value={held.main} foot={held.rest}
          tip={<InfoTip term="Set aside">Held for one protected loan. It can repay that loan, or go back to Free when you lower it or stop the protection.</InfoTip>} />
      </div>
      <div className="grid-2">{STABLES.map((s) => <AssetCard key={s} token={s} onAct={(mode) => setForm({ mode, token: s })} readOnly={readOnly} />)}</div>
      {policies.length > 0 && (
        <section className="card" aria-labelledby="alloc-title">
          <div className="card-header"><h2 id="alloc-title" className="card-title">What the reserve protects</h2></div>
          <ul className="idle-list">
            {policies.map((p) => {
              const t = p.stable ?? 'USDC';
              return (
                <li key={p.id.toString()}>
                  <Pair c={{ symbol: p.market?.collateral.symbol ?? 'cirBTC', color: 'var(--btc)' }} d={{ symbol: t, color: 'var(--usdc)' }} sub={p.market?.label ?? `Policy #${p.id}`} />
                  <span className="row gap-4"><b className="num">{fmtTok(p.allocation, r[t].decimals, 2)} {t}</b>
                    {p.market && <Link className="btn btn-secondary btn-sm" href={`/protect?loan=${p.market.key}`}>Manage</Link>}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <Notice tone="neutral" title="Who can move these funds">
        Only you can withdraw the free balance. Set-aside funds can only go back to you or repay the debt of your own protected loan. Contract: <a className="link" href={explorerAddress(net, net.deployment.reserveVault)} target="_blank" rel="noreferrer">Reserve Vault&nbsp;↗</a>, unaudited.
        {!net.realFunds && <> USDC on another chain? <Link className="link" href="/topup">Top up through CCTP</Link>.</>}
      </Notice>
      {form && <MoveModal mode={form.mode} initial={form.token} onClose={() => setForm(null)} />}
    </div>
  );
}

function AssetCard({ token, onAct, readOnly }: { token: Stable; onAct: (m: Mode) => void; readOnly: boolean }) {
  const { data } = usePortfolio();
  const r = data!.reserves[token];
  const d = r.decimals;
  const total = r.free + r.allocated;
  const amt = (x: bigint) => `${fmtTok(x, d, 2)} ${token}`;
  const share = total > 0n ? Math.round(Number((r.allocated * 1000n) / total) / 10) : 0;
  return (
    <section className="card stack" aria-label={`${token} reserve`}>
      <div className="between">
        <div className="row gap-3"><TokenIcon symbol={token} size={40} /><div><h2 className="card-title">{token}</h2><div className="card-sub">Repays {token} debt only</div></div></div>
        <span className="tiny muted text-right">In your wallet<b className="block num c-text">{amt(r.wallet)}</b></span>
      </div>
      {total > 0n ? (
        <Donut label={`${token} in the vault: ${amt(r.free)} free, ${amt(r.allocated)} set aside`} center={<><b>{share}%</b>set aside</>}
          parts={[{ label: 'Set aside for loans', value: Number(r.allocated), text: amt(r.allocated), color: 'var(--series-1)' }, { label: 'Free to withdraw', value: Number(r.free), text: amt(r.free), color: 'var(--series-2)' }]} />
      ) : (
        <div className="reserve-empty"><IVault size={22} /><p>No {token} in the vault yet.{!readOnly && ' Deposit some to set it aside for automatic repayments.'}</p></div>
      )}
      <div className="row-wrap gap-3 mt-auto">
        <button className="btn btn-primary flex-1" disabled={readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={() => onAct('deposit')}><IArrowDown size={17} />Deposit</button>
        <button className="btn btn-secondary flex-1" disabled={readOnly || r.free === 0n} title={readOnly ? READ_ONLY_REASON : r.free === 0n ? `No free ${token} to withdraw` : undefined} onClick={() => onAct('withdraw')}><IArrowUp size={17} />Withdraw</button>
      </div>
    </section>
  );
}

function MoveModal({ mode, initial, onClose }: { mode: Mode; initial: Stable; onClose: () => void }) {
  const { net } = useApp();
  const { data, send, busy, readOnly, run } = usePortfolio();
  const [token, setToken] = useState<Stable>(initial);
  const [amt, setAmt] = useState('');
  const [sent, setSent] = useState(false);
  const r = data!.reserves[token];
  const d = r.decimals;
  const vault = net.deployment.reserveVault as `0x${string}`;

  const maxDeposit = token === 'USDC' ? (r.wallet > GAS_BUFFER ? r.wallet - GAS_BUFFER : 0n) : r.wallet;
  const max = mode === 'deposit' ? maxDeposit : r.free;
  const value = parseAmount(amt, d);
  const error = amt === '' ? null : value === null ? amountProblem(amt, d) : value === 0n ? 'Enter an amount above zero'
    : value > max ? (mode === 'deposit' ? (token === 'USDC' && value <= r.wallet ? 'Keep about 0.10 USDC in the wallet for gas' : 'More than your wallet balance') : 'More than your free reserve') : null;
  const needApproval = mode === 'deposit' && !!value && r.allowance < value;

  const submit = async () => {
    if (!value || error) return;
    const steps: TxStepDef[] = [];
    if (mode === 'deposit') {
      if (r.allowance < value) steps.push({ label: `Approve exactly ${fmtTok(value, d, 2)} ${token}`, call: { address: r.address, abi: erc20Abi, functionName: 'approve', args: [vault, value] } });
      steps.push({ label: `Deposit ${fmtTok(value, d, 2)} ${token}`, call: { address: vault, abi: reserveVaultAbi, functionName: 'deposit', args: [r.address, value] } });
    } else {
      steps.push({ label: `Withdraw ${fmtTok(value, d, 2)} ${token}`, call: { address: vault, abi: reserveVaultAbi, functionName: 'withdraw', args: [r.address, value] } });
    }
    setSent(true);
    if (await send(`${mode === 'deposit' ? 'Deposit' : 'Withdraw'} ${token}`, steps)) setAmt('');
  };

  const ok = value !== null && value > 0n && !error;
  const after = (x: bigint, dir: 1n | -1n) => (ok ? `${fmtTok(x + dir * value!, d, 2)} ${token}` : '—');
  const finished = sent && !!run?.done && run.ok;
  return (
    <Modal open onClose={onClose} title={mode === 'deposit' ? 'Deposit into the reserve' : 'Withdraw from the reserve'}
      footer={finished
        ? <button className="btn btn-primary btn-block" onClick={onClose}>Done</button>
        : <><button className="btn btn-secondary" onClick={onClose}>{busy ? 'Close' : 'Cancel'}</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || readOnly || !ok} aria-busy={busy} title={readOnly ? READ_ONLY_REASON : undefined}>
            {busy ? <><span className="spinner" aria-hidden />Waiting…</> : mode === 'deposit' ? (needApproval ? 'Approve and deposit' : 'Deposit') : 'Withdraw'}</button></>}>
      <div className="stack">
        <div className="segmented is-block" role="radiogroup" aria-label="Token">
          {STABLES.map((s) => <button key={s} type="button" role="radio" aria-checked={token === s} aria-pressed={token === s} disabled={busy} onClick={() => { setToken(s); setAmt(''); }}><span className="row gap-2 justify-center"><TokenIcon symbol={s} size={18} />{s}</span></button>)}
        </div>
        <AmountField label={mode === 'deposit' ? 'Amount to deposit' : 'Amount to withdraw'} value={amt} onChange={setAmt} symbol={token} decimals={d} shortcuts
          balance={mode === 'deposit' ? `Wallet ${fmtTok(r.wallet, d, 2)}` : `Free ${fmtTok(r.free, d, 2)}`}
          max={max} error={error} disabled={busy || readOnly}
          hint={mode === 'deposit'
            ? (token === 'USDC' ? 'USDC also pays gas on Arc, so Max keeps 0.10 in the wallet.' : undefined)
            : 'Only the free balance can be withdrawn. Lower a loan’s set-aside funds to free more.'} />
        <Kv items={[
          ['Free reserve after', after(r.free, mode === 'deposit' ? 1n : -1n)],
          [token === 'USDC' ? 'Wallet after, before gas' : 'Wallet after', after(r.wallet, mode === 'deposit' ? -1n : 1n)],
          ...(mode === 'deposit' ? [['Permission', !ok ? '—' : needApproval ? `Approve exactly ${fmtTok(value!, d, 2)} ${token} first` : 'Already approved'] as [string, string]] : []),
        ]} />
        {mode === 'deposit' && r.wallet === 0n && !net.realFunds && (
          <Notice tone="warning" title={`No ${token} in this wallet`}>The <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">Circle faucet&nbsp;↗</a> sends USDC and EURC on Arc Testnet.{token === 'USDC' && <> USDC on another testnet can be moved here with <Link className="link" href="/topup">CCTP top-up</Link>.</>}</Notice>
        )}
        {sent && <TxPanel />}
      </div>
    </Modal>
  );
}
