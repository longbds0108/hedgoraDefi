'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { erc20Abi, type Address } from 'viem';
import { PageHeader } from '@/components/app-shell';
import { PositionsIntro } from '@/components/page-intro';
import { SourceGate } from '@/components/source-gate';
import { AmountField, BlockStamp, LiveData, TxPanel, ago, fmtTok, hfAfter, oracleAge, amountProblem, parseAmount, priceAtHf, priceWad } from '@/components/hedgora-ui';
import { Drawer, EmptyState, HfValue, Kv, Notice, Pair, PolicyBadge, SkeletonText } from '@/components/ui';
import { IAlert, ICoins, IDebt, ILayers, IShield } from '@/components/icons';
import { MetricCard } from '@/components/cards';
import { HealthGauge } from '@/components/charts';
import { DailyLimitNotice, LoanHealthChart, byRisk, needsAttention, policyOf, protectionStatus, usedUpToday, useTotals } from '@/components/loan-view';
import { PriceLab } from '@/components/price-lab';
import { mockErc20Abi, mockMarketAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { NETWORKS, NETWORK_IDS, READ_ONLY_REASON, STABLE_SIGN, explorerAddress, marketLink } from '@/lib/chain';
import { WAD, latestBlock, readClient, readError, type PositionLive } from '@/lib/hedgora';
import { distanceToLiquidationPct, liquidationPrice, maxFunds } from '@/lib/presets';
import { policyReach } from '@/lib/repay-floor';
import { borrowBlock, borrowLimit, borrowStepLabel, exactAmount, type BorrowLimit } from '@/lib/borrow';
import { usePortfolio, type TxStepDef } from '@/lib/portfolio';
import { fmtAmt, fmtHf, riskTier, toNum } from '@/lib/risk';
import { aprText, maxLiquidation, seizedFor } from '@/lib/liquidation';

export default function PositionsPage() {
  return (
    <div className="page-container">
      <PageHeader title="My positions" sub="Your loans in markets Hedgora can protect. Loans that need attention come first." actions={<BlockStamp />} />
      <OtherNetworkLink />
      <SourceGate what="your positions" intro={<PositionsIntro />} live={<LiveData what="your positions"><PositionsLive /></LiveData>} />
    </div>
  );
}

/**
 * A deep link (/positions?manage=<key>) to a market on another network than the one selected in Hedgora:
 * say where the market is and offer to switch, instead of silently showing this network's markets.
 */
function OtherNetworkLink() {
  const { net, setNetwork } = useApp();
  const [want, setWant] = useState<{ label: string; id: (typeof NETWORK_IDS)[number] } | null>(null);
  useEffect(() => {
    const k = new URLSearchParams(window.location.search).get('manage');
    if (!k || net.markets.some((m) => m.key === k)) { setWant(null); return; }
    const id = NETWORK_IDS.find((n) => NETWORKS[n].markets.some((m) => m.key === k));
    const m = id && NETWORKS[id].markets.find((x) => x.key === k);
    setWant(id && m ? { id, label: m.label } : null);
  }, [net]);
  if (!want) return null;
  const other = NETWORKS[want.id];
  return (
    <div className="mb-4">
      <Notice tone="warning" role="status" title={`This market is on ${other.label}`}>
        {want.label} has a Hedgora adapter on {other.label}. Hedgora is set to {net.label}, so this page lists {net.label} markets.{' '}
        <button className="link" onClick={() => setNetwork(want.id)}>Switch Hedgora to {other.label}</button>
        {' '}to open it; your wallet then needs to be on {other.label} (chain {other.chainId}) too.
      </Notice>
    </div>
  );
}

const isEmpty = (p: PositionLive) => p.collateral === 0n && p.debt === 0n;

function PositionsLive() {
  const { net } = useApp();
  const { data } = usePortfolio();
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [initialOp, setInitialOp] = useState<Op | undefined>();
  // Deep links from the getting-started guide: /positions?manage=cirbtc-usdc&op=collateral
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const k = q.get('manage'), op = q.get('op') as Op | null;
    if (k && net.markets.some((m) => m.key === k)) { setOpen(k); if (op && OPS.some(([o]) => o === op)) setInitialOp(op); }
  }, [net.markets]);
  const rows = useMemo(() => data!.positions.filter((p) => !isEmpty(p))
    .sort((a, b) => Number(needsAttention(b, policyOf(b, data!.policies))) - Number(needsAttention(a, policyOf(a, data!.policies))) || byRisk(a, b)), [data]);
  if (!net.markets.length) return <div className="card"><EmptyState icon={<ILayers />} title="No lending adapter on this network" body={`No market with a registered Hedgora adapter is configured for ${net.label}.`} /></div>;
  const current = data!.positions.find((p) => p.market.key === open) ?? null;
  const shown = data!.positions.find((p) => p.market.key === details) ?? null;
  const idle = data!.positions.filter(isEmpty);
  const manage = (k: string, op?: Op) => { setDetails(null); setInitialOp(op); setOpen(k); };
  return (
    <div className="stack">
      <TxPanel />
      <Summary rows={rows} />
      {rows.every((p) => p.debt === 0n) && (
        <div className="card"><EmptyState icon={<ILayers />} title="No loans yet" body={net.readOnly ? 'This wallet has no loan in the markets below.' : 'A loan is collateral you borrow against. Protect one once you have it, or open a test position in a market below.'} action={net.readOnly ? undefined : <Link className="btn btn-primary" href="/protect"><IShield size={17} />Protect a loan</Link>} /></div>
      )}
      {rows.map((p) => <PositionCard key={p.market.key} p={p} onManage={(op) => manage(p.market.key, op)} onDetails={() => setDetails(p.market.key)} />)}
      {idle.length > 0 && (
        <section className="card" aria-labelledby="idle-title">
          <div className="card-header"><div><h2 id="idle-title" className="card-title">Markets without a position</h2><div className="card-sub">{net.readOnly ? 'This wallet has no collateral or debt here.' : 'Open a position to try protection.'}</div></div></div>
          <ul className="idle-list">
            {idle.map((p) => (
              <li key={p.market.key}>
                <Pair c={{ symbol: p.market.collateral.symbol, color: 'var(--btc)' }} d={{ symbol: p.market.debt, color: 'var(--usdc)' }} sub={p.market.label} />
                <button className="btn btn-secondary btn-sm" onClick={() => manage(p.market.key)}>{net.readOnly ? 'View market' : 'Open test position'}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!net.readOnly && <PriceLab />}
      {shown && <DetailsDrawer p={shown} onClose={() => setDetails(null)} onManage={() => manage(shown.market.key)} />}
      {current && <ManageDrawer key={`${current.market.key}-${initialOp ?? ''}`} p={current} initialOp={initialOp} onClose={() => { setOpen(null); setInitialOp(undefined); }} />}
    </div>
  );
}

function Summary({ rows }: { rows: PositionLive[] }) {
  const { data } = usePortfolio();
  const totals = useTotals();
  const loans = rows.filter((p) => p.debt > 0n);
  const sum = (s: string, get: (p: PositionLive) => bigint) => rows.filter((p) => p.market.debt === s).reduce((t, p) => t + get(p), 0n);
  const col = totals((s) => sum(s, (p) => p.collateralValue)), debt = totals((s) => sum(s, (p) => p.debt));
  const attention = loans.filter((p) => needsAttention(p, policyOf(p, data!.policies))).length;
  return (
    <div className="grid-4">
      <MetricCard icon={<ILayers size={20} />} label="Open loans" value={loans.length} foot={`${loans.filter((p) => p.livePolicyId > 0n).length} protected`} />
      <MetricCard icon={<ICoins size={20} />} label="Collateral" value={col.main} foot={col.rest} />
      <MetricCard icon={<IDebt size={20} />} label="Debt" value={debt.main} foot={debt.rest} />
      <MetricCard icon={<IAlert size={20} />} tone={attention ? 'warning' : 'success'} label="Need attention" value={attention} foot={attention ? 'Shown first below' : loans.length ? 'No loan is near its limits' : null} />
    </div>
  );
}

function PositionCard({ p, onManage, onDetails }: { p: PositionLive; onManage: (op?: Op) => void; onDetails: () => void }) {
  const { net } = useApp();
  const { data } = usePortfolio();
  const policy = policyOf(p, data!.policies);
  const dDec = net.tokens[p.market.debt].decimals;
  const sign = STABLE_SIGN[p.market.debt];
  const age = oracleAge(p, data!.blockTime);
  const stale = age > data!.maxOracleAge;
  const liq = priceAtHf(p, WAD);
  const lower = distanceToLiquidationPct(p.price, liquidationPrice(p.price, p));
  return (
    <article className="card pos-card" aria-label={`${p.market.label} position`}>
      <header className="pos-head">
        <Pair size={40} c={{ symbol: p.market.collateral.symbol, color: 'var(--btc)' }} d={{ symbol: p.market.debt, color: 'var(--usdc)' }} sub={<>{p.market.label}{p.market.mock ? ' · testnet' : ''}</>} />
        <PolicyBadge status={protectionStatus(p, policy)} />
      </header>
      <div className="pos-body">
        <div className="pos-gauge"><HealthGauge hf={p.hf} trigger={policy?.params.trigger} size={184} /></div>
        <dl className="figures is-3">
          <div><dt>Collateral value</dt><dd>{sign}{fmtTok(p.collateralValue, dDec, 2)}<small>{exactAmount(p.collateral, p.market.collateral.decimals, 4)} {p.market.collateral.symbol}</small></dd></div>
          <div><dt>{p.borrowRatePerSecond !== null ? 'Debt, with interest' : 'Debt'}</dt><dd>{fmtTok(p.debt, dDec, 2)} {p.market.debt}</dd></div>
          <div><dt>Borrow rate</dt><dd>{p.borrowRatePerSecond !== null ? <>{aprText(p.borrowRatePerSecond)}<small>simple interest</small></> : '—'}</dd></div>
          <div><dt>Liquidation price</dt><dd>{liq ? `${sign}${fmtAmt(liq, 0)}` : '—'}{liq && lower !== null && <small>{lower.toFixed(1)} % below the price now</small>}</dd></div>
          <div><dt>Price now</dt><dd><span className={stale ? 't-warning' : undefined}>{sign}{fmtAmt(priceWad(p), 0)}</span><small>{ago(age)} ago{stale ? ', out of date' : ''}</small></dd></div>
          <div><dt>Set aside for it</dt><dd>{policy ? `${fmtTok(policy.allocation, dDec, 2)} ${p.market.debt}` : 'Nothing'}</dd></div>
        </dl>
      </div>
      {liquidatable(p) && (
        <Notice tone="danger" title="Liquidatable now">
          The health factor is below 1.00. Anyone may repay up to half of this debt and take collateral worth 5 % more.
        </Notice>
      )}
      {policy && !policy.expired && policy.status === 'active' && usedUpToday(p, policy) && <DailyLimitNotice pos={p} left={policy.remainingDaily} limit={policy.params.dailyLimit} blockTime={data!.blockTime} action="To be covered before then, raise “Most per day” under Manage protection." />}
      {stale && <Notice tone="warning">The price is older than the {ago(data!.maxOracleAge)} limit, so the keeper cannot act until the feed is updated.</Notice>}
      <footer className="pos-actions">
        {p.debt > 0n && !net.readOnly && (policy
          ? <Link className="btn btn-primary" href={`/protect?loan=${p.market.key}`}><IShield size={17} />Manage protection</Link>
          : <Link className="btn btn-primary" href={`/protect?loan=${p.market.key}`}><IShield size={17} />Protect</Link>)}
        {p.debt > 0n && !net.readOnly && <button className="btn btn-secondary" onClick={() => onManage('repay')}>Repay</button>}
        {!net.readOnly && <button className="btn btn-secondary" onClick={() => onManage()}>Manage position</button>}
        <button className="btn btn-ghost" onClick={onDetails}>View details</button>
      </footer>
    </article>
  );
}

function DetailsDrawer({ p, onClose, onManage }: { p: PositionLive; onClose: () => void; onManage: () => void }) {
  const { net } = useApp();
  const { data } = usePortfolio();
  const policy = policyOf(p, data!.policies);
  const sign = STABLE_SIGN[p.market.debt];
  const dDec = net.tokens[p.market.debt].decimals;
  const age = oracleAge(p, data!.blockTime);
  const trig = policy ? priceAtHf(p, policy.params.trigger) : null;
  const liq = priceAtHf(p, WAD);
  return (
    <Drawer open onClose={onClose} title={`${p.market.collateral.symbol} / ${p.market.debt}`} sub={p.market.label}
      footer={<><a className="btn btn-secondary" href={marketLink(net, p.market)} {...(p.market.mock ? { target: '_blank', rel: 'noreferrer' } : {})}>Market&nbsp;↗</a><button className="btn btn-primary" onClick={onManage}>{net.readOnly ? 'View position' : 'Manage position'}</button></>}>
      <div className="stack">
        {p.debt > 0n && <LoanHealthChart pos={p} pol={policy} height={230} />}
        <Kv items={[
          ['Health factor', <HfValue key="h" hf={p.hf} trigger={policy?.params.trigger} />],
          ['Collateral', `${fmtTok(p.collateral, p.market.collateral.decimals, 8)} ${p.market.collateral.symbol}`],
          ['Collateral value', `${sign}${fmtTok(p.collateralValue, dDec, 2)}`],
          [p.borrowRatePerSecond !== null ? 'Debt, with interest' : 'Debt', `${fmtTok(p.debt, dDec, 6)} ${p.market.debt}`],
          ...(p.borrowRatePerSecond !== null ? [['Borrow rate', `${aprText(p.borrowRatePerSecond)} · simple interest`] as [string, string]] : []),
          ['Liquidation threshold', `${fmtAmt(p.lt * 100n, 0)}%`],
          ['Oracle price', `${sign}${fmtAmt(priceWad(p), 0)} · ${ago(age)} ago${age > data!.maxOracleAge ? ' · stale' : ''}`],
          ['Liquidation price', liq ? `${sign}${fmtAmt(liq, 0)}` : '—'],
          ...(trig ? [[`Price at trigger ${fmtHf(policy!.params.trigger)}`, `${sign}${fmtAmt(trig, 0)}`] as [string, string]] : []),
          ['Protection', policy ? `Policy #${policy.id}` : 'None'],
          ['Available to borrow in the market', `${fmtTok(p.liquidity, dDec, 2)} ${p.market.debt}`],
          ['Market contract', <a key="m" className="link mono" href={explorerAddress(net, p.market.market)} target="_blank" rel="noreferrer">{p.market.market.slice(0, 6)}…{p.market.market.slice(-4)}</a>],
        ]} />
      </div>
    </Drawer>
  );
}

type Op = 'mint' | 'collateral' | 'withdraw' | 'borrow' | 'repay' | 'liquidate';
const OPS: [Op, string][] = [['mint', 'Get mcirBTC'], ['collateral', 'Add collateral'], ['borrow', 'Borrow'], ['repay', 'Repay'], ['withdraw', 'Remove collateral'], ['liquidate', 'Liquidate']];
/** A mock market with liquidations (v3) and a position below HF 1.00. */
const liquidatable = (p: PositionLive) => p.market.mock && p.borrowRatePerSecond !== null && p.hf !== null && p.hf < WAD;

type LimitState = { status: 'loading' | 'ok' | 'error'; limit: BorrowLimit | null; error?: string; block?: bigint };

/**
 * Borrow limit of a mock market, read on-chain at one block: the market's debt-token balance (liquidity) and the
 * wallet's collateral value, debt and LT. Re-read whenever the portfolio refresh sees a change, and on demand
 * (right before sending, and after a failed borrow) so a stale limit is never what decides.
 */
function useBorrowLimit(p: PositionLive, enabled: boolean, seen: bigint) {
  const { net, address } = useApp();
  const [state, setState] = useState<LimitState>({ status: 'loading', limit: null });
  const req = useRef(0);
  const seenRef = useRef(seen); // the block the page already shows: the limit must not come from an older one
  seenRef.current = seen;
  const reload = useCallback(async (): Promise<BorrowLimit | null> => {
    if (!address) return null;
    const id = ++req.current;
    setState((s) => ({ ...s, status: 'loading', error: undefined }));
    try {
      const c = readClient(net);
      const m = p.market.market;
      const blockNumber = await latestBlock(net, seenRef.current);
      const at = { blockNumber } as const;
      const [liquidity, cv, debt, lt] = await Promise.all([
        c.readContract({ ...at, address: net.tokens[p.market.debt].address, abi: erc20Abi, functionName: 'balanceOf', args: [m] }),
        c.readContract({ ...at, address: m, abi: mockMarketAbi, functionName: 'collateralValue', args: [address] }),
        c.readContract({ ...at, address: m, abi: mockMarketAbi, functionName: 'debtOf', args: [address] }),
        c.readContract({ ...at, address: m, abi: mockMarketAbi, functionName: 'lt' }),
      ]);
      const limit = borrowLimit({ collateralValue: cv[0], lt, debt, liquidity });
      if (id === req.current) setState({ status: 'ok', limit, block: blockNumber });
      return limit;
    } catch (e: any) {
      // Drop the last limit: a figure the form could not confirm must not be shown, used by Max, or checked against.
      if (id === req.current) setState({ status: 'error', limit: null, error: readError(e) });
      return null;
    }
  }, [address, net, p.market.market, p.market.debt]);
  useEffect(() => { if (enabled) reload(); }, [enabled, reload, p.liquidity, p.debt, p.collateralValue]);
  return { ...state, reload };
}

function ManageDrawer({ p, onClose, initialOp }: { p: PositionLive; onClose: () => void; initialOp?: Op }) {
  const { net, address } = useApp();
  const { data, send, busy, readOnly, run, clearRun } = usePortfolio();
  const policy = policyOf(p, data!.policies);
  const col = p.market.collateral;
  const ops = OPS.filter(([o]) => (o !== 'mint' || col.mintable) && (o !== 'liquidate' || liquidatable(p)));
  const [op, setOp] = useState<Op>(() => {
    const want = initialOp ?? (p.collateralWallet === 0n && p.collateral === 0n ? 'mint' : p.collateral === 0n ? 'collateral' : 'borrow');
    return want === 'mint' && !col.mintable ? 'collateral' : want;
  });
  const [amt, setAmt] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const debt = p.market.debt;
  const dDec = net.tokens[debt].decimals;
  const debtAddr = net.tokens[debt].address;
  const dec = op === 'mint' || op === 'collateral' || op === 'withdraw' ? col.decimals : dDec;
  const sym = dec === col.decimals ? col.symbol : debt;
  const value = parseAmount(amt, dec);

  // value of `value` collateral units in debt base units, at the current price
  const colValue = (u: bigint) => (p.collateral > 0n ? (p.collateralValue * u) / p.collateral : (u * p.price * 10n ** BigInt(dDec)) / (10n ** BigInt(col.decimals) * 10n ** BigInt(p.feedDecimals)));
  const maxBorrowAtHf1 = (() => { const cap = (p.collateralValue * p.lt) / WAD; return cap > p.debt ? cap - p.debt : 0n; })();
  const maxWithdraw = (() => {
    if (p.debt === 0n) return p.collateral;
    const need = (p.debt * WAD + p.lt - 1n) / p.lt; // collateral value required for HF 1.00
    if (p.collateralValue <= need || p.collateralValue === 0n) return 0n;
    return ((p.collateralValue - need) * p.collateral) / p.collateralValue;
  })();
  // USDC also pays the network fee on Arc, so a repayment leaves a little of it.
  const spendable = maxFunds(p.debtWallet, debt);
  const MINT_CAP = 10n ** BigInt(col.decimals); // 1 mcirBTC per mint keeps test positions small
  // Mock markets: the borrow limit comes from a fresh on-chain read. Other markets are read-only here.
  const checkBorrow = op === 'borrow' && p.market.mock;
  const lim = useBorrowLimit(p, checkBorrow, data!.block);
  // Exact, untruncated: "Available to borrow", the Max fill and the over-limit message must name the same value.
  const fmtDebt = (x: bigint) => `${exactAmount(x, dDec)} ${debt}`;
  const max = op === 'mint' ? MINT_CAP : op === 'collateral' ? p.collateralWallet : op === 'withdraw' ? maxWithdraw
    : op === 'borrow' ? (checkBorrow ? lim.limit?.available ?? 0n : maxBorrowAtHf1 < p.liquidity ? maxBorrowAtHf1 : p.liquidity)
    : op === 'liquidate' ? (maxLiquidation(p.debt) < p.debtWallet ? maxLiquidation(p.debt) : p.debtWallet)
    : (p.debt < spendable ? p.debt : spendable);
  const seized = op === 'liquidate' && value && value > 0n
    ? seizedFor(value, { debt: p.debt, collateral: p.collateral, price: p.price, feedDecimals: p.feedDecimals, collateralDecimals: col.decimals, debtDecimals: dDec })
    : null;

  const preview = value && value > 0n ? (
    op === 'borrow' ? hfAfter(p, value) : op === 'repay' ? hfAfter(p, -value) : op === 'liquidate' && seized !== null ? hfAfter(p, -value, -colValue(seized)) : op === 'collateral' ? hfAfter(p, 0n, colValue(value)) : op === 'withdraw' ? hfAfter(p, 0n, -colValue(value)) : undefined
  ) : undefined;
  const error = amt === '' ? null : value === null ? amountProblem(amt, dec) : value === 0n ? 'Enter an amount above zero'
    : op === 'borrow' && p.collateral === 0n ? `Add ${col.symbol} as collateral first`
    : checkBorrow ? (lim.limit ? borrowBlock(value, lim.limit, fmtDebt)?.message ?? null : null)
    : value > max ? ({ mint: 'Up to 1 mcirBTC per mint', collateral: `More than the ${col.symbol} in your wallet`, withdraw: value > p.collateral ? `More than the ${col.symbol} in this position` : 'Would drop the position below HF 1.00', borrow: maxBorrowAtHf1 < p.liquidity ? 'Would drop the position below HF 1.00' : 'More than the market can lend', repay: p.debt < spendable ? 'More than the debt' : value <= p.debtWallet ? 'Leave 0.10 USDC in the wallet for network fees' : 'More than your wallet balance', liquidate: maxLiquidation(p.debt) < p.debtWallet ? 'More than half of the debt (the close factor)' : 'More than your wallet balance' }[op]) : null;

  // Borrowing or removing collateral down to the edge is allowed by the market, so say plainly what it means.
  const riskier = (op === 'borrow' || op === 'withdraw') && !error && preview ? riskTier(preview, policy?.params.trigger) : null;
  const edge = riskier === 'critical';
  // After the action the policy may have too little, or too small a step, to send a repayment at all.
  const acts = policy?.status === 'active' && !policy.expired && !policyReach({
    debt: op === 'borrow' ? p.debt + (value ?? 0n) : p.debt, lt: p.lt, price: p.price,
    collateralValue: op === 'withdraw' ? p.collateralValue - colValue(value ?? 0n) : p.collateralValue,
  }, policy.params, policy.allocation, dDec).tooSmall;
  const room = preview && preview > (WAD * 1005n) / 1000n ? `${((1 - 1 / toNum(preview)) * 100).toFixed(1)} %` : null;

  // Borrow stays disabled until a limit has been read, and while that read has failed.
  const limitBlocked = checkBorrow && (!lim.limit || lim.status === 'error');

  // Interest that can be added between the page's read and the repayment (an hour at 10 % a year is 0.001 %).
  const payOffRoom = (() => { const x = p.debt / 50_000n + 10n; const spare = spendable > p.debt ? spendable - p.debt : 0n; return x < spare ? x : spare; })();

  // A Max typed a moment ago still means the whole debt once interest has moved it on.
  const payOff = op === 'repay' && value !== null && p.debt > 0n && value <= p.debt && p.debt - value <= payOffRoom;

  const submit = async () => {
    if (!value || error || !address || limitBlocked) return;
    setNote(null);
    if (checkBorrow) {
      // Re-read right before sending: liquidity may have moved since the limit was shown.
      const fresh = await lim.reload();
      if (!fresh) return;
      const blk = borrowBlock(value, fresh, fmtDebt);
      if (blk) { setNote(`${blk.message} The limit changed since it was shown; nothing was sent.`); return; }
    }
    const a = dec === col.decimals ? exactAmount(value, dec, 4) : fmtTok(value, dec, 2);
    const m = p.market.market;
    if (op === 'liquidate') {
      // Check on chain before any wallet step (the approve comes first): liquidatable now, and within the close factor.
      try {
        const [, , maxRepay] = await readClient(net).readContract({ address: m, abi: mockMarketAbi, functionName: 'previewLiquidation', args: [address, value] });
        if (maxRepay === 0n) { setNote('Not liquidatable at the latest block: the health factor is 1.00 or above. Nothing was sent.'); return; }
        if (value > maxRepay) { setNote(`One liquidation may repay at most ${fmtDebt(maxRepay)} now (half of the debt). Nothing was sent.`); return; }
      } catch {
        setNote('This market cannot liquidate: it was deployed before interest and liquidation were added. Nothing was sent.');
        return;
      }
    }
    let steps: TxStepDef[] = [];
    if (op === 'mint') steps = [{ label: `Mint ${a} test ${col.symbol}`, call: { address: col.address, abi: mockErc20Abi, functionName: 'mint', args: [address, value] } }];
    if (op === 'collateral') steps = [
      ...(p.collateralAllowance < value ? [{ label: `Approve ${a} ${col.symbol}`, call: { address: col.address, abi: erc20Abi, functionName: 'approve', args: [m, value] } }] : []),
      { label: `Deposit ${a} ${col.symbol} as collateral`, call: { address: m, abi: mockMarketAbi, functionName: 'depositCollateral', args: [value] } },
    ];
    if (op === 'withdraw') steps = [{ label: `Withdraw ${a} ${col.symbol}`, call: { address: m, abi: mockMarketAbi, functionName: 'withdrawCollateral', args: [value] } }];
    if (op === 'borrow') steps = [{ label: borrowStepLabel(value, { symbol: debt, decimals: dDec }), call: { address: m, abi: mockMarketAbi, functionName: 'borrow', args: [value] } }];
    if (op === 'repay') steps = [
      ...(p.debtAllowance < value + (payOff ? payOffRoom : 0n) ? [{ label: `Approve ${a} ${debt}`, call: { address: debtAddr as Address, abi: erc20Abi, functionName: 'approve', args: [m, value + (payOff ? payOffRoom : 0n)] } }] : []),
      payOff
        // The whole debt: interest grew since the page read it and the market refuses more than the debt, so the exact
        // amount is read right before this step.
        ? { label: `Repay the whole debt, ${a} ${debt}`, call: async () => {
            const owed = await readClient(net).readContract({ address: m, abi: mockMarketAbi, functionName: 'debtOf', args: [address] });
            return { address: m, abi: mockMarketAbi, functionName: 'repay', args: [address, owed > 0n && owed <= value + payOffRoom ? owed : value] };
          } }
        : { label: `Repay ${a} ${debt}`, call: { address: m, abi: mockMarketAbi, functionName: 'repay', args: [address, value] } },
    ];
    // Liquidates the connected wallet's own position (anyone may call liquidate; the market re-checks HF < 1.00).
    if (op === 'liquidate') steps = [
      ...(p.debtAllowance < value ? [{ label: `Approve ${a} ${debt}`, call: { address: debtAddr as Address, abi: erc20Abi, functionName: 'approve', args: [m, value] } }] : []),
      { label: `Liquidate: repay ${a} ${debt}`, call: { address: m, abi: mockMarketAbi, functionName: 'liquidate', args: [address, value] } },
    ];
    const ok = await send(OPS.find((o) => o[0] === op)![1], steps);
    if (ok) { setAmt(''); return; }
    if (checkBorrow) {
      // InsufficientLiquidity (or Unhealthy) between the check and the block: reload the limit so the user can retry within it.
      const after = await lim.reload();
      if (after) {
        const blk = borrowBlock(value, after, fmtDebt);
        if (blk) setNote(`${blk.message} The limit was reloaded; enter an amount within it and try again.`);
      }
    }
  };

  return (
    <Drawer open onClose={onClose} title={`${col.symbol} / ${debt} position`} sub={p.market.label.includes(net.label) ? p.market.label : `${p.market.label} · ${net.label}`}
      footer={<button className="btn btn-primary btn-block" onClick={submit} disabled={busy || readOnly || !value || !!error || limitBlocked}
        title={readOnly ? READ_ONLY_REASON : undefined}>{busy ? 'Waiting for the current transaction…' : `${OPS.find((o) => o[0] === op)![1]}${edge ? ' anyway' : ''}`}</button>}>
      <div className="stack">
        <div className="segmented is-wrap" role="group" aria-label="Position action">
          {ops.map(([k, l]) => <button key={k} aria-pressed={op === k} onClick={() => { setOp(k); setAmt(''); setNote(null); if (run?.done) clearRun(); }}>{l}</button>)}
        </div>
        {!net.readOnly && !col.mintable && p.collateralWallet === 0n && p.collateral === 0n && (
          <Notice tone="neutral" title="Get testnet cirBTC from Circle">
            This market takes Circle&apos;s official testnet cirBTC (<a className="link" href={explorerAddress(net, col.address)} target="_blank" rel="noreferrer">{col.address.slice(0, 6)}…{col.address.slice(-4)}&nbsp;↗</a>).
            Request it from the <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">Circle faucet&nbsp;↗</a> (choose Arc Testnet), or use an mcirBTC market, where you can mint test collateral.
          </Notice>
        )}
        <AmountField label="Amount" value={amt} onChange={(v) => { setAmt(v); setNote(null); }} symbol={sym} decimals={dec} max={max}
          shortcuts maxLabel={op === 'borrow' || (op === 'withdraw' && p.debt > 0n) ? 'Max, at the limit' : 'Max'}
          error={error} disabled={busy || readOnly}
          hint={op === 'mint' ? 'mcirBTC is a test token with no value. Anyone can mint it on testnet.'
            : op === 'borrow' ? (!policy ? undefined : policy.expired ? 'Protection for this loan has ended: nothing repays it.' : policy.status === 'paused' ? 'Protection for this loan is paused: nothing repays it until you resume it.' : <>At health factor {fmtHf(policy.params.trigger)} or below, your protection repays part of the debt.</>)
            : op === 'repay' ? (payOff ? 'Clears the loan, with the interest added until it is sent.' : 'Approves this exact amount, then repays it.')
            : op === 'liquidate' ? 'Anyone may liquidate below HF 1.00. Here the connected wallet liquidates its own position: it repays up to half of the debt and receives collateral worth 5 % more. The market re-checks the health factor; the transaction is simulated before the wallet opens.'
            : undefined} />
        {seized !== null && (
          <Kv items={[['Collateral received', `${fmtTok(seized, col.decimals, 8)} ${col.symbol}`], ['Debt repaid', `${fmtTok(value!, dDec, 6)} ${debt}`]]} />
        )}
        {checkBorrow && (
          <div className="inset stack-sm" aria-live="polite">
            <div className="between">
              <span className="small">Available to borrow</span>
              <strong className="num">{lim.limit ? fmtDebt(lim.limit.available) : lim.status === 'error' ? '—' : <SkeletonText label="Reading the borrow limit" />}</strong>
            </div>
            {lim.status === 'error' ? (
              <div className="between">
                <span className="tiny t-danger" role="alert">Could not read the borrow limit: {lim.error}</span>
                <button className="btn btn-secondary btn-sm" onClick={() => lim.reload()}>Retry</button>
              </div>
            ) : lim.limit ? (
              <span className="tiny muted">
                {lim.limit.limitedBy === 'liquidity' ? 'Limited by market liquidity' : 'Limited by your collateral at health factor 1.00'}
                {' '}· market liquidity {fmtDebt(lim.limit.liquidity)} · collateral allows {fmtDebt(lim.limit.byCollateral)}
                {lim.status === 'loading' ? ' · refreshing…' : lim.block ? ` · block ${lim.block.toString()}` : ''}
              </span>
            ) : <span className="tiny muted">Reading market liquidity and your collateral on-chain…</span>}
          </div>
        )}
        {note && <Notice tone="danger" role="alert" title={op === 'liquidate' ? 'Liquidation not sent' : 'Borrow did not go through'}>{note}</Notice>}
        {edge && (
          <Notice tone="danger" role="alert" title="This leaves the loan at the edge of liquidation">
            {room ? <>If {col.symbol} falls about {room}, anyone can liquidate it.</> : 'Any price fall lets anyone liquidate it.'} {op === 'borrow' ? 'Borrow less' : 'Remove less'} to keep room for a price fall.
          </Notice>
        )}
        {(riskier === 'risk') && (
          <Notice tone="warning" role="status" title={acts ? 'This reaches your protection trigger' : policy ? 'Your protection would not act' : 'Little room for a price fall'}>
            {acts ? <>A repayment can be sent right after, from this loan&apos;s protection funds.</> : policy ? <>It is off, or its funds or settings allow only a repayment under 2.00, which is not sent. If {col.symbol} falls about {room}, the loan can be liquidated.</> : <>If {col.symbol} falls about {room}, the loan can be liquidated.</>}
          </Notice>
        )}
        {preview !== undefined && !error && (
          <Kv items={[['Health factor now', <HfValue key="a" hf={p.hf} trigger={policy?.params.trigger} />], ['After this action', <HfValue key="b" hf={preview} trigger={policy?.params.trigger} />]]} />
        )}
        <Kv items={[
          [`${col.symbol} in wallet`, exactAmount(p.collateralWallet, col.decimals, 4)],
          [`${debt} in wallet`, fmtTok(p.debtWallet, dDec, 2)],
          ['Collateral locked', `${exactAmount(p.collateral, col.decimals, 4)} ${col.symbol}`],
          ['Debt', `${fmtTok(p.debt, dDec, 2)} ${debt}`],
        ]} />
        <TxPanel scoped />
      </div>
    </Drawer>
  );
}
