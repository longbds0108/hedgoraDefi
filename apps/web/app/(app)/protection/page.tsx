'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { AmountField, BlockStamp, LiveData, NumField, TxPanel, ago, fmtDate, fmtTok, hfAfter, parseAmount, plain, priceAtHf } from '@/components/hedgora-ui';
import { ConfirmDialog, Drawer, EmptyState, HfValue, Kv, Modal, Notice, Pair, PolicyBadge } from '@/components/ui';
import { IPause, IPlay, IPlus, IShield, ITrash } from '@/components/icons';
import { protectionManagerAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, STABLE_SIGN, explorerAddress } from '@/lib/chain';
import { SKIP_TEXT, WAD, type PolicyLive, type PositionLive } from '@/lib/hedgora';
import { usePortfolio } from '@/lib/portfolio';
import { fmtAmt, fmtHf, splitBudget } from '@/lib/risk';
import { DEFAULT_TIP_MAX_DISPLAY, measuredCostShort, tipGasWarning } from '@/lib/tip';

const MAX_TARGET = 10n * WAD;
const MAX_TIP_BPS = 50; // ProtectionManager.MAX_TIP_BPS
const tipText = (bps: number, max: string) => (bps === 0 || max === '0' ? 'None' : `${(bps / 100).toFixed(2)}% of each repayment, at most ${max}`);

export default function ProtectionPage() {
  const { source, net } = useApp();
  const { data, readOnly } = usePortfolio();
  const [create, setCreate] = useState<string | null>(null);
  useEffect(() => {
    const k = new URLSearchParams(window.location.search).get('create');
    if (k) setCreate(k);
  }, []);
  const eligible = data?.positions.filter((p) => p.debt > 0n && p.livePolicyId === 0n) ?? [];
  const canCreate = source === 'live' && net.deployed && !!data && !data.paused && eligible.length > 0;
  const why = !net.deployed ? `Requires a deployed Protection Manager on ${net.label}` : source !== 'live' ? 'Connect a wallet on this network first'
    : !data ? 'Reading on-chain state…' : data.paused ? 'Hedgora is paused by the admin' : 'Every position with debt already has a policy, or there is no debt to protect';
  return (
    <div className="page-container">
      <PageHeader title="Protection" sub="Create and manage bounded auto-repay policies. Every limit is enforced on-chain."
        actions={<>
          <BlockStamp />
          <button className="btn btn-primary" disabled={!canCreate || readOnly} title={readOnly ? READ_ONLY_REASON : canCreate ? undefined : why} onClick={() => setCreate(eligible[0]?.market.key ?? null)}><IPlus size={16} />Create policy</button>
        </>} />
      <SourceGate what="your protection policies" live={<LiveData what="your policies"><PoliciesLive create={create} setCreate={setCreate} /></LiveData>} />
    </div>
  );
}

function PoliciesLive({ create, setCreate }: { create: string | null; setCreate: (k: string | null) => void }) {
  const { data } = usePortfolio();
  const [edit, setEdit] = useState<PolicyLive | null>(null);
  const live = data!.policies.filter((p) => p.status === 'active' || p.status === 'paused');
  const past = data!.policies.filter((p) => p.status === 'revoked');
  const createPos = create ? data!.positions.find((p) => p.market.key === create && p.debt > 0n && p.livePolicyId === 0n) ?? null : null;
  const unprotected = data!.positions.filter((p) => p.debt > 0n && p.livePolicyId === 0n);

  return (
    <div className="stack">
      <TxPanel />
      {live.length === 0 ? (
        <div className="card">
          <EmptyState icon={<IShield />} title="No active policy"
            body={unprotected.length ? 'You have debt without protection. Create a policy so an executor (the Hedgora keeper, or anyone) can repay from your reserve when the health factor falls to your trigger.'
              : 'A policy protects a loan. Open a position with debt first, and deposit a reserve in the same stablecoin.'}
            action={unprotected.length
              ? <button className="btn btn-primary" onClick={() => setCreate(unprotected[0].market.key)}><IPlus size={16} />Create policy</button>
              : <><Link className="btn btn-secondary" href="/positions">Open a test position</Link><Link className="btn btn-secondary" href="/reserve">Deposit reserve</Link></>} />
        </div>
      ) : (
        <div className="grid-2">{live.map((p) => <PolicyCard key={p.id.toString()} pol={p} onEdit={() => setEdit(p)} />)}</div>
      )}
      {past.length > 0 && (
        <div className="card">
          <div className="card-title" style={{ marginBottom: 8 }}>Revoked policies</div>
          <div className="data-table-wrapper"><table className="data-table">
            <thead><tr><th>Policy</th><th>Market</th><th className="r">Trigger → target</th><th className="r">Last repayment</th></tr></thead>
            <tbody>{past.map((p) => (
              <tr key={p.id.toString()}><td>#{p.id.toString()} <PolicyBadge status="revoked" /></td><td>{p.market ? `cirBTC / ${p.market.debt}` : p.params.adapter.slice(0, 10)}</td>
                <td className="r mono">{fmtHf(p.params.trigger)} → {fmtHf(p.params.target)}</td><td className="r">{p.lastExecutedAt ? fmtDate(p.lastExecutedAt) : 'Never'}</td></tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
      {createPos && <PolicyDrawer key={`c-${createPos.market.key}`} pos={createPos} onClose={() => setCreate(null)} />}
      {edit && (() => {
        const pos = data!.positions.find((x) => x.market.adapter.toLowerCase() === edit.params.adapter.toLowerCase());
        const fresh = data!.policies.find((x) => x.id === edit.id);
        return pos && fresh ? <PolicyDrawer key={`e-${edit.id}`} pos={pos} existing={fresh} onClose={() => setEdit(null)} /> : null;
      })()}
    </div>
  );
}

function PolicyCard({ pol, onEdit }: { pol: PolicyLive; onEdit: () => void }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const [alloc, setAlloc] = useState<'add' | 'remove' | null>(null);
  const [revoke, setRevoke] = useState(false);
  const pos = data!.positions.find((x) => x.market.adapter.toLowerCase() === pol.params.adapter.toLowerCase());
  const stable = pol.stable ?? 'USDC';
  const d = net.tokens[stable].decimals;
  const t = (x: bigint) => `${fmtTok(x, d, 2)} ${stable}`;
  const pm = net.deployment.protectionManager as `0x${string}`;
  const now = data!.blockTime;
  const cooldownLeft = pol.lastExecutedAt ? pol.lastExecutedAt + pol.params.cooldown - now : 0;
  const q = pol.quote;
  const call = (functionName: string, args: readonly unknown[]) => ({ address: pm, abi: protectionManagerAbi, functionName, args });

  return (
    <div className="card stack">
      <div className="card-header" style={{ marginBottom: 0 }}>
        <Pair c={{ symbol: pos?.market.collateral.symbol ?? 'cirBTC', color: '#f7931a' }} d={{ symbol: stable, color: '#2775ca' }} sub={<>Policy #{pol.id.toString()} · v{pol.version}</>} />
        <PolicyBadge status={pol.expired ? 'expired' : pol.status === 'paused' ? 'paused' : 'active'} />
      </div>
      <Kv items={[
        ['Health factor now', pos ? <HfValue key="h" hf={pos.hf} trigger={pol.params.trigger} /> : '—'],
        ['Trigger → target', <span key="t" className="mono">{fmtHf(pol.params.trigger)} → {fmtHf(pol.params.target)}</span>],
        ['Allocation (remaining)', t(pol.allocation)],
        ['Max per repayment', t(pol.params.maxPerExecution)],
        ['Daily limit (left today, UTC)', `${t(pol.params.dailyLimit)} (${fmtTok(pol.remainingDaily, d, 2)})`],
        ['Cooldown', cooldownLeft > 0 ? `${ago(pol.params.cooldown)} · ${ago(cooldownLeft)} left` : ago(pol.params.cooldown)],
        ['Expires', fmtDate(pol.params.expiry)],
        ['Executor tip', tipText(pol.params.tipBps, `${fmtTok(pol.params.tipMax, d, 2)} ${stable}`)],
        ['Who can execute', pol.params.keeperOnly ? 'Allowlisted keepers only' : 'Anyone (permissionless)'],
        ['Last repayment', pol.lastExecutedAt ? fmtDate(pol.lastExecutedAt) : 'Never'],
      ]} />
      <div className={`quote-line${q?.skip === 'None' ? ' is-ready' : ''}`}>
        <span className="technical-label">Execution check at block {data!.block.toLocaleString('en-US')}</span>
        <span>{!q ? 'Quote unavailable: the adapter read failed.' : q.skip === 'None'
          ? <>Would repay <strong>{t(q.amount)}</strong> now{q.tip > 0n ? <> + {t(q.tip)} executor tip</> : null}{pos ? <> · HF → <HfValue hf={hfAfter(pos, -q.amount)} /></> : null}</>
          : SKIP_TEXT[q.skip]}</span>
      </div>
      {pol.allocation === 0n && <p className="tiny t-warning" style={{ margin: 0 }}>No allocation: there is nothing to repay with. Add an allocation from your free {stable} reserve.</p>}
      <div className="row-wrap">
        {q?.skip === 'None' && !pol.params.keeperOnly && (
          <button className="btn btn-primary btn-sm" disabled={busy || data!.paused || readOnly}
            title={readOnly ? READ_ONLY_REASON : 'executeProtection is permissionless: you do not have to wait for the keeper. Any tip goes to the account that executes, here your own.'}
            onClick={() => send(`Execute policy #${pol.id}`, [{ label: `Repay ${t(q.amount)} from the allocation`, call: call('executeProtection', [pol.id]) }])}>Execute now</button>
        )}
        {pol.status === 'active'
          ? <button className="btn btn-secondary btn-sm" disabled={busy || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={() => send(`Pause policy #${pol.id}`, [{ label: 'Pause policy', call: call('pausePolicy', [pol.id]) }])}><IPause size={14} />Pause</button>
          : <button className="btn btn-secondary btn-sm" disabled={busy || pol.expired || data!.paused || readOnly} title={readOnly ? READ_ONLY_REASON : pol.expired ? 'Expired: edit the expiry first' : undefined}
              onClick={() => send(`Resume policy #${pol.id}`, [{ label: 'Resume policy', call: call('resumePolicy', [pol.id]) }])}><IPlay size={14} />Resume</button>}
        <button className="btn btn-secondary btn-sm" disabled={busy || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={onEdit}>Edit limits</button>
        <button className="btn btn-secondary btn-sm" disabled={busy || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={() => setAlloc('add')}>Add funds</button>
        <button className="btn btn-secondary btn-sm" disabled={busy || pol.allocation === 0n || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={() => setAlloc('remove')}>Release funds</button>
        <button className="btn btn-danger-outline btn-sm" disabled={busy || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={() => setRevoke(true)}><ITrash size={14} />Revoke</button>
      </div>
      {alloc && <AllocationModal pol={pol} mode={alloc} onClose={() => setAlloc(null)} />}
      <ConfirmDialog open={revoke} onClose={() => setRevoke(false)} danger confirmLabel="Revoke policy" title={`Revoke policy #${pol.id}?`}
        onConfirm={() => send(`Revoke policy #${pol.id}`, [{ label: 'Revoke policy and release its allocation', call: call('revokePolicy', [pol.id]) }])}>
        <p style={{ margin: 0 }}>Nobody can execute this policy any more. The remaining allocation of {t(pol.allocation)} returns to your free reserve. A revoked policy cannot be reactivated; you can create a new one.</p>
      </ConfirmDialog>
    </div>
  );
}

function AllocationModal({ pol, mode, onClose }: { pol: PolicyLive; mode: 'add' | 'remove'; onClose: () => void }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const [amt, setAmt] = useState('');
  const stable = pol.stable ?? 'USDC';
  const d = net.tokens[stable].decimals;
  const free = data!.reserves[stable].free;
  const max = mode === 'add' ? free : pol.allocation;
  const v = parseAmount(amt, d);
  const error = amt === '' ? null : v === null ? 'Enter a valid amount' : v === 0n ? 'Enter an amount above zero' : v > max ? (mode === 'add' ? 'More than your free reserve' : 'More than the allocation') : null;
  const go = async () => {
    if (!v || error) return;
    const ok = await send(`${mode === 'add' ? 'Add funds to' : 'Release funds from'} policy #${pol.id}`, [{
      label: `${mode === 'add' ? 'Allocate' : 'Release'} ${fmtTok(v, d, 2)} ${stable}`,
      call: { address: net.deployment.protectionManager as `0x${string}`, abi: protectionManagerAbi, functionName: mode === 'add' ? 'increaseAllocation' : 'decreaseAllocation', args: [pol.id, v] },
    }]);
    if (ok) onClose();
  };
  return (
    <Modal open onClose={onClose} title={mode === 'add' ? `Add funds to policy #${pol.id}` : `Release funds from policy #${pol.id}`}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !v || !!error || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={go}>{busy ? 'Waiting…' : mode === 'add' ? 'Allocate' : 'Release'}</button></>}>
      <div className="stack">
        <AmountField label="Amount" value={amt} onChange={setAmt} symbol={stable} decimals={d} max={max} error={error} disabled={busy}
          hint={mode === 'add' ? <>Moves free reserve into this policy. Free {stable}: {fmtTok(free, d, 2)}. <Link className="link" href="/reserve">Deposit more</Link></> : 'Moves funds back to your free reserve, where you can withdraw them.'} />
        <TxPanel />
      </div>
    </Modal>
  );
}

/* ---------- create / edit ---------- */
function PolicyDrawer({ pos, existing, onClose }: { pos: PositionLive; existing?: PolicyLive; onClose: () => void }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const stable = pos.market.debt;
  const d = net.tokens[stable].decimals;
  const sign = STABLE_SIGN[stable];
  const free = data!.reserves[stable].free;
  const now = data!.blockTime;
  const half = pos.debt / 2n > 0n ? pos.debt / 2n : pos.debt;
  const [f, setF] = useState(() => existing ? {
    // Exact values, never rounded for display: an edit must not silently change a limit.
    trigger: plain(existing.params.trigger, 18), target: plain(existing.params.target, 18),
    maxPer: plain(existing.params.maxPerExecution, d), daily: plain(existing.params.dailyLimit, d),
    cooldown: String(Math.round(existing.params.cooldown / 60)), days: String(Math.max(1, Math.ceil((existing.params.expiry - now) / 86400))), alloc: '',
    tipBps: String(existing.params.tipBps), tipMax: plain(existing.params.tipMax, d), keeperOnly: existing.params.keeperOnly,
  } : {
    trigger: '1.30', target: '1.60', maxPer: plain(half, d), daily: plain(half * 2n, d), cooldown: '60', days: '30',
    alloc: plain(free < pos.debt ? free : pos.debt, d),
    // Small default tip so a third party has a reason to execute if the Hedgora keeper is down.
    // The cap is at least the measured gas cost of one execution (lib/tip.ts), so a tip can cover it.
    tipBps: '10', tipMax: DEFAULT_TIP_MAX_DISPLAY, keeperOnly: false,
  });
  const set = (k: Exclude<keyof typeof f, 'keeperOnly'>) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  const trigger = parseAmount(f.trigger, 18), target = parseAmount(f.target, 18);
  const maxPer = parseAmount(f.maxPer, d), daily = parseAmount(f.daily, d);
  const cooldown = /^\d+$/.test(f.cooldown.trim()) ? Number(f.cooldown) : null;
  const days = /^\d+$/.test(f.days.trim()) ? Number(f.days) : null;
  const alloc = existing ? 0n : f.alloc === '' ? 0n : parseAmount(f.alloc, d);
  const tipBps = /^\d+$/.test(f.tipBps.trim()) ? Number(f.tipBps) : null;
  const tipMax = f.tipMax.trim() === '' ? 0n : parseAmount(f.tipMax, d);
  const e: Partial<Record<keyof typeof f, string>> = {};
  if (trigger === null || trigger <= WAD) e.trigger = 'Must be above 1.00';
  if (target === null || (trigger !== null && target <= trigger)) e.target = 'Must be above the trigger';
  else if (target > MAX_TARGET) e.target = 'At most 10.00';
  if (maxPer === null || maxPer === 0n) e.maxPer = 'Enter an amount above zero';
  if (daily === null || (maxPer !== null && daily < maxPer)) e.daily = 'At least the max per repayment';
  if (cooldown === null || cooldown > 60 * 24 * 30) e.cooldown = 'Whole minutes, up to 30 days';
  if (days === null || days < 1 || days > 3650) e.days = 'Between 1 and 3650 days';
  if (tipBps === null || tipBps > MAX_TIP_BPS) e.tipBps = `Whole basis points, 0 to ${MAX_TIP_BPS}`;
  if (tipMax === null) e.tipMax = 'Enter a valid amount';
  else if (maxPer !== null && tipMax > maxPer) e.tipMax = 'At most the max per repayment';
  const tipWarn = tipMax !== null && tipBps ? tipGasWarning(tipMax) : null;
  if (alloc === null) e.alloc = 'Enter a valid amount';
  else if (alloc > free) e.alloc = `More than your free ${stable} reserve (${fmtTok(free, d, 2)})`;
  const valid = Object.keys(e).length === 0;

  // What the keeper would do at the current price, with these limits (same maths as ProtectionManager._quote).
  let preview: { amount: bigint; tip: bigint; hf: bigint | null } | null = null;
  if (valid && pos.hf !== null && trigger && target && maxPer && daily && pos.hf <= trigger) {
    const maxDebt = (pos.collateralValue * pos.lt) / target;
    const desired = pos.debt > maxDebt ? pos.debt - maxDebt : 0n;
    const allocation = existing ? existing.allocation : alloc!;
    // Spent today stays with the policy when the daily limit is edited.
    const spent = existing ? existing.params.dailyLimit - existing.remainingDaily : 0n;
    const remaining = daily > spent ? daily - spent : 0n;
    const budget = [allocation, maxPer, remaining].reduce((a, b) => (b < a ? b : a));
    const { amount, tip } = splitBudget(desired, pos.debt, budget, tipBps!, tipMax!);
    preview = { amount, tip, hf: hfAfter(pos, -amount) };
  }
  const trigPrice = trigger ? priceAtHf(pos, trigger) : null;

  const submit = async () => {
    if (!valid) return;
    const params = {
      adapter: pos.market.adapter, positionId: pos.positionId, trigger: trigger!, target: target!,
      maxPerExecution: maxPer!, dailyLimit: daily!, cooldown: cooldown! * 60, expiry: BigInt(now + days! * 86400),
      tipBps: tipBps!, tipMax: tipMax!, keeperOnly: f.keeperOnly,
    };
    const pm = net.deployment.protectionManager as `0x${string}`;
    const ok = await send(existing ? `Update policy #${existing.id}` : 'Create protection policy', [existing
      ? { label: 'Update policy limits', call: { address: pm, abi: protectionManagerAbi, functionName: 'updatePolicy', args: [existing.id, params] } }
      : { label: `Create policy${alloc ? ` and allocate ${fmtTok(alloc, d, 2)} ${stable}` : ''}`, call: { address: pm, abi: protectionManagerAbi, functionName: 'createPolicy', args: [params, alloc!] } }]);
    if (ok) onClose();
  };

  return (
    <Drawer open onClose={onClose} title={existing ? `Edit policy #${existing.id}` : 'Create protection policy'} sub={`cirBTC / ${stable} · ${pos.market.label}`}
      footer={<button className="btn btn-primary btn-block" disabled={busy || !valid || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={submit}>{busy ? 'Waiting for the current transaction…' : existing ? 'Update policy' : 'Create policy'}</button>}>
      <div className="stack">
        <Kv items={[
          ['Debt', `${fmtTok(pos.debt, d, 2)} ${stable}`],
          ['Health factor now', <HfValue key="h" hf={pos.hf} trigger={trigger ?? undefined} />],
          ['Free reserve', `${fmtTok(free, d, 2)} ${stable}`],
        ]} />
        <div className="grid-2" style={{ gap: 12 }}>
          <NumField label="Trigger HF" value={f.trigger} onChange={set('trigger')} error={e.trigger} hint={trigPrice ? `Reached at ${sign}${fmtAmt(trigPrice, 0)}` : 'Repay when HF falls to this'} />
          <NumField label="Target HF" value={f.target} onChange={set('target')} error={e.target} hint="Repay up to this HF" />
          <NumField label="Max per repayment" value={f.maxPer} onChange={set('maxPer')} suffix={stable} error={e.maxPer} />
          <NumField label="Daily limit (UTC day)" value={f.daily} onChange={set('daily')} suffix={stable} error={e.daily} />
          <NumField label="Cooldown" value={f.cooldown} onChange={set('cooldown')} suffix="min" error={e.cooldown} hint="Minimum gap between repayments" />
          <NumField label="Expires in" value={f.days} onChange={set('days')} suffix="days" error={e.days} />
          <NumField label="Executor tip" value={f.tipBps} onChange={set('tipBps')} suffix="bps" error={e.tipBps} hint={`0 = no tip · max ${MAX_TIP_BPS} (0.50%)`} />
          <NumField label="Tip cap per repayment" value={f.tipMax} onChange={set('tipMax')} suffix={stable} error={e.tipMax} hint={tipWarn ? <span style={{ color: 'var(--warning)' }}>{tipWarn}</span> : `0 = no tip · measured execution cost ${measuredCostShort()}`} />
        </div>
        <label className="row tiny" style={{ gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={f.keeperOnly} onChange={(ev) => setF((s) => ({ ...s, keeperOnly: ev.target.checked }))} disabled={busy} />
          <span>Keeper-only: only allowlisted keepers may execute this policy. Off by default, so anyone can repay for you if the Hedgora keeper is down.</span>
        </label>
        {!existing && (
          <AmountField label="Allocate from free reserve" value={f.alloc} onChange={set('alloc')} symbol={stable} decimals={d} max={free} error={e.alloc} disabled={busy}
            hint={free === 0n ? <>No free {stable} reserve. <Link className="link" href="/reserve">Deposit first</Link>, or create now and add funds later.</> : 'Executions can only spend this allocation, never more.'} />
        )}
        {valid && (
          <div className="inset stack-sm" aria-label="What you are signing">
            <strong className="tiny">You are signing</strong>
            <Kv items={[
              ['Loan', `${pos.market.label} · ${pos.market.collateral.symbol} / ${stable} · debt ${fmtTok(pos.debt, d, 6)} ${stable}`],
              ['Repays in', `${stable} from this policy's reserve allocation (same asset, no swap)`],
              ['Trigger → target HF', `${plain(trigger!, 18)} → ${plain(target!, 18)}`],
              ['Allocation', existing ? `${fmtTok(existing.allocation, d, 6)} ${stable} (unchanged)` : `${fmtTok(alloc!, d, 6)} ${stable}`],
              ['Max per repayment · per UTC day', `${fmtTok(maxPer!, d, 6)} · ${fmtTok(daily!, d, 6)} ${stable}`],
              ['Cooldown', `${cooldown} min`],
              ['Executor tip', tipText(tipBps!, `${fmtTok(tipMax!, d, 6)} ${stable}`) + (tipBps && tipMax ? ', taken from the allocation and counted in every limit' : '')],
              ['Who can execute', f.keeperOnly ? 'Allowlisted keepers only' : 'Anyone (permissionless)'],
              ['Expires', fmtDate(now + days! * 86400)],
              ['Contract', <a key="pm" className="link" href={explorerAddress(net, net.deployment.protectionManager as string)} target="_blank" rel="noreferrer">ProtectionManager ↗</a>],
            ]} />
          </div>
        )}
        <Notice tone={preview ? 'warning' : 'neutral'} title={preview ? 'HF is already at or below this trigger' : 'Execution'}>
          {preview
            ? <>The next execution would repay {fmtTok(preview.amount, d, 2)} {stable} from the allocation{preview.tip > 0n ? <> plus a {fmtTok(preview.tip, d, 2)} {stable} executor tip</> : null}, moving HF to {fmtHf(preview.hf)}.</>
            : <>When HF reaches the trigger, {f.keeperOnly ? 'an allowlisted keeper' : 'anyone (normally the Hedgora keeper)'} can call executeProtection: the contract repays from this policy&apos;s allocation toward the target, capped by every limit above, and pays any tip only after the repayment is verified. The caller chooses nothing and can never withdraw, borrow or touch other funds.</>}
        </Notice>
        <TxPanel />
      </div>
    </Drawer>
  );
}

