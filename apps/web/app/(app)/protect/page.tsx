'use client';

/**
 * "Protect Loan": a four-step guide. Pick a loan, set when protection acts, set money aside, review and sign.
 * Every price on this page comes from ProtectionManager.previewPolicy (BigInt ratios times the feed price).
 */
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { erc20Abi, type Address } from 'viem';
import { PageHeader } from '@/components/app-shell';
import { ProtectIntro } from '@/components/page-intro';
import { SourceGate } from '@/components/source-gate';
import { AmountField, BlockStamp, LiveData, NumField, TxPanel, fmtDate, fmtTok, amountProblem, parseAmount, plain } from '@/components/hedgora-ui';
import { EmptyState, HealthBadge, HfValue, Kv, Notice, Pair, PolicyBadge, Skeleton, SkeletonText, Stepper } from '@/components/ui';
import { IArrowRight, IShield } from '@/components/icons';
import { LoanHealthChart, byRisk, policyOf, protectionStatus } from '@/components/loan-view';
import { InfoTip } from '@/components/info-tip';
import { PolicyCard, PolicyDrawer } from '@/components/policy-manage';
import { PriceSourceNote } from '@/components/price-source-note';
import { TestLoan } from '@/components/test-loan';
import { protectionManagerAbi } from '@/lib/abi';
import { limitCopy } from '@/lib/limit-rule';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, TESTNET_VERSION, explorerAddress } from '@/lib/chain';
import { explainError, readClient, type PositionLive } from '@/lib/hedgora';
import { fundingPlan, maxProtectionFunds, type FundingStep } from '@/lib/funding';
import { signPermit, type PermitSig } from '@/lib/permit';
import { usePortfolio } from '@/lib/portfolio';
import { PREFILL_KEY, parsePrefills, prefillFor } from '@/lib/migration';
import { minTargetFor } from '@/lib/repay-floor';
import { fmtHf } from '@/lib/risk';
import { MAX_TIP_BPS_CONTRACT, MIN_TIP_6DP, MIN_TIP_DISPLAY, tipFor } from '@/lib/tip';
import {
  DEFAULT_PRESET, MIN_MAX_PER_EXECUTION_DISPLAY, editedFields, presetSwitchAction, PRESETS, PRESET_NOTE, WAD, assetName, coversFallTo, defaultTerms, distanceToLiquidationPct, fmtMoney,
  liquidationPrice, maxFunds, maxPerExecutionError, minRepayBudget, openTerms, priceAt, suggestedFunds, type PresetKey, type Terms,
} from '@/lib/presets';

const MAX_TARGET = 10n * WAD;
const KEYS: PresetKey[] = ['safe', 'balanced', 'minimal'];

export default function ProtectPage() {
  return (
    <div className="page-container">
      <PageHeader title="Protect a loan" sub="Set aside a little stablecoin. If BTC falls, it repays part of the loan before the loan can be liquidated."
        actions={<BlockStamp />} />
      <SourceGate what="your loans" intro={<ProtectIntro />} live={<LiveData what="your loans"><ProtectLive /></LiveData>} />
    </div>
  );
}

function ProtectLive() {
  const { data } = usePortfolio();
  const loans = data!.positions.filter((p) => p.debt > 0n).sort(byRisk);
  const [key, setKey] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [justProtected, setJustProtected] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // A link that names a loan (from a loan card or a guide) goes straight to the settings.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const k = q.get('loan') ?? q.get('create');
    if (k) { setKey(k); setStep(1); }
  }, []);
  const pos = loans.find((p) => p.market.key === key) ?? loans.find((p) => p.livePolicyId === 0n) ?? loans[0];

  if (!pos) return <TestLoan onReady={(k) => { setKey(k); setStep(1); }} />;
  const policy = policyOf(pos, data!.policies);
  const picker = (
    <div role="radiogroup" aria-label="Loan to protect" className="grid-2 gap-4">
      {loans.map((p) => <LoanOption key={p.market.key} p={p} selected={p === pos} onPick={() => setKey(p.market.key)} />)}
    </div>
  );

  if (policy) {
    return (
      <div className="stack">
        {loans.length > 1 && <section className="card stack" aria-labelledby="pick-title"><h2 id="pick-title" className="card-title">Choose a loan</h2>{picker}</section>}
        {justProtected === pos.market.key ? (
          <Notice tone="info" role="status" title="Protected">
            Your loan is protected. <Link className="link" href="/home">See it on the dashboard</Link>.
          </Notice>
        ) : (
          <Notice tone="neutral" title="This loan is already protected">Change the protection, add funds, or stop it below.</Notice>
        )}
        <PriceSourceNote pos={pos} />
        <TxPanel />
        <PolicyCard pol={policy} onEdit={() => setEditing(true)} />
        {editing && <PolicyDrawer key={`e-${policy.id}`} pos={pos} existing={policy} onClose={() => setEditing(false)} />}
      </div>
    );
  }
  return <ProtectForm key={pos.market.key} pos={pos} step={step} setStep={setStep} picker={picker} onProtected={() => { setJustProtected(pos.market.key); window.scrollTo({ top: 0 }); }} />;
}

function LoanOption({ p, selected, onPick }: { p: PositionLive; selected: boolean; onPick: () => void }) {
  const { net } = useApp();
  const { data } = usePortfolio();
  const pol = policyOf(p, data!.policies);
  const d = net.tokens[p.market.debt].decimals;
  const liq = liquidationPrice(p.price, p);
  return (
    <button type="button" role="radio" aria-checked={selected} className="option-card loan-option" onClick={onPick}>
      <span className="between"><Pair c={{ symbol: p.market.collateral.symbol, color: 'var(--btc)' }} d={{ symbol: p.market.debt, color: 'var(--usdc)' }} sub={p.market.label} /><PolicyBadge status={protectionStatus(p, pol)} /></span>
      <span className="loan-option-figures">
        <span><small>Collateral</small><b>{fmtMoney(p.collateralValue, p.market.debt, d, 2)}</b></span>
        <span><small>Debt</small><b>{fmtMoney(p.debt, p.market.debt, d, 2)}</b></span>
        <span><small>Health factor</small><b><HfValue hf={p.hf} trigger={pol?.params.trigger} /></b></span>
        <span><small>Liquidation price</small><b>{liq ? fmtMoney(liq, p.market.debt, p.feedDecimals) : '—'}</b></span>
      </span>
    </button>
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

const STEPS = ['Choose a loan', 'Set the protection', 'Set money aside', 'Review and sign'];
const SETTING_FIELDS: Field[] = ['trigger', 'target', 'maxPer', 'daily', 'cooldown', 'days', 'tipBps', 'tipMax'];

function ProtectForm({ pos, step, setStep, picker, onProtected }: { pos: PositionLive; step: number; setStep: (n: number) => void; picker: ReactNode; onProtected: () => void }) {
  const { net, address } = useApp();
  const { data, send, busy, readOnly, run, clearRun } = usePortfolio();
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

  // Terms copied from a previous version (components/previous-version.tsx): applied once to this loan, then removed.
  useEffect(() => {
    const all = parsePrefills(localStorage.getItem(PREFILL_KEY));
    const saved = prefillFor(all, pos.market.adapter, pos.positionId);
    if (!saved || saved.version !== TESTNET_VERSION) return;
    setOver({
      trigger: plain(BigInt(saved.trigger), 18), target: plain(BigInt(saved.target), 18),
      maxPer: plain(BigInt(saved.maxPerExecution), d), daily: plain(BigInt(saved.dailyLimit), d),
      cooldown: String(saved.cooldown), days: String(saved.expiryDays), tipBps: String(saved.tipBps), tipMax: plain(BigInt(saved.tipMax), d),
    });
    setFundsStr(plain(BigInt(saved.funds), d));
    localStorage.setItem(PREFILL_KEY, JSON.stringify(all.filter((x) => x !== saved)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos.market.adapter, pos.positionId, d]);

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
  if (funds === null) e.funds = fundsText.trim() ? amountProblem(fundsText, d) : 'Enter an amount, for example 4.00';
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
    const label = (i: number, text: string) => (n > 1 ? `Step ${i + 1} of ${n}: ${text}` : text[0].toUpperCase() + text.slice(1));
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

  // Moving between steps puts the reader at the top of the new step.
  const head = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    head.current?.focus({ preventScroll: true });
    head.current?.scrollIntoView({ block: 'nearest' });
  }, [step]);

  const settingsBad = SETTING_FIELDS.some((k) => e[k]);
  const stepBlock = step === 1 ? (!open ? 'Reading the loan…' : tooSmallAnyFunds ? `The first repayment would be under ${MIN_MAX_PER_EXECUTION_DISPLAY} ${stable}.` : settingsBad ? 'Fix the highlighted fields under Advanced.' : null)
    : step === 2 ? (e.funds ? e.funds : tooSmall ? `The first repayment would be under ${MIN_MAX_PER_EXECUTION_DISPLAY} ${stable}.` : null) : null;
  const liveRatios = funded?.[preset] ?? open?.[preset] ?? null;
  const triggerPrice = liveRatios ? money(priceAt(pos.price, liveRatios.triggerPriceRatio)) : null;
  const below = !!terms && pos.hf !== null && pos.hf <= terms.trigger;
  const pool = Math.max(5, Number(funds ?? 0n) / 10 ** d);

  // The lowest target that makes the first repayment big enough, offered as one press instead of advice to work out.
  const fromHf = trigger === null ? null : pos.hf !== null && pos.hf < trigger ? pos.hf : trigger;
  const better = tooSmall && fromHf !== null && target !== null ? minTargetFor(pos.debt, fromHf, d) : null;
  const useBetter = better !== null && target !== null && better > target
    ? <div className="row-wrap gap-2 mt-2"><button type="button" className="btn btn-secondary btn-sm" onClick={() => { setOver((o) => ({ ...o, target: plain(better, 18) })); if (step === 3) setStep(1); }}>Repay up to {fmtHf(better)} instead</button></div> : null;
  /** Moving between steps also clears the result of the last transaction: it belongs to the step it was sent from. */
  const go = (n: number) => { if (run?.done) clearRun(); setStep(n); };

  const tooSmallNotice = tooSmall && (
    <Notice tone="warning" role="alert" title={`First repayment under ${MIN_MAX_PER_EXECUTION_DISPLAY} ${stable}`}>
      {tooSmallAnyFunds
        ? <>At this level the loan would need less than {MIN_MAX_PER_EXECUTION_DISPLAY} {stable} back. The contract refuses repayments that small unless they clear the whole loan, so this protection would not act at that price. {allPresetsTooSmall
          ? <>This loan is too small for every preset, so each repayment has to go further{useBetter ? ':' : ', or borrow more first.'}</>
          : <>Choose another preset, or let each repayment go further{useBetter ? ':' : '.'}</>}</>
        : <>With these levels, funds and limits the first repayment would be under {MIN_MAX_PER_EXECUTION_DISPLAY} {stable}, which the contract refuses unless it clears the whole loan. Raise &ldquo;Repay up to health factor&rdquo;, the protection funds or &ldquo;Most per repayment&rdquo; under Advanced.</>}
      {useBetter}
    </Notice>
  );

  return (
    <div className="stack">
      <PriceSourceNote pos={pos} />
      <div className="card wizard-steps">
        <Stepper label="Protect this loan" current={step} steps={STEPS.map((label, i) => ({
          label, sub: i === 0 ? pos.market.label : i === 1 ? `${PRESETS[preset].name}${edited.length ? ', changed' : ''}` : i === 2 ? (funds && step > 1 ? cash(funds) : undefined) : undefined,
        }))} />
      </div>
      <div className="wizard">
        <section className="card stack" aria-labelledby="step-title">
          <h2 id="step-title" ref={head} tabIndex={-1} className="step-title">{step === 1 ? <>How early should it act?</> : STEPS[step]}
            {step === 1 && <InfoTip term="Trigger and target">Each preset names two health factors: the level that starts a repayment, and the level the repayment brings the loan back up to.</InfoTip>}</h2>
          {readErr && <Notice tone="danger" role="alert" title="Could not preview this loan">{readErr}</Notice>}

          {step === 0 && picker}

          {step > 0 && (
            <div className="inset loan-line">
              <p>You owe <strong>{cash(pos.debt)}</strong>. {asset} is at <strong>{money(pos.price)}</strong>; the loan can be liquidated at <strong>{liqNow ? money(liqNow) : '—'}</strong>
                {liqNow ? <> ({distanceToLiquidationPct(pos.price, liqNow)?.toFixed(1)}&nbsp;% lower)</> : null}.</p>
              <span className="row small muted gap-1">Health factor <HfValue hf={pos.hf} /> <InfoTip term="Health factor">Collateral value × liquidation threshold ÷ debt. Below 1.00 the loan can be liquidated; higher is safer.</InfoTip></span>
            </div>
          )}
          {priceStale && (
            <Notice tone="warning" title="The price is out of date">
              The {asset} price was last updated {fmtDate(pos.priceUpdatedAt)}, longer ago than the {Math.round(data!.maxOracleAge / 60)}-minute limit. You can set up protection now, but no repayment can be sent until the price is updated.
            </Notice>
          )}

          {step === 1 && (
            <>
              <div role="radiogroup" aria-label="Preset" className="grid-3 gap-3">
                {KEYS.map((k) => {
                  const p = PRESETS[k];
                  const o = open?.[k];
                  const after = funded?.[k] ?? o;
                  const trig = o ? priceAt(pos.price, o.triggerPriceRatio) : null;
                  return (
                    <button key={k} type="button" role="radio" aria-checked={preset === k} className="option-card preset-card" onClick={() => choosePreset(k)}>
                      <span className="between"><strong>{p.name}</strong>{k === DEFAULT_PRESET && <span className="badge badge-accent">Default</span>}</span>
                      <span className="preset-price"><small>{pos.hf !== null && pos.hf <= p.trigger ? <>Acts now, {asset} is below</> : <>Acts if {asset} falls below</>}</small><b className="num">{trig !== null ? money(trig) : <SkeletonText label="Reading the price" />}</b></span>
                      <span className="tiny">{p.line}</span>
                      {o?.skipAtTrigger === SKIP_REPAY_TOO_SMALL
                        ? <span className="t-warning">The loan is too small: the first repayment would be under {MIN_MAX_PER_EXECUTION_DISPLAY} {stable}</span>
                        : <span className="tiny muted">Liquidation price moves to <span className="num">{after ? money(priceAt(pos.price, after.liquidationPriceRatioAfter)) : '…'}</span></span>}
                      <span className="tiny muted num">Health factor {fmtHf(p.trigger)} → {fmtHf(p.target)}</span>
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
              <details className="inset fold">
                <summary>Advanced{edited.length ? ` · ${edited.length} changed` : ''}</summary>
                <div className="grid-2 gap-5 mt-3">
                  <NumField label="Act at health factor" value={f.trigger} onChange={setO('trigger')} error={e.trigger} hint={hint('trigger', 'A repayment starts here')} range={{ min: 1.01, max: 2.5, step: 0.01, dp: 2 }} />
                  <NumField label="Repay up to health factor" value={f.target} onChange={setO('target')} error={e.target} hint={hint('target', 'A repayment aims for this')} range={{ min: 1.1, max: 4, step: 0.01, dp: 2 }} />
                  <NumField label="Most per repayment" value={f.maxPer} onChange={setO('maxPer')} suffix={stable} error={e.maxPer} hint={hint('maxPer', `At least ${fmtTok(minRepayBudget(d, tipBps ?? 0, tipMax ?? 0n), d, 2)}: a ${MIN_MAX_PER_EXECUTION_DISPLAY} repayment plus its fee`)} range={{ min: 2, max: pool, step: 0.01, dp: 2 }} />
                  <NumField label={limitCopy().label} value={f.daily} onChange={setO('daily')} suffix={stable} error={e.daily} hint={hint('daily')} range={{ min: 2, max: pool * 2, step: 0.01, dp: 2 }} />
                  <NumField label="Wait between repayments" value={f.cooldown} onChange={setO('cooldown')} suffix="s" error={e.cooldown} hint={hint('cooldown', 'Time for the price and the loan to settle')} range={{ min: 0, max: 3600, step: 30 }} />
                  <NumField label="Ends in" value={f.days} onChange={setO('days')} suffix="days" error={e.days} hint={hint('days')} range={{ min: 1, max: 365, step: 1 }} />
                  <NumField label="Fee rate for whoever repays" value={f.tipBps} onChange={setO('tipBps')} suffix="bps" error={e.tipBps} hint={hint('tipBps', `In basis points: 10 is 0.1 %. The fee is at least ${MIN_TIP_DISPLAY}`)} />
                  <NumField label="Fee cap per repayment" value={f.tipMax} onChange={setO('tipMax')} suffix={stable} error={e.tipMax} hint={hint('tipMax')} />
                </div>
                {edited.length > 0 && <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={() => setOver({})}>Reset to preset</button>}
              </details>
              {tooSmallAnyFunds && tooSmallNotice}
            </>
          )}

          {step === 2 && (
            <>
              <AmountField label="Protection funds" value={fundsText} onChange={setFundsStr} symbol={stable} decimals={d} max={maxTotal} shortcuts error={e.funds ?? null} disabled={busy}
                balance={<>Available {cash(maxTotal)}</>}
                hint={<>
                  {suggestion !== null && <>Suggested {cash(suggestion)}: {suggestion === minRepayBudget(d) ? <>one {MIN_MAX_PER_EXECUTION_DISPLAY} repayment plus its fee, the least the contract acts on</> : 'two repayments'}. </>}
                  {cover ? <>Covers a fall to about <strong>{money(cover)}</strong>. </> : null}
                  {stable === 'USDC' ? 'Max keeps 0.10 in the wallet for network fees.' : ''}
                </>} />
              <dl className="figures is-3">
                <div><dt>In your wallet</dt><dd>{cash(wallet)}</dd></div>
                <div><dt>Free in your reserve</dt><dd>{cash(free)}</dd></div>
                <div><dt>For this loan</dt><dd>{funds !== null ? cash(funds) : '—'}</dd></div>
              </dl>
              {free > 0n && (
                <label className="check">
                  <input type="checkbox" checked={useReserve} onChange={(ev) => setUseReserve(ev.target.checked)} disabled={busy} />
                  <span>Use {cash(free)} already in your reserve</span>
                </label>
              )}
              {needApproval && (
                <label className="check">
                  <input type="checkbox" checked={mode === 'approve'} onChange={(ev) => setMode(ev.target.checked ? 'approve' : 'permit')} />
                  <span>Approve with a transaction instead of a signature (for wallets that cannot sign permits)</span>
                </label>
              )}
              {wallet === 0n && free === 0n && <Notice tone="warning" title={`No ${stable} in this wallet`}>Get test {stable} from the <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">{net.funding.label}&nbsp;↗</a>, then come back.</Notice>}
              {tooSmallNotice}
            </>
          )}

          {step === 3 && (
            <>
              {tooSmallNotice}
              {tooSmall ? null : terms && funds !== null && sel ? (
                <>
                  <ul className="stack-sm list-check">
                    <li>{plan && plan.fromReserve > 0n && plan.fromWallet > 0n
                      ? <><strong>{cash(funds)}</strong> is set aside for this loan only: <strong>{cash(plan.fromReserve)}</strong> from your Hedgora reserve and <strong>{cash(plan.fromWallet)}</strong> from your wallet.</>
                      : plan && plan.fromReserve > 0n
                        ? <><strong>{cash(funds)}</strong> from your Hedgora reserve is set aside for this loan only. Nothing leaves your wallet.</>
                        : <><strong>{cash(funds)}</strong> leaves your wallet and is set aside for this loan only.</>}</li>
                    <li>{below ? <>{asset} is already below <strong>{triggerPrice}</strong>, so right after you protect it</> : <>If {asset} falls below <strong>{triggerPrice}</strong></>}, about <strong>{cash(sel.repayAtTrigger)}</strong> of the loan is repaid from it, moving your liquidation price from {money(priceAt(pos.price, sel.liquidationPriceRatio))} to <strong>{money(priceAt(pos.price, sel.liquidationPriceRatioAfter))}</strong>.</li>
                    <li>Anyone may send a repayment once the price is reached, so it does not depend on Hedgora&apos;s own bot. Nothing else can be done with the funds.</li>
                    <li>Stop protection at any time and get the unused funds back.</li>
                  </ul>
                  <Kv items={[
                    ['Loan', `${pos.market.label}, ${cash(pos.debt)} owed`],
                    ['Acts at → repays up to', `${plain(terms.trigger, 18)} → ${plain(terms.target, 18)}`],
                    ['Most per repayment', cash(terms.maxPerExecution)],
                    [limitCopy().label, cash(terms.dailyLimit)],
                    ['Wait between repayments', cooldown! % 60 === 0 ? `${cooldown! / 60} min` : `${cooldown} s`],
                    ['Fee for whoever repays', terms.tipBps ? `at most ${cash(tipFor(terms.maxPerExecution, terms.tipBps, terms.tipMax))} per repayment, out of the funds set aside` : 'None'],
                    ['Permission', needApproval ? `The Reserve Vault may take exactly ${cash(plan!.fromWallet)}` : 'None needed'],
                    ['Ends', fmtDate(data!.blockTime + days! * 86400)],
                    ['Network fee', 'Shown by your wallet before you sign'],
                    ['Contract', <a key="c" className="link" href={explorerAddress(net, pm)} target="_blank" rel="noreferrer">ProtectionManager&nbsp;↗</a>],
                  ]} />
                  <Notice tone="neutral" title="What can still go wrong">
                    Protection lowers the risk of liquidation but does not remove it: a price gap past 1.00, an out-of-date price or funds that run out can stop a repayment. The contracts are unaudited.
                  </Notice>
                </>
              ) : readErr ? <p className="muted m-0">The preview is unavailable.</p>
                : !terms ? <EmptyState icon={<IShield />} tone="warning" title="Some values need fixing" body={e.funds ?? 'Go back and fix the highlighted fields.'} />
                : <Skeleton lines={5} label="Reading the preview of these terms" />}
              {permitFailed && (
                <Notice tone="warning" role="alert" title="Your wallet could not sign the permission">
                  <button className="btn btn-secondary btn-sm mt-2" onClick={() => setMode('approve')}>Use an approval transaction instead</button>
                </Notice>
              )}
            </>
          )}
          <TxPanel />

          <div className="wizard-nav">
            {step > 0 && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => go(step - 1)}>Back</button>}
            {step < 3 ? (
              <button type="button" className="btn btn-primary" disabled={!!stepBlock} onClick={() => go(step + 1)}>Continue<IArrowRight size={17} /></button>
            ) : (
              <button className="btn btn-primary" disabled={busy || !terms || !sel || !!blocked} title={waitReason ?? undefined} aria-busy={busy} onClick={submit}>
                {busy ? <><span className="spinner" aria-hidden />Waiting for your wallet…</> : needApproval ? 'Approve & protect' : 'Protect'}
              </button>
            )}
          </div>
          {step < 3 && stepBlock && !e.funds && <span className="tiny muted" role="status">{stepBlock}</span>}
          {step === 3 && !busy && waitReason && <span className="tiny muted" role="status">{waitReason}</span>}
          {step === 3 && plan && plan.prompts > 1 && !busy && (
            <span className="tiny muted">
              {plan.prompts} wallet prompts: {plan.steps.map((st) => PROMPT_WORDS[st]).join(', then ')}.
              {plan.fromReserve > 0n && plan.fromWallet > 0n ? ' One more than taking it all from one place: the contract funds a new protection from the reserve or the wallet in one transaction, not both.' : ''}
            </span>
          )}
        </section>

        <aside className="card is-featured stack wizard-preview" aria-label="Protection preview">
          <div className="between"><h2 className="card-title">Protection preview</h2><HealthBadge hf={pos.hf} trigger={terms?.trigger} showHf={false} /></div>
          <div className="preview-pair">
            <div><span className="label">Liquidation price now</span><span className="value-sm">{liqNow ? money(liqNow) : '—'}</span></div>
            <span className="sim-arrow" aria-hidden><IArrowRight size={18} /></span>
            <div><span className="label">After a repayment</span><span className="value-sm t-success">{tooSmall ? '—' : sel ? money(priceAt(pos.price, sel.liquidationPriceRatioAfter)) : <SkeletonText label="Reading the preview" />}</span></div>
          </div>
          <dl className="figures">
            <div><dt>{below ? `${asset} is already below` : `Acts if ${asset} falls below`}</dt><dd>{triggerPrice ?? '—'}</dd></div>
            <div><dt>First repayment</dt><dd>{sel && !tooSmall ? cash(sel.repayAtTrigger) : '—'}</dd></div>
            <div><dt>Health factor then</dt><dd>{terms && sel && !tooSmall ? <>{fmtHf(terms.trigger < (pos.hf ?? terms.trigger) ? terms.trigger : pos.hf)} → {fmtHf(sel.hfAfter)}</> : '—'}</dd></div>
            <div><dt>Set aside</dt><dd>{funds !== null ? cash(funds) : '—'}</dd></div>
          </dl>
          {terms && funds !== null && funds > 0n && !tooSmall && <LoanHealthChart pos={pos} pol={{ params: terms, allocation: funds }} height={210} />}
        </aside>
      </div>
    </div>
  );
}
