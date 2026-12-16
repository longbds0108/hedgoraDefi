'use client';

/**
 * "Protect this loan": pick a loan, a preset and an amount; one button signs and protects.
 * Every price on this page comes from ProtectionManager.previewPolicy (BigInt ratios times the feed price).
 */
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { erc20Abi, type Address } from 'viem';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { AmountField, BlockStamp, LiveData, NumField, TxPanel, fmtDate, fmtTok, parseAmount, plain } from '@/components/hedgora-ui';
import { HfValue, Notice, Pair, PolicyBadge, Stepper } from '@/components/ui';
import { InfoTip } from '@/components/info-tip';
import { PolicyCard, PolicyDrawer } from '@/components/policy-manage';
import { TestLoan } from '@/components/test-loan';
import { protectionManagerAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, explorerAddress } from '@/lib/chain';
import { explainError, readClient, type PositionLive } from '@/lib/hedgora';
import { fundingPlan, maxProtectionFunds, type FundingStep } from '@/lib/funding';
import { signPermit, type PermitSig } from '@/lib/permit';
import { usePortfolio } from '@/lib/portfolio';
import { fmtHf } from '@/lib/risk';
import { MAX_TIP_BPS_CONTRACT, MIN_TIP_6DP } from '@/lib/tip';
import {
  ADVANCED_FIELDS, DEFAULT_PRESET, MIN_MAX_PER_EXECUTION_DISPLAY, editedFields, presetSwitchAction, PRESETS, PRESET_NOTE, WAD, assetName, coversFallTo, defaultTerms, distanceToLiquidationPct, fmtMoney,
  liquidationPrice, maxFunds, maxPerExecutionError, minRepayBudget, openTerms, priceAt, suggestedFunds, type PresetKey, type Terms,
} from '@/lib/presets';

const MAX_TARGET = 10n * WAD;
const KEYS: PresetKey[] = ['safe', 'balanced', 'minimal'];

export default function ProtectPage() {
  return (
    <div className="page-container">
      <PageHeader title="Protect this loan" sub="Set aside a little of the borrowed stablecoin. If BTC falls, it repays part of the loan before the loan can be liquidated."
        actions={<BlockStamp />} />
      <SourceGate what="your loans" live={<LiveData what="your loans"><ProtectLive /></LiveData>} />
    </div>
  );
}

function ProtectLive() {
  const { data } = usePortfolio();
  const loans = data!.positions.filter((p) => p.debt > 0n);
  const [key, setKey] = useState<string | null>(null);
  const [justProtected, setJustProtected] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const k = q.get('loan') ?? q.get('create');
    if (k) setKey(k);
  }, []);
  const pos = loans.find((p) => p.market.key === key) ?? loans.find((p) => p.livePolicyId === 0n) ?? loans[0];

  if (!pos) return <TestLoan onReady={(k) => setKey(k)} />;
  const policy = pos.livePolicyId > 0n ? data!.policies.find((p) => p.id === pos.livePolicyId) : undefined;

  return (
    <div className="stack">
      {loans.length > 1 && (
        <div role="radiogroup" aria-label="Loan to protect" className="grid-3 gap-3">
          {loans.map((p) => (
            <button key={p.market.key} type="button" role="radio" aria-checked={p === pos} aria-pressed={p === pos} className="option-card" onClick={() => setKey(p.market.key)}>
              <span className="between gap-2">
                <strong>{assetName(p.market.collateral.symbol)} / {p.market.debt}</strong>
                <PolicyBadge status={p.livePolicyId > 0n ? 'active' : 'none'} />
              </span>
              <span className="tiny muted">{p.market.label} · owes {fmtMoney(p.debt, p.market.debt, 6, 2)}</span>
            </button>
          ))}
        </div>
      )}
      {policy ? (
        <div className="stack">
          {justProtected === pos.market.key ? (
            <Notice tone="info" role="status" title="Protected">
              Your loan is protected. <Link className="link" href="/home">See it on Home</Link>.
            </Notice>
          ) : (
            <Notice tone="neutral" title="This loan is already protected">Change the protection, add funds, or stop it below.</Notice>
          )}
          <PolicyCard pol={policy} onEdit={() => setEditing(true)} />
          {editing && <PolicyDrawer key={`e-${policy.id}`} pos={pos} existing={policy} onClose={() => setEditing(false)} />}
        </div>
      ) : (
        <ProtectForm key={pos.market.key} pos={pos} onProtected={() => setJustProtected(pos.market.key)} />
      )}
    </div>
  );
}

/* ---------- the form ---------- */
type Field = 'trigger' | 'target' | 'maxPer' | 'daily' | 'cooldown' | 'days' | 'tipBps' | 'tipMax';
interface OnChainPreview { triggerPriceRatio: bigint; liquidationPriceRatio: bigint; liquidationPriceRatioAfter: bigint; repayAtTrigger: bigint; tipAtTrigger: bigint; hfAfter: bigint; skipAtTrigger: number }
/** ProtectionManager.Skip.RepayTooSmall (v4): a repayment under 2 units that would not clear the loan is refused. */
const SKIP_REPAY_TOO_SMALL = 11;
const FIELD_LABEL: Record<Field, string> = {
  trigger: 'Act at health factor', target: 'Repay up to health factor', maxPer: 'Most per repayment', daily: 'Most per day',
  cooldown: 'Wait between repayments', days: 'Ends in', tipBps: 'Fee rate', tipMax: 'Fee cap',
};

function ProtectForm({ pos, onProtected }: { pos: PositionLive; onProtected: () => void }) {
  const { net, address } = useApp();
  const { data, send, busy, readOnly, run } = usePortfolio();
  const stable = pos.market.debt;
  const d = net.tokens[stable].decimals;
  const token = net.tokens[stable].address as Address;
  const pm = net.deployment.protectionManager as Address;
  const vault = net.deployment.reserveVault as Address;
  const wallet = data!.reserves[stable].wallet;
  const allowance = data!.reserves[stable].allowance;
  const free = data!.reserves[stable].free;
  const money = (x: bigint, dp = 0) => fmtMoney(x, stable, pos.feedDecimals, dp);
  const cash = (x: bigint) => fmtMoney(x, stable, d, 2);
  const asset = assetName(pos.market.collateral.symbol);

  const [preset, setPreset] = useState<PresetKey>(DEFAULT_PRESET);
  const [fundsStr, setFundsStr] = useState<string | null>(null);
  const [over, setOver] = useState<Partial<Record<Field, string>>>({});
  const [mode, setMode] = useState<'permit' | 'approve'>('permit');
  const [useReserve, setUseReserve] = useState(true);
  const [pendingPreset, setPendingPreset] = useState<PresetKey | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<Record<PresetKey, OnChainPreview> | null>(null);
  const [funded, setFunded] = useState<Record<PresetKey, OnChainPreview | null> | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);

  const base = (t: Terms, cooldown: number, days: number) => ({
    adapter: pos.market.adapter, positionId: pos.positionId, trigger: t.trigger, target: t.target,
    maxPerExecution: t.maxPerExecution, dailyLimit: t.dailyLimit, cooldown, expiry: BigInt(data!.blockTime + days * 86400),
    tipBps: t.tipBps, tipMax: t.tipMax, keeperOnly: false,
  });
  const preview = async (t: Terms, alloc: bigint): Promise<OnChainPreview> => {
    const r = await readClient(net).readContract({ address: pm, abi: protectionManagerAbi, functionName: 'previewPolicy', args: [base(t, 60, 90), alloc] });
    return r as unknown as OnChainPreview;
  };

  // 1. What each preset would repay with no budget limit: sets the suggested funds and the trigger prices.
  useEffect(() => {
    let live = true;
    Promise.all(KEYS.map((k) => preview(openTerms(PRESETS[k], d), 10n ** BigInt(d + 12))))
      .then((rs) => { if (live) { setOpen(Object.fromEntries(KEYS.map((k, i) => [k, rs[i]])) as Record<PresetKey, OnChainPreview>); setReadErr(null); } })
      .catch((e) => { if (live) setReadErr(explainError(e)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos.debt, pos.collateralValue, data!.block]);

  const repayOpen = open?.[preset].repayAtTrigger ?? 0n;
  const suggestion = open ? suggestedFunds(repayOpen + open[preset].tipAtTrigger, d) : null;
  const fundsText = fundsStr ?? (suggestion !== null ? plain(suggestion, d) : '');
  const funds = parseAmount(fundsText, d);
  const maxFromWallet = maxFunds(wallet, stable);
  // Funds come from the free reserve first (when the option is on), then from the wallet (lib/funding.ts).
  const plan = funds !== null && funds > 0n ? fundingPlan({ funds, free, useReserve, allowance, mode }) : null;
  const maxTotal = maxProtectionFunds(maxFromWallet, free, useReserve);
  const fromReserveMax = useReserve ? free : 0n;

  // 2. Terms: the preset's defaults for these funds, then anything changed under Advanced.
  const defaults = open && funds !== null ? defaultTerms(PRESETS[preset], repayOpen, funds, d) : null;
  const val = (k: Field, fallback: string) => over[k] ?? fallback;
  const f = {
    trigger: val('trigger', plain(PRESETS[preset].trigger, 18)), target: val('target', plain(PRESETS[preset].target, 18)),
    maxPer: val('maxPer', defaults ? plain(defaults.maxPerExecution, d) : ''), daily: val('daily', defaults ? plain(defaults.dailyLimit, d) : ''),
    cooldown: val('cooldown', String(defaults?.cooldown ?? 60)), days: val('days', String(defaults?.expiryDays ?? 90)),
    tipBps: val('tipBps', String(defaults?.tipBps ?? 10)), tipMax: val('tipMax', defaults ? plain(defaults.tipMax, d) : ''),
  };
  const trigger = parseAmount(f.trigger, 18), target = parseAmount(f.target, 18);
  const maxPer = parseAmount(f.maxPer, d), daily = parseAmount(f.daily, d), tipMax = parseAmount(f.tipMax, d);
  const cooldown = /^\d+$/.test(f.cooldown.trim()) ? Number(f.cooldown) : null;
  const days = /^\d+$/.test(f.days.trim()) ? Number(f.days) : null;
  const tipBps = /^\d+$/.test(f.tipBps.trim()) ? Number(f.tipBps) : null;

  const e: Partial<Record<Field | 'funds', string>> = {};
  if (funds === null) e.funds = 'Enter an amount, for example 4.00';
  else if (funds < minRepayBudget(d)) e.funds = `At least ${fmtTok(minRepayBudget(d), d, 2)} ${stable}: one ${MIN_MAX_PER_EXECUTION_DISPLAY} repayment plus its fee, the least the contract acts on.`;
  else if (plan && plan.fromWallet > wallet) e.funds = fromReserveMax > 0n ? `Your reserve has ${cash(fromReserveMax)} and your wallet ${cash(wallet)}.` : `Your wallet holds ${cash(wallet)}.`;
  else if (plan && stable === 'USDC' && plan.fromWallet > maxFromWallet) e.funds = `Leave ${cash(10n ** BigInt(d - 1))} in the wallet for network fees (USDC pays gas on Arc).`;
  if (trigger === null || trigger <= WAD) e.trigger = 'Above 1.00';
  if (target === null || (trigger !== null && target <= trigger)) e.target = 'Above the level that triggers it';
  else if (target > MAX_TARGET) e.target = 'At most 10.00';
  const mpe = maxPerExecutionError(maxPer, d, tipBps !== null && tipMax !== null ? { tipBps, tipMax } : undefined);
  if (mpe) e.maxPer = mpe;
  else if (funds !== null && maxPer !== null && maxPer > funds && over.maxPer) e.maxPer = 'At most the protection funds';
  if (daily === null || (maxPer !== null && daily < maxPer)) e.daily = 'At least the most per repayment';
  if (cooldown === null || cooldown > 30 * 86400) e.cooldown = 'Whole seconds, up to 30 days';
  if (days === null || days < 1 || days > 3650) e.days = 'Between 1 and 3650 days';
  if (tipBps === null || tipBps > MAX_TIP_BPS_CONTRACT) e.tipBps = `Whole basis points, 0 to ${MAX_TIP_BPS_CONTRACT}`;
  if (tipMax === null) e.tipMax = 'Enter an amount';
  else if (tipBps && tipMax < MIN_TIP_6DP) e.tipMax = 'At least 0.01 when there is a fee';
  else if (maxPer !== null && tipMax > maxPer) e.tipMax = 'At most the most per repayment';
  const valid = Object.keys(e).length === 0 && !!open;
  const terms: Terms | null = valid ? { trigger: trigger!, target: target!, maxPerExecution: maxPer!, dailyLimit: daily!, tipBps: tipBps!, tipMax: tipMax! } : null;
  const termsKey = terms ? `${terms.trigger}-${terms.target}-${terms.maxPerExecution}-${terms.dailyLimit}-${terms.tipBps}-${terms.tipMax}-${funds}` : '';

  // 3. With the real funds and terms: what each preset card and the summary show (debounced, one multicall).
  useEffect(() => {
    if (!open || funds === null || funds <= 0n) { setFunded(null); return; }
    let live = true;
    const t = setTimeout(() => {
      Promise.all(KEYS.map((k) => {
        const tk = k === preset ? terms : defaultTerms(PRESETS[k], open[k].repayAtTrigger, funds, d);
        return tk ? preview(tk, funds).catch(() => null) : Promise.resolve(null);
      })).then((rs) => { if (live) setFunded(Object.fromEntries(KEYS.map((k, i) => [k, rs[i]])) as Record<PresetKey, OnChainPreview | null>); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, termsKey, preset, funds === null ? '' : funds.toString(), data!.block]);

  const sel = funded?.[preset] ?? null;
  // v4 refuses a first repayment under 2.00 that would not clear the loan: say so instead of showing a 0.00 repayment.
  // `open` uses the preset's own levels; once the levels are edited under Advanced only the funded preview counts.
  const customLevels = !!(over.trigger || over.target);
  const tooSmallAnyFunds = !customLevels && open?.[preset].skipAtTrigger === SKIP_REPAY_TOO_SMALL;
  const tooSmallTheseFunds = !tooSmallAnyFunds && sel?.skipAtTrigger === SKIP_REPAY_TOO_SMALL;
  const tooSmall = tooSmallAnyFunds || tooSmallTheseFunds;
  const allPresetsTooSmall = !!open && KEYS.every((k) => open[k].skipAtTrigger === SKIP_REPAY_TOO_SMALL);
  const priceAge = data!.blockTime - pos.priceUpdatedAt;
  const priceStale = pos.priceUpdatedAt > 0 && priceAge > data!.maxOracleAge;
  const liqNow = liquidationPrice(pos.price, pos);
  const cover = terms && funds ? coversFallTo(pos.price, pos, funds, terms) : null;
  const needApproval = !!plan && (plan.steps.includes('permit') || plan.steps.includes('approve'));
  const permitFailed = mode === 'permit' && !!run?.done && !run.ok && run.steps[0]?.state === 'failed' && plan?.steps[0] === 'permit' && !/rejected|denied/i.test(run.steps[0]?.error ?? '');
  const edited = editedFields(over);

  const submit = async () => {
    if (!terms || funds === null || !address || !plan || !plan.prompts) return;
    const params = base(terms, cooldown!, days!);
    const { fromReserve, fromWallet, steps } = plan;
    let sig: PermitSig | null = null;
    const n = steps.length;
    const label = (i: number, text: string) => (n > 1 ? `Step ${i + 1} of ${n}: ${text}` : text);
    const defs = steps.map((step: FundingStep, i) => {
      switch (step) {
        case 'createFromReserve':
          return { label: label(i, `protect this loan with ${cash(fromReserve)} from your reserve`), call: { address: pm, abi: protectionManagerAbi, functionName: 'createPolicy', args: [params, fromReserve] } as const };
        case 'permit':
          return { label: label(i, `allow Hedgora to take ${cash(fromWallet)} from your wallet (a signature, no fee)`), sign: async (w: Parameters<typeof signPermit>[1]) => { sig = await signPermit(readClient(net), w, net.chainId, { token, owner: address as Address, spender: vault, value: fromWallet, now: Math.floor(Date.now() / 1000) }); } };
        case 'approve':
          return { label: label(i, `approve ${cash(fromWallet)}`), call: { address: token, abi: erc20Abi, functionName: 'approve', args: [vault, fromWallet] } as const };
        case 'createWithDepositPermit':
          return { label: label(i, `protect this loan with ${cash(fromWallet)} from your wallet`), call: () => ({ address: pm, abi: protectionManagerAbi, functionName: 'createPolicyWithDepositPermit', args: [params, fromWallet, sig!.deadline, sig!.v, sig!.r, sig!.s] } as const) };
        case 'createWithDeposit':
          return { label: label(i, `protect this loan with ${cash(fromWallet)} from your wallet`), call: { address: pm, abi: protectionManagerAbi, functionName: 'createPolicyWithDeposit', args: [params, fromWallet] } as const };
        case 'addFromReserve':
          // the policy id is known only once the previous step is mined: read the loan's live policy then
          return { label: label(i, `add ${cash(fromReserve)} from your reserve`), call: async () => {
            const id = await readClient(net).readContract({ address: pm, abi: protectionManagerAbi, functionName: 'livePolicyOf', args: [params.adapter, params.positionId] });
            if (id === 0n) throw new Error('The new protection was not found on chain yet. Add the reserve funds from Home.');
            return { address: pm, abi: protectionManagerAbi, functionName: 'increaseAllocation', args: [id, fromReserve] } as const;
          } };
      }
    });
    const ok = await send(needApproval ? 'Approve & protect' : 'Protect', defs);
    if (ok) onProtected();
  };

  /** A preset click: switch at once, or ask first when it would reset edits under Advanced. */
  const choosePreset = (k: PresetKey) => {
    const action = presetSwitchAction(preset, k, edited);
    if (action === 'switch') { setPreset(k); setPendingPreset(null); }
    else if (action === 'confirm') setPendingPreset(k);
  };
  useEffect(() => { if (pendingPreset) confirmRef.current?.focus(); }, [pendingPreset]);
  const usePresetValues = () => { if (pendingPreset) setPreset(pendingPreset); setOver({}); setPendingPreset(null); };
  const presetValue: Record<Field, string> = {
    trigger: fmtHf(PRESETS[preset].trigger), target: fmtHf(PRESETS[preset].target),
    maxPer: defaults ? plain(defaults.maxPerExecution, d) : '', daily: defaults ? plain(defaults.dailyLimit, d) : '',
    cooldown: String(defaults?.cooldown ?? 60), days: String(defaults?.expiryDays ?? 90), tipBps: String(defaults?.tipBps ?? 10), tipMax: defaults ? plain(defaults.tipMax, d) : '',
  };
  /** Field hint: marks a field changed from the preset, with the preset's value. */
  const hint = (k: Field, base?: string) => (over[k] !== undefined ? `${base ? `${base} · ` : ''}Edited (preset: ${presetValue[k] || '—'})` : base);
  const PROMPT_WORDS: Record<FundingStep, string> = {
    permit: 'a free signature', approve: 'an approval', createFromReserve: 'protect', createWithDeposit: 'protect', createWithDepositPermit: 'protect', addFromReserve: 'add the reserve part',
  };

  const blocked = readOnly ? READ_ONLY_REASON : data!.paused ? 'New protection is paused by the admin for now. Each pause lasts at most 7 days; existing protection keeps working.'
    : tooSmall ? `The first repayment would be under ${MIN_MAX_PER_EXECUTION_DISPLAY} ${stable}; see the note above.` : null;
  const setO = (k: Field) => (v: string) => setOver((o) => ({ ...o, [k]: v }));

  const waitReason = blocked ?? (!open ? 'Reading the loan…' : !terms ? 'Fix the highlighted fields to protect this loan.' : !sel ? 'Waiting for the preview of these terms…' : null);

  return (
    <div className="stack">
      <Stepper label="Protect this loan" current={1 + (terms && sel ? 1 : 0)} steps={[
        { label: 'Choose the loan', sub: pos.market.label },
        { label: 'Set the protection', sub: `${PRESETS[preset].name} preset${edited.length ? ', changed under Advanced' : ''}` },
        { label: 'Fund and sign', sub: 'A signature or an approval, then one transaction' },
      ]} />
    <div className="grid-2-1 items-start">
      <div className="stack">
        <div className="card stack-sm">
          <div className="between">
            <Pair c={{ symbol: pos.market.collateral.symbol, color: 'var(--btc)' }} d={{ symbol: stable, color: 'var(--usdc)' }} sub={pos.market.label} />
            <PolicyBadge status="none" />
          </div>
          <p className="m-0">
            You owe <strong>{cash(pos.debt)}</strong>. {asset} is at <strong>{money(pos.price)}</strong>; the loan can be liquidated if it falls to <strong>{liqNow ? money(liqNow) : '—'}</strong>
            {liqNow ? <> ({distanceToLiquidationPct(pos.price, liqNow)?.toFixed(1)} % lower)</> : null}.
          </p>
          <span className="tiny muted">Health factor <HfValue hf={pos.hf} /> <InfoTip term="Health factor">Collateral value × liquidation threshold ÷ debt. Below 1.00 the loan can be liquidated; higher is safer.</InfoTip></span>
          {priceStale && (
            <Notice tone="warning" title="The price is out of date">
              The {asset} price was last updated {fmtDate(pos.priceUpdatedAt)}, longer ago than the {Math.round(data!.maxOracleAge / 60)}-minute limit. You can set up protection now, but no repayment can be sent until the price is updated.
            </Notice>
          )}
        </div>

        <div className="card stack-sm">
          <div className="card-title">How early should it act? <InfoTip term="HF 1.30 → 1.60">Each preset names two health factors: the level that starts a repayment, and the level the repayment brings the loan back up to.</InfoTip></div>
          {readErr && <Notice tone="danger" role="alert" title="Could not preview this loan">{readErr}</Notice>}
          <div role="radiogroup" aria-label="Preset" className="grid-3 gap-3">
            {KEYS.map((k) => {
              const p = PRESETS[k];
              const o = open?.[k];
              const fp = funded?.[k];
              const trig = o ? priceAt(pos.price, o.triggerPriceRatio) : null;
              const after = fp ?? o;
              return (
                <button key={k} type="button" role="radio" aria-checked={preset === k} aria-pressed={preset === k} className="option-card"
                  onClick={() => choosePreset(k)}>
                  <span className="between"><strong>{p.name}</strong>{k === DEFAULT_PRESET && <span className="badge badge-accent">Default</span>}</span>
                  <span className="tiny muted">{p.line}</span>
                  {pos.hf !== null && pos.hf <= p.trigger
                    ? <span>Acts now: {asset} is already below <strong className="num">{trig !== null ? money(trig) : '…'}</strong></span>
                    : <span>Acts if {asset} falls below <strong className="num">{trig !== null ? money(trig) : '…'}</strong></span>}
                  {o?.skipAtTrigger === SKIP_REPAY_TOO_SMALL
                    ? <span className="t-warning">Too small for this loan: the first repayment would be under {MIN_MAX_PER_EXECUTION_DISPLAY} {stable}</span>
                    : <span>Moves your liquidation price to <strong className="num">{after ? money(priceAt(pos.price, after.liquidationPriceRatioAfter)) : '…'}</strong></span>}
                  <span className="tiny muted">HF {fmtHf(p.trigger)} → {fmtHf(p.target)}</span>
                </button>
              );
            })}
          </div>
          {pendingPreset && (
            <Notice tone="warning" role="alert" title={`Switching to ${PRESETS[pendingPreset].name} resets your Advanced changes`}>
              <span className="tiny">Changed: {edited.map((k) => FIELD_LABEL[k]).join(', ')}.</span>
              <div className="row-wrap gap-2 mt-2">
                <button ref={confirmRef} type="button" className="btn btn-secondary btn-sm" onClick={() => setPendingPreset(null)}>Keep my changes</button>
                <button type="button" className="btn btn-primary btn-sm" onClick={usePresetValues}>Use preset values</button>
              </div>
            </Notice>
          )}
          <p className="tiny muted m-0">{PRESET_NOTE}</p>
        </div>

        <div className="card stack-sm">
          <AmountField label="Protection funds" value={fundsText} onChange={setFundsStr} symbol={stable} decimals={d} max={maxTotal} error={e.funds ?? null} disabled={busy}
            hint={<>
              {suggestion !== null && <>Suggested {cash(suggestion)}: {suggestion === minRepayBudget(d) ? <>one {MIN_MAX_PER_EXECUTION_DISPLAY} repayment plus its fee, the least the contract acts on</> : 'two repayments'}. </>}
              {cover ? <>Covers a fall to about <strong>{money(cover)}</strong>. </> : null}
              Wallet: {cash(wallet)}{free > 0n ? <>, reserve: {cash(free)}</> : null}.{stable === 'USDC' ? ' Max keeps 0.10 in the wallet for network fees.' : ''}
            </>} />
          {free > 0n && (
            <label className="row small gap-2">
              <input type="checkbox" checked={useReserve} onChange={(ev) => setUseReserve(ev.target.checked)} disabled={busy} />
              <span>Use {cash(free)} already in your reserve</span>
            </label>
          )}
          {wallet === 0n && free === 0n && <Notice tone="warning" title={`No ${stable} in this wallet`}>Get test {stable} from the <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">{net.funding.label} ↗</a>, then come back.</Notice>}

          <details className="inset">
            <summary className="cursor-pointer">Advanced{edited.length ? ` · ${edited.length} changed` : ''}</summary>
            <div className="grid-2 gap-3 mt-3">
              <NumField label="Act at health factor" value={f.trigger} onChange={setO('trigger')} error={e.trigger} hint={hint('trigger', 'Trigger HF')} />
              <NumField label="Repay up to health factor" value={f.target} onChange={setO('target')} error={e.target} hint={hint('target', 'Target HF')} />
              <NumField label="Most per repayment" value={f.maxPer} onChange={setO('maxPer')} suffix={stable} error={e.maxPer} hint={hint('maxPer', `At least ${fmtTok(minRepayBudget(d, tipBps ?? 0, tipMax ?? 0n), d, 2)}: a ${MIN_MAX_PER_EXECUTION_DISPLAY} repayment plus its fee`)} />
              <NumField label="Most per day (UTC)" value={f.daily} onChange={setO('daily')} suffix={stable} error={e.daily} hint={hint('daily')} />
              <NumField label="Wait between repayments" value={f.cooldown} onChange={setO('cooldown')} suffix="s" error={e.cooldown} hint={hint('cooldown')} />
              <NumField label="Ends in" value={f.days} onChange={setO('days')} suffix="days" error={e.days} hint={hint('days')} />
              <NumField label="Fee rate for whoever repays" value={f.tipBps} onChange={setO('tipBps')} suffix="bps" error={e.tipBps} hint={hint('tipBps', '10 bps = 0.1 %')} />
              <NumField label="Fee cap per repayment" value={f.tipMax} onChange={setO('tipMax')} suffix={stable} error={e.tipMax} hint={hint('tipMax')} />
            </div>
            {edited.length > 0 && (
              <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={() => setOver({})}>Reset to preset</button>
            )}
            {needApproval && (
              <label className="row tiny gap-2 mt-3">
                <input type="checkbox" checked={mode === 'approve'} onChange={(ev) => setMode(ev.target.checked ? 'approve' : 'permit')} />
                <span>Approve with a transaction instead of a signature (for wallets that cannot sign permits)</span>
              </label>
            )}
          </details>
        </div>
      </div>

      <div className="card stack sticky-panel">
        <div className="card-title">What you are signing</div>
        {tooSmall && (
          <Notice tone="warning" role="alert" title={`First repayment under ${MIN_MAX_PER_EXECUTION_DISPLAY} ${stable}`}>
            {tooSmallAnyFunds
              ? <>At this level the loan would need less than {MIN_MAX_PER_EXECUTION_DISPLAY} {stable} back. The contract refuses repayments that small unless they clear the whole loan, so this protection would not act at that price. {allPresetsTooSmall
                ? <>This loan is too small for every preset: raise &ldquo;Repay up to health factor&rdquo; under Advanced so each repayment is larger, or borrow more first.</>
                : <>Choose a level that acts later, or raise &ldquo;Repay up to health factor&rdquo; under Advanced.</>}</>
              : <>With these levels, funds and limits the first repayment would be under {MIN_MAX_PER_EXECUTION_DISPLAY} {stable}, which the contract refuses unless it clears the whole loan. Raise &ldquo;Repay up to health factor&rdquo;, the protection funds or &ldquo;Most per repayment&rdquo; under Advanced.</>}
          </Notice>
        )}
        {tooSmall ? null : terms && funds !== null && sel ? (
          <ul className="stack-sm list-indent">
            <li>{plan && plan.fromReserve > 0n && plan.fromWallet > 0n
              ? <><strong>{cash(funds)}</strong> is set aside for this loan only: <strong>{cash(plan.fromReserve)}</strong> from your Hedgora reserve and <strong>{cash(plan.fromWallet)}</strong> from your wallet.</>
              : plan && plan.fromReserve > 0n
                ? <><strong>{cash(funds)}</strong> from your Hedgora reserve is set aside for this loan only. Nothing leaves your wallet.</>
                : <><strong>{cash(funds)}</strong> leaves your wallet and is set aside for this loan only.</>}</li>
            <li>{pos.hf !== null && pos.hf <= terms.trigger ? <>{asset} is already below <strong>{money(priceAt(pos.price, (funded?.[preset] ?? open![preset]).triggerPriceRatio))}</strong>, so right after you protect it</> : <>If {asset} falls below <strong>{money(priceAt(pos.price, (funded?.[preset] ?? open![preset]).triggerPriceRatio))}</strong></>}, about <strong>{cash(sel.repayAtTrigger)}</strong> of the loan is repaid from it, moving your liquidation price from {money(priceAt(pos.price, sel.liquidationPriceRatio))} to <strong>{money(priceAt(pos.price, sel.liquidationPriceRatioAfter))}</strong>.</li>
            <li>At most {cash(terms.maxPerExecution)} per repayment and {cash(terms.dailyLimit)} per day. Whoever sends a repayment receives a fee of at most {cash(terms.tipMax)} from these funds{sel.tipAtTrigger ? <> (about {cash(sel.tipAtTrigger)} at that price)</> : null}.</li>
            <li>Anyone may send a repayment once the price is reached, so it does not depend on Hedgora&apos;s own bot. Nothing else can be done with the funds.</li>
            <li>Stop protection at any time and get the unused funds back. It ends on {fmtDate(data!.blockTime + days! * 86400)}.</li>
          </ul>
        ) : (
          <p className="muted m-0">{readErr ? 'The preview is unavailable.' : !open ? 'Reading the loan…' : 'Fix the highlighted field to see the summary.'}</p>
        )}
        <button className="btn btn-primary btn-block" disabled={busy || !terms || !sel || !!blocked} title={waitReason ?? undefined} onClick={submit}>
          {busy ? 'Waiting for your wallet…' : needApproval ? 'Approve & protect' : 'Protect'}
        </button>
        {!busy && waitReason && <span className="tiny muted" role="status">{waitReason}</span>}
        {plan && plan.prompts > 1 && !busy && (
          <span className="tiny muted">
            {plan.prompts} wallet prompts: {plan.steps.map((st) => PROMPT_WORDS[st]).join(', then ')}.
            {plan.fromReserve > 0n && plan.fromWallet > 0n ? ' One more than taking it all from one place: the contract funds a new protection from the reserve or the wallet in one transaction, not both.' : ''}
          </span>
        )}
        {permitFailed && (
          <Notice tone="warning" role="alert" title="Your wallet could not sign the permission">
            <button className="btn btn-secondary btn-sm" onClick={() => setMode('approve')}>Use an approval transaction instead</button>
          </Notice>
        )}
        <TxPanel />
        <span className="tiny muted">Contract: <a className="link" href={explorerAddress(net, pm)} target="_blank" rel="noreferrer">ProtectionManager ↗</a> · unaudited</span>
      </div>
    </div>
    </div>
  );
}

