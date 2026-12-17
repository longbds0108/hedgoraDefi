'use client';

/**
 * Testnet onboarding in three steps, on the page that needs it (no second page):
 * 1. test tokens (faucet link; mcirBTC can be minted here), 2. a test loan in one go (approve → deposit → borrow to
 * HF 1.60, one wallet prompt where EIP-5792 is supported), 3. protect it with the form that replaces this card.
 * Each step is ticked from on-chain state, never from clicks.
 */
import { erc20Abi, type Address } from 'viem';
import { TxPanel } from './hedgora-ui';
import { ICheck } from './icons';
import { Notice } from './ui';
import { mockErc20Abi, mockMarketAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON } from '@/lib/chain';
import { WAD, type PositionLive } from '@/lib/hedgora';
import { usePortfolio, type TxStepDef } from '@/lib/portfolio';
import { assetName, fmtMoney } from '@/lib/presets';
import { minDebtForPresets } from '@/lib/repay-floor';

/** Where the 60-second proof (protected vs unprotected loan, with explorer links) is published. */
export const PROOF_URL = 'https://github.com/longbds0108/hedgoraDefi/blob/main/JUDGE.md#60-second-proof';
/**
 * A test loan: about 25.00 of collateral, borrowed down to health factor 1.60 (debt about 12.50). Every preset must work
 * on it: the contract refuses a repayment under 2.00, and Safe repays the smallest share (1/6), so it needs 12.06 of debt.
 */
const LOAN_VALUE = 25n;
const LOAN_HF = 16n * WAD / 10n;
/** mcirBTC minted per click: 0.001, enough for one test loan while BTC is above 25,000. */
const MINT_UNITS = 100_000n;

/** `small`: the wallet holds too little of this collateral for a loan the presets can protect. */
export interface LoanPlan { collateral: bigint; borrow: bigint; approve: boolean; error: string | null; small?: boolean }

/** Collateral to deposit and the amount to borrow for a test loan at HF 1.60 (rounded down to the cent). */
export function planTestLoan(p: PositionLive, debtDecimals: number, colDecimals: number): LoanPlan {
  if (p.price === 0n) return { collateral: 0n, borrow: 0n, approve: false, error: 'The market has no price yet.' };
  const want = (LOAN_VALUE * 10n ** BigInt(colDecimals + p.feedDecimals)) / p.price;
  const collateral = p.collateralWallet < want ? p.collateralWallet : want;
  if (collateral === 0n) return { collateral: 0n, borrow: 0n, approve: false, error: `No ${p.market.collateral.symbol} in this wallet.` };
  const cvAdd = (collateral * p.price * 10n ** BigInt(debtDecimals)) / 10n ** BigInt(colDecimals + p.feedDecimals);
  const cent = 10n ** BigInt(Math.max(0, debtDecimals - 2));
  const cap = ((p.collateralValue + cvAdd) * p.lt) / LOAN_HF;
  let borrow = cap > p.debt ? cap - p.debt : 0n;
  borrow = (borrow / cent) * cent;
  if (borrow < minDebtForPresets(debtDecimals)) return { collateral, borrow, approve: false, small: true, error: `The ${p.market.collateral.symbol} in this wallet is too little for a test loan.` };
  if (borrow > p.liquidity) return { collateral, borrow, approve: false, error: `The test market has only ${fmtMoney(p.liquidity, p.market.debt, debtDecimals, 2)} to lend right now.` };
  return { collateral, borrow, approve: p.collateralAllowance < collateral, error: null };
}

export function TestLoan({ onReady }: { onReady?: (marketKey: string) => void }) {
  const { net, address } = useApp();
  const { data, send, sendBatch, busy, readOnly } = usePortfolio();
  if (!data || !address) return null;
  const mocks = data.positions.filter((p) => p.market.mock);
  if (!mocks.length) {
    return <div className="card"><Notice tone="neutral" title="No loan to protect">Open a loan on a supported market first; it appears here once it has debt.</Notice></div>;
  }
  // Prefer a market whose collateral the wallet already holds, USDC debt first.
  const ranked = [...mocks].sort((a, b) => Number(b.collateralWallet > 0n) - Number(a.collateralWallet > 0n) || Number(b.market.debt === 'USDC') - Number(a.market.debt === 'USDC'));
  // The first market where a loan can be opened now (collateral in the wallet, enough to lend), else the first ranked.
  const ready = ranked.find((p) => !planTestLoan(p, net.tokens[p.market.debt].decimals, p.market.collateral.decimals).error);
  // Mint for a market that can lend a full test loan, so the minted test BTC leads straight to it. The Circle faucet gives
  // only 0.0002 cirBTC, too little for a loan, so a wallet with faucet cirBTC is offered the mint too.
  const canLend = (p: PositionLive) => p.liquidity >= minDebtForPresets(net.tokens[p.market.debt].decimals) + 10n ** BigInt(net.tokens[p.market.debt].decimals);
  const mintable = mocks.find((p) => p.market.collateral.mintable && canLend(p)) ?? mocks.find((p) => p.market.collateral.mintable);
  const pos = ready ?? mintable ?? ranked[0];
  const nothingToLend = !mocks.some(canLend);
  const tooLittle = !ready && mocks.some((p) => p.collateralWallet > 0n && planTestLoan(p, net.tokens[p.market.debt].decimals, p.market.collateral.decimals).small);
  const dDec = net.tokens[pos.market.debt].decimals;
  const col = pos.market.collateral;
  const hasGas = data.reserves.USDC.wallet > 0n;
  // Done when a loan can be opened now: gas, and collateral on a market that has enough to lend.
  const hasCollateral = !!ready;
  const step1 = hasGas && hasCollateral;
  const plan = planTestLoan(pos, dDec, col.decimals);
  const m = pos.market.market as Address;

  const mint = () => mintable && send(`Mint test ${mintable.market.collateral.symbol}`, [{
    label: `Mint ${Number(MINT_UNITS) / 10 ** mintable.market.collateral.decimals} ${mintable.market.collateral.symbol} (free test BTC)`,
    call: { address: mintable.market.collateral.address as Address, abi: mockErc20Abi, functionName: 'mint', args: [address, MINT_UNITS] },
  }]);
  const open = async () => {
    if (plan.error) return;
    const steps: TxStepDef[] = [
      ...(plan.approve ? [{ label: `Approve ${col.symbol}`, call: { address: col.address as Address, abi: erc20Abi, functionName: 'approve', args: [m, plan.collateral] } }] : []),
      { label: `Deposit ${col.symbol} as collateral`, call: { address: m, abi: mockMarketAbi, functionName: 'depositCollateral', args: [plan.collateral] } },
      { label: `Borrow ${fmtMoney(plan.borrow, pos.market.debt, dDec, 2)}`, call: { address: m, abi: mockMarketAbi, functionName: 'borrow', args: [plan.borrow] } },
    ];
    const ok = await sendBatch('Open a test loan', steps);
    if (ok) onReady?.(pos.market.key);
  };

  const items = [
    { title: 'Get test tokens', done: step1,
      body: <>USDC pays network fees on Arc: get USDC and EURC from the <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">{net.funding.label}&nbsp;↗</a>.{!hasCollateral && mintable ? (tooLittle ? ' The BTC in this wallet is too little for a test loan; mint more here, it is free.' : ' Test BTC is free to mint here.') : ''}{nothingToLend ? ' No test market has enough to lend right now; try again later.' : ''}</>,
      action: !hasCollateral && mintable
        ? <button className="btn btn-primary btn-sm" disabled={busy || readOnly} title={readOnly ? READ_ONLY_REASON : undefined} onClick={mint}>Mint test BTC</button>
        : !hasGas ? <a className="btn btn-primary btn-sm" href={net.funding.url} target="_blank" rel="noreferrer">Open faucet&nbsp;↗</a> : null },
    { title: 'Open a test loan', done: false,
      body: plan.error && step1 ? plan.error : <>Deposits {assetName(col.symbol)} worth about {fmtMoney(LOAN_VALUE * 10n ** BigInt(dDec), pos.market.debt, dDec, 2)} and borrows {plan.borrow ? fmtMoney(plan.borrow, pos.market.debt, dDec, 2) : 'about half'}, leaving a health factor of 1.60.</>,
      action: step1 ? <button className="btn btn-primary btn-sm" disabled={busy || readOnly || !!plan.error} title={readOnly ? READ_ONLY_REASON : plan.error ?? undefined} onClick={open}>Open test loan</button> : null },
    { title: 'Protect it', done: false, body: 'Pick how early it acts and press Protect, on this page.', action: null },
  ];
  const next = items.findIndex((s) => !s.done);

  return (
    <section className="card stack" aria-label="Try it with a test loan">
      <div className="card-header mb-0">
        <div>
          <h2 className="card-title">You have no loan yet</h2>
          <div className="card-sub">Try protection with a test loan: three steps, about a minute.</div>
        </div>
        <a className="link small" href={PROOF_URL} target="_blank" rel="noreferrer">See it work&nbsp;↗</a>
      </div>
      <ol className="onb-steps">
        {items.map((s, i) => (
          <li key={s.title} data-done={s.done} data-next={i === next}>
            <span className="onb-dot" aria-hidden>{s.done ? <ICheck size={16} /> : i + 1}</span>
            <div className="onb-text"><strong>{s.title}</strong><span className="tiny muted">{s.body}</span></div>
            {i === next && s.action}
          </li>
        ))}
      </ol>
      {pos.collateralWallet > 0n && plan.error && !plan.small && <Notice tone="warning" title="A test loan cannot be opened right now">{plan.error} Try again later.</Notice>}
      <TxPanel />
    </section>
  );
}
