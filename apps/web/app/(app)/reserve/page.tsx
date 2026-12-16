'use client';

import { useState } from 'react';
import Link from 'next/link';
import { erc20Abi } from 'viem';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { AmountField, BlockStamp, LiveData, TxPanel, fmtTok, parseAmount } from '@/components/hedgora-ui';
import { InfoTip } from '@/components/info-tip';
import { EmptyState, Kv, Notice, TokenIcon } from '@/components/ui';
import { IVault } from '@/components/icons';
import { reserveVaultAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, STABLES, explorerAddress, type Stable } from '@/lib/chain';
import { usePortfolio, type TxStepDef } from '@/lib/portfolio';

/** Native USDC pays gas on Arc: keep a little in the wallet so the next transaction can be paid for. */
const GAS_BUFFER = 100_000n; // 0.10 USDC (6 dp)

export default function ReservePage() {
  return (
    <div className="page-container">
      <PageHeader title="Reserve vault" sub="USDC and EURC set aside for automatic repayments. One owner-scoped ledger per stablecoin: free plus allocated."
        actions={<BlockStamp />} />
      <SourceGate what="your reserve balance" live={<LiveData what="your reserve"><ReserveLive /></LiveData>} />
    </div>
  );
}

function ReserveLive() {
  const { net } = useApp();
  return (
    <div className="stack">
      <TxPanel />
      <div className="grid-2">{STABLES.map((s) => <ReserveCard key={s} token={s} />)}</div>
      <Notice tone="neutral" title={`${net.label} · unaudited contracts`}>
        Deposits go to the <a className="link" href={explorerAddress(net, net.deployment.reserveVault)} target="_blank" rel="noreferrer">Reserve Vault ↗</a>.
        Only you can withdraw your free balance. Holding USDC on Ethereum, Base, Arbitrum, OP Sepolia or Avalanche Fuji? <Link className="link" href="/topup">Top up through CCTP</Link>. Allocated funds can only be released back to you or spent by the Protection Manager to repay the debt of your own protected position.
      </Notice>
    </div>
  );
}

function ReserveCard({ token }: { token: Stable }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const [mode, setMode] = useState<'deposit' | 'withdraw'>('deposit');
  const policies = data!.policies.filter((p) => p.stable === token && p.allocation > 0n);
  const [amt, setAmt] = useState('');
  const r = data!.reserves[token];
  const d = r.decimals;
  const vault = net.deployment.reserveVault as `0x${string}`;

  const maxDeposit = token === 'USDC' ? (r.wallet > GAS_BUFFER ? r.wallet - GAS_BUFFER : 0n) : r.wallet;
  const max = mode === 'deposit' ? maxDeposit : r.free;
  const value = parseAmount(amt, d);
  const error = amt === '' ? null : value === null ? 'Enter a valid amount' : value === 0n ? 'Enter an amount above zero'
    : value > max ? (mode === 'deposit' ? (token === 'USDC' && value <= r.wallet ? 'Keep about 0.10 USDC in the wallet for gas' : 'More than your wallet balance') : 'More than your free reserve') : null;

  const submit = async () => {
    if (!value || error) return;
    const steps: TxStepDef[] = [];
    if (mode === 'deposit') {
      if (r.allowance < value) steps.push({ label: `Approve exactly ${fmtTok(value, d, 2)} ${token}`, call: { address: r.address, abi: erc20Abi, functionName: 'approve', args: [vault, value] } });
      steps.push({ label: `Deposit ${fmtTok(value, d, 2)} ${token}`, call: { address: vault, abi: reserveVaultAbi, functionName: 'deposit', args: [r.address, value] } });
    } else {
      steps.push({ label: `Withdraw ${fmtTok(value, d, 2)} ${token}`, call: { address: vault, abi: reserveVaultAbi, functionName: 'withdraw', args: [r.address, value] } });
    }
    if (await send(`${mode === 'deposit' ? 'Deposit' : 'Withdraw'} ${token}`, steps)) setAmt('');
  };

  const inVault = r.free + r.allocated;
  const freeShare = inVault > 0n ? Number((r.free * 10000n) / inVault) / 100 : 0;
  const tabId = `reserve-${token}`;
  return (
    <div className="card stack">
      <div className="card-header mb-0">
        <div className="row gap-3"><TokenIcon symbol={token} /><div><div className="card-title">{token} reserve</div><div className="card-sub">Repays {token} debt only</div></div></div>
      </div>
      <div className="stack-sm" role="img" aria-label={`Free ${fmtTok(r.free, d, 2)} and allocated ${fmtTok(r.allocated, d, 2)} ${token} in the vault`}>
        <div className="split-bar" aria-hidden><span className="split-free" style={{ width: `${freeShare}%` }} /><span className="split-alloc" /></div>
        <div className="split-legend tiny muted" aria-hidden><span>Free</span><span>Allocated</span></div>
      </div>
      <Kv items={[
        ['In your wallet', `${fmtTok(r.wallet, d, 2)} ${token}`],
        [<>Free in vault <InfoTip term="Free">Withdrawable any time. Not used by any policy until a repayment needs it.</InfoTip></>, `${fmtTok(r.free, d, 2)} ${token}`],
        [<>Allocated to policies <InfoTip term="Allocated">Set aside for a protection policy. It can repay that loan or go back to Free when you lower the allocation.</InfoTip></>, `${fmtTok(r.allocated, d, 2)} ${token}`],
        ['Total in vault', <strong key="t">{fmtTok(inVault, d, 2)} {token}</strong>],
      ]} />
      {policies.length > 0 && (
        <ul className="small stack-sm" aria-label={`${token} allocated by policy`}>
          {policies.map((p) => <li key={p.id.toString()}>Policy #{p.id.toString()} · {p.market?.label ?? 'Protected loan'}: <span className="num">{fmtTok(p.allocation, d, 2)} {token}</span></li>)}
        </ul>
      )}
      {inVault === 0n && r.wallet === 0n && (
        <EmptyState icon={<IVault />} title={`No ${token} in the vault yet`} body={`Deposit ${token} to set it aside for automatic repayments. Nothing moves until you confirm.`} />
      )}
      <div className="segmented" role="tablist" aria-label={`${token} action`}>
        <button type="button" role="tab" id={`${tabId}-deposit`} aria-selected={mode === 'deposit'} aria-controls={`${tabId}-panel`} onClick={() => { setMode('deposit'); setAmt(''); }}>Deposit</button>
        <button type="button" role="tab" id={`${tabId}-withdraw`} aria-selected={mode === 'withdraw'} aria-controls={`${tabId}-panel`} onClick={() => { setMode('withdraw'); setAmt(''); }}>Withdraw</button>
      </div>
      <div role="tabpanel" id={`${tabId}-panel`} aria-labelledby={`${tabId}-${mode}`} className="stack">
      <AmountField label={mode === 'deposit' ? 'Amount to deposit' : 'Amount to withdraw'} value={amt} onChange={setAmt} symbol={token} decimals={d}
        max={max} error={error} disabled={busy || readOnly}
        hint={mode === 'deposit'
          ? <>Approves this exact amount, then deposits. {token === 'USDC' ? 'USDC also pays gas on Arc, so Max keeps 0.10 in the wallet.' : ''}</>
          : <>Only the free balance can be withdrawn. Lower a policy allocation to free more.</>} />
      <button className="btn btn-primary" onClick={submit} disabled={busy || readOnly || !value || !!error}
        title={readOnly ? READ_ONLY_REASON : undefined}>
        {busy ? 'Waiting for the current transaction…' : mode === 'deposit' ? (value && r.allowance < value ? 'Approve and deposit' : 'Deposit') : 'Withdraw'}
      </button>
      {mode === 'deposit' && r.wallet === 0n && !net.realFunds && (
        <p className="tiny muted">No testnet {token} in this wallet. The <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">Circle faucet ↗</a> sends USDC and EURC on Arc Testnet.{token === 'USDC' && <> USDC on another testnet can be moved here with <Link className="link" href="/topup">CCTP top-up</Link>.</>}</p>
      )}
    </div>
      </div>
  );
}
