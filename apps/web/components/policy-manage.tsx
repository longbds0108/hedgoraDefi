'use client';

/** Managing one protection policy: its card, the edit drawer and the funds dialog (used by /protect and Home). */
import Link from 'next/link';
import { useState } from 'react';
import { erc20Abi, type Address } from 'viem';
import { AmountField, NumField, TxPanel, fmtDate, fmtTok, hfAfter, amountProblem, parseAmount, plain, priceAtHf } from '@/components/hedgora-ui';
import { ConfirmDialog, Drawer, HealthBar, HfValue, Kv, Modal, Notice, Pair, PolicyBadge } from '@/components/ui';
import { InfoTip } from '@/components/info-tip';
import { IPause, IPlay, IPlus, ITrash } from '@/components/icons';
import { protectionManagerAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, STABLE_SIGN, explorerAddress } from '@/lib/chain';
import { SKIP_TEXT, WAD, readClient, type PolicyLive, type PositionLive } from '@/lib/hedgora';
import { signPermit, type PermitSig } from '@/lib/permit';
import { limitBlocksToday, minTargetFor, policyReach } from '@/lib/repay-floor';
import { DailyLimitNotice, SmallRepayNotice, protectionStatus, usedUpToday } from './loan-view';
import { usePortfolio } from '@/lib/portfolio';
import { fmtAmt, fmtHf } from '@/lib/risk';
import { DEFAULT_TIP_BPS, MIN_TIP_DISPLAY, defaultTipMax, tipGasWarning, tipMaxError, tipText } from '@/lib/tip';
import {
  FUNDS_ALMOST_EMPTY, MIN_MAX_PER_EXECUTION_DISPLAY, assetName, distanceToLiquidationPct, fmtMoney, fundsAlmostEmpty, liquidationPrice, maxFunds, previewLocal, priceAt, repaymentsCovered, maxPerExecutionError, minMaxPerExecution, minRepayBudget } from '@/lib/presets';

const MAX_TARGET = 10n * WAD;
const MAX_TIP_BPS = 50; // ProtectionManager.MAX_TIP_BPS

export const PAUSED_REASON = 'The admin has paused new exposure (new policies, added funds, resumes). Each pause lasts at most 7 days; the admin can pause again. A pause only blocks new exposure; protection, revokes and withdrawals keep working.';

export function PolicyCard({ pol, onEdit }: { pol: PolicyLive; onEdit: () => void }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const [modal, setModal] = useState<'topup' | 'add' | 'remove' | null>(null);
  const [revoke, setRevoke] = useState(false);
  const pos = data!.positions.find((x) => x.market.adapter.toLowerCase() === pol.params.adapter.toLowerCase());
  const stable = pol.stable ?? 'USDC';
  const d = net.tokens[stable].decimals;
  const cash = (x: bigint) => fmtMoney(x, stable, d, 2);
  const pm = net.deployment.protectionManager as `0x${string}`;
  const q = pol.quote;
  const call = (functionName: string, args: readonly unknown[]) => ({ address: pm, abi: protectionManagerAbi, functionName, args });
  const reach = pos ? policyReach(pos, pol.params, pol.allocation, d) : null;
  const pv = reach?.pv ?? null;
  const money = (x: bigint) => (pos ? fmtMoney(x, stable, pos.feedDecimals) : '—');
  const liq = pos ? liquidationPrice(pos.price, pos) : null;
  const asset = assetName(pos?.market.collateral.symbol ?? 'cirBTC');
  const free = data!.reserves[stable].free;

  return (
    <div className="card stack">
      <div className="card-header mb-0">
        <Pair c={{ symbol: pos?.market.collateral.symbol ?? 'cirBTC', color: 'var(--btc)' }} d={{ symbol: stable, color: 'var(--usdc)' }} sub={<span title={`Policy #${pol.id} · version ${pol.version}`}>{pos?.market.label ?? 'Protection'}</span>} />
        <PolicyBadge status={protectionStatus(pos, pol)} />
      </div>
      <dl className="figures is-4">
        <div><dt>Acts if {asset} falls below</dt><dd>{pv && pos ? <>{money(reach?.startPrice ?? priceAt(pos.price, pv.triggerPriceRatio))} <InfoTip term={`HF ${fmtHf(pol.params.trigger)} → ${fmtHf(pol.params.target)}`}>At this price the loan's health factor reaches the trigger, {fmtHf(pol.params.trigger)}. Hedgora then repays enough debt to bring it back to {fmtHf(pol.params.target)}.</InfoTip></> : '—'}</dd></div>
        <div><dt>Protection funds</dt><dd>{cash(pol.allocation)}</dd></div>
        <div><dt>Repayments covered</dt><dd>{pv && pv.repayAtTrigger > 0n ? String(repaymentsCovered(pol.allocation, pv.repayAtTrigger, pv.tipAtTrigger)) : '—'}</dd></div>
        <div><dt>Liquidation price</dt><dd>{liq && pos ? <>{money(liq)}<small>{distanceToLiquidationPct(pos.price, liq)?.toFixed(1)} % lower</small></> : '—'}</dd></div>
      </dl>
      {pos && <HealthBar hf={pos.hf} trigger={pol.params.trigger} target={pol.params.target} />}
      <details className="fold">
        <summary>Limits and history</summary>
        <Kv items={[
          ['Most per repayment', cash(pol.params.maxPerExecution)],
          ['Most per day (UTC)', `${cash(pol.params.dailyLimit)}, ${cash(pol.remainingDaily)} left today`],
          ['Ends', fmtDate(pol.params.expiry)],
          ['Last repayment', pol.lastExecutedAt ? fmtDate(pol.lastExecutedAt) : 'None yet'],
          ['Policy', `#${pol.id}, version ${pol.version}`],
        ]} />
      </details>
      <div className={`quote-line${q?.skip === 'None' ? ' is-ready' : ''}`}>
        <span>{!q ? 'Could not check the loan right now.' : q.skip === 'None'
          ? <>A repayment of <strong>{cash(q.amount)}</strong> can be sent now{pos ? <> (health factor → <HfValue hf={hfAfter(pos, -q.amount)} />)</> : null}.</>
          : SKIP_TEXT[q.skip]}</span>
      </div>
      {pos && !pol.expired && pol.status === 'active' && usedUpToday(pos, pol) && <DailyLimitNotice pos={pos} left={pol.remainingDaily} limit={pol.params.dailyLimit} blockTime={data!.blockTime} action="To be covered before then, raise “Most per day” with Change." />}
      {pos && reach && <SmallRepayNotice reach={reach} pos={pos} trigger={pol.params.trigger} action="Use Change to raise the level it repays up to." />}
      {fundsAlmostEmpty(pol.allocation, d, pol.params) && (
        <Notice tone="warning" role="status" title={FUNDS_ALMOST_EMPTY}>
          <div className="row-wrap justify-between gap-3">
            <span>{cash(pol.allocation)} left: once the fee is taken out, a repayment would be under {MIN_MAX_PER_EXECUTION_DISPLAY}, which the contract refuses unless it clears the whole loan. Top up to keep the protection working.</span>
            <button className="btn btn-primary btn-sm" disabled={busy || data!.paused || readOnly} title={readOnly ? READ_ONLY_REASON : data!.paused ? PAUSED_REASON : undefined} onClick={() => setModal('topup')}>Top up</button>
          </div>
        </Notice>
      )}
      <div className="row-wrap">
        {q?.skip === 'None' && !pol.params.keeperOnly && (
          <button className="btn btn-primary btn-sm" disabled={busy || readOnly}
            title={readOnly ? READ_ONLY_REASON : 'Anyone may send a repayment once the price is reached; you do not have to wait. The fee goes to whoever sends it, here you.'}
            onClick={() => send('Repay now', [{ label: `Repay ${cash(q.amount)} from the protection funds`, call: call('executeProtection', [pol.id, pol.version]) }])}>Repay now</button>
        )}
        <button className="btn btn-secondary btn-sm" disabled={busy || data!.paused || readOnly} title={readOnly ? READ_ONLY_REASON : data!.paused ? PAUSED_REASON : undefined} onClick={() => setModal('topup')}><IPlus size={16} />Top up</button>
        <button className="btn btn-secondary btn-sm" disabled={busy || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={onEdit}>Change</button>
        {pol.status === 'active'
          ? <button className="btn btn-secondary btn-sm" disabled={busy || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={() => send('Pause protection', [{ label: 'Pause protection', call: call('pausePolicy', [pol.id]) }])}><IPause size={16} />Pause</button>
          : <button className="btn btn-secondary btn-sm" disabled={busy || pol.expired || data!.paused || readOnly} title={readOnly ? READ_ONLY_REASON : pol.expired ? 'Ended: change the end date first' : data!.paused ? PAUSED_REASON : undefined}
              onClick={() => send('Resume protection', [{ label: 'Resume protection', call: call('resumePolicy', [pol.id]) }])}><IPlay size={16} />Resume</button>}
        {free > 0n && <button className="btn btn-ghost btn-sm" disabled={busy || data!.paused || readOnly} onClick={() => setModal('add')}>Add from reserve</button>}
        <button className="btn btn-ghost btn-sm" disabled={busy || pol.allocation === 0n || readOnly} title={readOnly ? READ_ONLY_REASON : 'Moves funds back to your Hedgora reserve, where you can withdraw them.'} onClick={() => setModal('remove')}>Move funds back</button>
        <button className="btn btn-danger-outline btn-sm" disabled={busy || readOnly} title={readOnly ? READ_ONLY_REASON : 'Revoke the policy'} onClick={() => setRevoke(true)}><ITrash size={16} />Stop protection and return funds</button>
      </div>
      {modal === 'topup' && <TopUpModal pol={pol} onClose={() => setModal(null)} />}
      {(modal === 'add' || modal === 'remove') && <AllocationModal pol={pol} mode={modal} onClose={() => setModal(null)} />}
      <ConfirmDialog open={revoke} onClose={() => setRevoke(false)} danger confirmLabel="Stop protection" title="Stop protection and return funds?"
        onConfirm={() => send('Stop protection', [{ label: 'Stop protection and return the funds to your reserve', call: call('revokePolicy', [pol.id]) }])}>
        <p className="m-0">Nothing will repay this loan any more. The {cash(pol.allocation)} left returns to your Hedgora reserve, where you can withdraw it. You can protect the loan again later.</p>
      </ConfirmDialog>
    </div>
  );
}

export function AllocationModal({ pol, mode, onClose }: { pol: PolicyLive; mode: 'add' | 'remove'; onClose: () => void }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const [amt, setAmt] = useState('');
  const stable = pol.stable ?? 'USDC';
  const d = net.tokens[stable].decimals;
  const free = data!.reserves[stable].free;
  const max = mode === 'add' ? free : pol.allocation;
  const v = parseAmount(amt, d);
  const error = amt === '' ? null : v === null ? amountProblem(amt, d) : v === 0n ? 'Enter an amount above zero' : v > max ? (mode === 'add' ? 'More than your free reserve' : 'More than the protection funds') : null;
  const go = async () => {
    if (!v || error) return;
    const ok = await send(mode === 'add' ? 'Add protection funds' : 'Move funds back', [{
      label: `${mode === 'add' ? 'Add' : 'Move back'} ${fmtTok(v, d, 2)} ${stable}`,
      call: { address: net.deployment.protectionManager as `0x${string}`, abi: protectionManagerAbi, functionName: mode === 'add' ? 'increaseAllocation' : 'decreaseAllocation', args: [pol.id, v] },
    }]);
    if (ok) onClose();
  };
  return (
    <Modal open onClose={onClose} title={mode === 'add' ? 'Add protection funds from your reserve' : 'Move protection funds back to your reserve'}
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !v || !!error || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={go}>{busy ? 'Waiting…' : mode === 'add' ? 'Add' : 'Move back'}</button></>}>
      <div className="stack">
        <AmountField label="Amount" value={amt} onChange={setAmt} symbol={stable} decimals={d} max={max} shortcuts error={error} disabled={busy}
          hint={mode === 'add' ? <>Moves free reserve into this loan's protection. Free {stable}: {fmtTok(free, d, 2)}. <Link className="link" href="/reserve">Deposit more</Link></> : 'Moves funds back to your free reserve, where you can withdraw them.'} />
        <TxPanel scoped />
      </div>
    </Modal>
  );
}

/* ---------- create / edit ---------- */
export function PolicyDrawer({ pos, existing, onClose }: { pos: PositionLive; existing?: PolicyLive; onClose: () => void }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const stable = pos.market.debt;
  const d = net.tokens[stable].decimals;
  const sign = STABLE_SIGN[stable];
  const free = data!.reserves[stable].free;
  const now = data!.blockTime;
  const floor = minRepayBudget(d);
  const halfDebt = pos.debt / 2n > 0n ? pos.debt / 2n : pos.debt;
  // Default limit: half the debt, never under a 2.00 repayment plus the default tip (minRepayBudget, lib/presets.ts).
  const half = halfDebt < floor ? floor : halfDebt;
  const [f, setF] = useState(() => existing ? {
    // Exact values, never rounded for display: an edit must not silently change a limit.
    trigger: plain(existing.params.trigger, 18), target: plain(existing.params.target, 18),
    maxPer: plain(existing.params.maxPerExecution, d), daily: plain(existing.params.dailyLimit, d),
    cooldown: String(Math.round(existing.params.cooldown / 60)), days: String(Math.max(1, Math.ceil((existing.params.expiry - now) / 86400))), alloc: '',
    tipBps: String(existing.params.tipBps), tipMax: plain(existing.params.tipMax, d), keeperOnly: existing.params.keeperOnly,
  } : {
    trigger: '1.30', target: '1.60', maxPer: plain(half, d), daily: plain(half * 2n, d), cooldown: '60', days: '30',
    alloc: plain(free < pos.debt ? free : pos.debt, d),
    // Small default tip so a third party has a reason to execute if the Hedgora keeper is down: 0.1 %, at least the
    // contract's 0.01 floor (above the measured gas of one execution, lib/tip.ts), at most 1.00.
    tipBps: String(DEFAULT_TIP_BPS), tipMax: plain(defaultTipMax(half), d), keeperOnly: false,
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
  const maxPerErr = maxPerExecutionError(maxPer, d, tipBps !== null && tipMax !== null ? { tipBps, tipMax } : undefined);
  if (maxPerErr) e.maxPer = maxPerErr;
  if (daily === null || (maxPer !== null && daily < maxPer)) e.daily = 'At least the max per repayment';
  if (cooldown === null || cooldown > 60 * 24 * 30) e.cooldown = 'Whole minutes, up to 30 days';
  if (days === null || days < 1 || days > 3650) e.days = 'Between 1 and 3650 days';
  if (tipBps === null || tipBps > MAX_TIP_BPS) e.tipBps = `Whole basis points, 0 to ${MAX_TIP_BPS}`;
  if (tipMax === null) e.tipMax = amountProblem(f.tipMax, d);
  else if (maxPer !== null && tipMax > maxPer) e.tipMax = 'At most the max per repayment';
  else if (tipBps !== null && tipMaxError(tipBps, tipMax)) e.tipMax = tipMaxError(tipBps, tipMax)!;
  const tipWarn = tipMax !== null && tipBps ? tipGasWarning(tipMax) : null;
  if (alloc === null) e.alloc = amountProblem(f.alloc, d);
  else if (alloc > free) e.alloc = `More than your free ${stable} reserve (${fmtTok(free, d, 2)})`;
  const valid = Object.keys(e).length === 0;

  const trigPrice = trigger ? priceAtHf(pos, trigger) : null;
  // The same sizing as the contract, for the levels typed here: a repayment under 2.00 at the trigger is not sent.
  const reach = valid && pos.debt > 0n ? policyReach(pos, { trigger: trigger!, target: target!, maxPerExecution: maxPer!, dailyLimit: daily!, tipBps: tipBps!, tipMax: tipMax! }, existing ? existing.allocation : alloc!, d) : null;
  const better = reach?.tooSmall === 'levels' && trigger ? minTargetFor(pos.debt, pos.hf !== null && pos.hf < trigger ? pos.hf : trigger, d) : null;

  // What happens as soon as these terms are saved: a loan already at the trigger is repaid at once, unless today's limit
  // (what was spent today counts against the new one) leaves too little.
  const reached = trigger !== null && pos.hf !== null && pos.hf <= trigger;
  const running = existing?.status !== 'paused';
  // spentToday can be left over from an earlier day, so it counts only when the contract says nothing is left today.
  const spent = !existing ? 0n : existing.remainingDaily === 0n ? existing.spentToday : existing.params.dailyLimit - existing.remainingDaily;
  const leftToday = daily !== null && daily > spent ? daily - spent : 0n;
  const funds = existing ? existing.allocation : alloc ?? 0n;
  const noneToday = !!reach && limitBlocksToday(pos.debt, { maxPerExecution: maxPer!, dailyLimit: daily!, tipBps: tipBps!, tipMax: tipMax! }, funds, leftToday, d);
  const repaysNow = reach && reached && running && !noneToday
    ? previewLocal(pos, { trigger: trigger!, target: target!, maxPerExecution: maxPer!, dailyLimit: leftToday, tipBps: tipBps!, tipMax: tipMax! }, funds, d).repayAtTrigger : 0n;
  const priceOld = now - pos.priceUpdatedAt > data!.maxOracleAge;
  const asset = assetName(pos.market.collateral.symbol);

  const submit = async () => {
    if (!valid) return;
    const params = {
      adapter: pos.market.adapter, positionId: pos.positionId, trigger: trigger!, target: target!,
      maxPerExecution: maxPer!, dailyLimit: daily!, cooldown: cooldown! * 60, expiry: BigInt(now + days! * 86400),
      tipBps: tipBps!, tipMax: tipMax!, keeperOnly: f.keeperOnly,
    };
    const pm = net.deployment.protectionManager as `0x${string}`;
    const ok = await send(existing ? 'Change protection' : 'Protect this loan', [existing
      ? { label: 'Save the new settings', call: { address: pm, abi: protectionManagerAbi, functionName: 'updatePolicy', args: [existing.id, params] } }
      : { label: `Create policy${alloc ? ` and allocate ${fmtTok(alloc, d, 2)} ${stable}` : ''}`, call: { address: pm, abi: protectionManagerAbi, functionName: 'createPolicy', args: [params, alloc!] } }]);
    if (ok) onClose();
  };

  return (
    <Drawer open onClose={onClose} title={existing ? 'Change protection' : 'Protect this loan'} sub={`${pos.market.collateral.symbol} / ${stable} · ${pos.market.label}`}
      footer={<button className="btn btn-primary btn-block" disabled={busy || !valid || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={submit}>{busy ? 'Waiting for the current transaction…' : existing ? 'Save changes' : 'Protect'}</button>}>
      <div className="stack">
        <Kv items={[
          ['Debt', `${fmtTok(pos.debt, d, 2)} ${stable}`],
          ['Health factor now', <HfValue key="h" hf={pos.hf} trigger={trigger ?? undefined} />],
          ['Free reserve', `${fmtTok(free, d, 2)} ${stable}`],
        ]} />
        <div className="grid-2 gap-3">
          <NumField label="Act at health factor" value={f.trigger} onChange={set('trigger')} error={e.trigger} hint={!trigPrice ? 'A repayment starts here' : reached ? <span className="t-warning">Already reached: {asset} is at {fmtMoney(pos.price, stable, pos.feedDecimals)}</span> : `Reached at ${sign}${fmtAmt(trigPrice, 0)}`} />
          <NumField label="Repay up to health factor" value={f.target} onChange={set('target')} error={e.target} hint="A repayment aims for this" />
          <NumField label="Most per repayment" value={f.maxPer} onChange={set('maxPer')} suffix={stable} error={e.maxPer} hint={`At least ${fmtTok(minRepayBudget(d, tipBps ?? 0, tipMax ?? 0n), d, 2)}: a ${MIN_MAX_PER_EXECUTION_DISPLAY} repayment plus its fee`} />
          <NumField label="Most per day (UTC)" value={f.daily} onChange={set('daily')} suffix={stable} error={e.daily} />
          <NumField label="Wait between repayments" value={f.cooldown} onChange={set('cooldown')} suffix="min" error={e.cooldown} hint="Minimum gap between repayments" />
          <NumField label="Expires in" value={f.days} onChange={set('days')} suffix="days" error={e.days} />
          <NumField label="Fee rate for whoever repays" value={f.tipBps} onChange={set('tipBps')} suffix="bps" error={e.tipBps} hint={`In basis points: 10 is 0.1 %, 0 is no fee, at most 50. The fee is at least ${MIN_TIP_DISPLAY}`} />
          <NumField label="Fee cap per repayment" value={f.tipMax} onChange={set('tipMax')} suffix={stable} error={e.tipMax} hint={tipWarn ? <span className="t-warning">{tipWarn}</span> : 'The fee never goes above this'} />
        </div>
        {repaysNow > 0n && (
          <Notice tone="warning" role="status" title="This starts a repayment right away">
            The health factor is {fmtHf(pos.hf)} now, not above {fmtHf(trigger)}. {priceOld ? 'When the price updates' : 'Once you save'}, about {fmtMoney(repaysNow, stable, d, 2)} of the loan is repaid from the protection funds.
          </Notice>
        )}
        {running && noneToday && <DailyLimitNotice pos={pos} left={leftToday} limit={daily!} blockTime={now} action="To be covered before then, raise “Most per day”." />}
        {reach && trigger && <SmallRepayNotice reach={reach} pos={pos} trigger={trigger}
          action={better !== null ? <button type="button" className="link" onClick={() => set('target')(plain(better, 18))}>Repay up to {fmtHf(better)} instead</button> : undefined} />}
        {reach?.tooSmall === 'funds' && <Notice tone="warning" role="status" title="Funds or limits are too low">They allow a repayment under {MIN_MAX_PER_EXECUTION_DISPLAY}, which the contract does not send. Raise the limits here, or top up the protection funds.</Notice>}
        <label className="check">
          <input type="checkbox" checked={f.keeperOnly} onChange={(ev) => setF((s) => ({ ...s, keeperOnly: ev.target.checked }))} disabled={busy} />
          <span>Only Hedgora's allowlisted bots may repay. Off by default, so anyone can repay for you if Hedgora's bot is down.</span>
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
              ['Repays in', `${stable} from the protection funds (same currency, no swap)`],
              ['Acts at → repays up to health factor', `${plain(trigger!, 18)} → ${plain(target!, 18)}`],
              ['Protection funds', existing ? `${fmtTok(existing.allocation, d, 6)} ${stable} (unchanged)` : `${fmtTok(alloc!, d, 6)} ${stable}`],
              ['Most per repayment · per day (UTC)', `${fmtTok(maxPer!, d, 6)} · ${fmtTok(daily!, d, 6)} ${stable}`],
              ['Wait between repayments', `${cooldown} min`],
              ['Fee for whoever repays', tipText(tipBps!, tipMax!, `${fmtTok(tipMax!, d, 2)} ${stable}`) + (tipBps && tipMax ? ', taken from the protection funds and counted in every limit' : '')],
              ['Who can repay', f.keeperOnly ? 'Hedgora\'s allowlisted bots only' : 'Anyone, once the price is reached'],
              ['Expires', fmtDate(now + days! * 86400)],
              ['Contract', <a key="pm" className="link" href={explorerAddress(net, net.deployment.protectionManager as string)} target="_blank" rel="noreferrer">ProtectionManager&nbsp;↗</a>],
            ]} />
          </div>
        )}
        <TxPanel scoped />
      </div>
    </Drawer>
  );
}


/* ---------- top up from the wallet (permit, or approve when the wallet cannot sign one) ---------- */
export function TopUpModal({ pol, onClose }: { pol: PolicyLive; onClose: () => void }) {
  const { net, address } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const stable = pol.stable ?? 'USDC';
  const d = net.tokens[stable].decimals;
  const token = net.tokens[stable].address as Address;
  const vault = net.deployment.reserveVault as Address;
  const pm = net.deployment.protectionManager as Address;
  const wallet = data!.reserves[stable].wallet;
  const allowance = data!.reserves[stable].allowance;
  const max = maxFunds(wallet, stable);
  const [amt, setAmt] = useState(() => plain(minMaxPerExecution(d) < max || max === 0n ? minMaxPerExecution(d) : max, d));
  const [mode, setMode] = useState<'permit' | 'approve'>('permit');
  const v = parseAmount(amt, d);
  const error = v === null ? amountProblem(amt, d) : v === 0n ? 'Enter an amount above zero' : v > wallet ? `Your wallet holds ${fmtTok(wallet, d, 2)} ${stable}` : v > max ? 'Leave 0.10 USDC for network fees' : null;
  const need = v !== null && allowance < v;
  const go = async () => {
    if (!v || error || !address) return;
    const label = `Add ${fmtTok(v, d, 2)} ${stable} to the protection funds`;
    let ok: boolean;
    if (!need) ok = await send('Top up', [{ label, call: { address: pm, abi: protectionManagerAbi, functionName: 'topUpPolicy', args: [pol.id, v] } }]);
    else if (mode === 'permit') {
      let sig: PermitSig | null = null;
      ok = await send('Top up', [
        { label: `Allow Hedgora to take ${fmtTok(v, d, 2)} ${stable} (a signature, no fee)`, sign: async (w) => { sig = await signPermit(readClient(net), w, net.chainId, { token, owner: address as Address, spender: vault, value: v, now: Math.floor(Date.now() / 1000) }); } },
        { label, call: () => ({ address: pm, abi: protectionManagerAbi, functionName: 'topUpPolicyWithPermit', args: [pol.id, v, sig!.deadline, sig!.v, sig!.r, sig!.s] }) },
      ]);
    } else {
      ok = await send('Top up', [
        { label: `Approve ${fmtTok(v, d, 2)} ${stable}`, call: { address: token, abi: erc20Abi, functionName: 'approve', args: [vault, v] } },
        { label, call: { address: pm, abi: protectionManagerAbi, functionName: 'topUpPolicy', args: [pol.id, v] } },
      ]);
    }
    if (ok) onClose();
  };
  const paused = data!.paused;
  return (
    <Modal open onClose={onClose} title="Top up protection funds"
      footer={<><button className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !!error || readOnly || paused} title={readOnly ? READ_ONLY_REASON : paused ? PAUSED_REASON : undefined} onClick={go}>{busy ? 'Waiting…' : need ? 'Approve & top up' : 'Top up'}</button></>}>
      <div className="stack">
        <AmountField label="Amount" value={amt} onChange={setAmt} symbol={stable} decimals={d} max={max} shortcuts error={error} disabled={busy}
          hint={<>From your wallet ({fmtTok(wallet, d, 2)} {stable}). Funds left now: {fmtTok(pol.allocation, d, 2)} {stable}.</>} />
        {need && (
          <label className="check">
            <input type="checkbox" checked={mode === 'approve'} onChange={(ev) => setMode(ev.target.checked ? 'approve' : 'permit')} />
            <span>Approve with a transaction instead of a signature</span>
          </label>
        )}
        <TxPanel scoped />
      </div>
    </Modal>
  );
}
