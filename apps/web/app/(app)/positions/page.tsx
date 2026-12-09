'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { erc20Abi, type Address } from 'viem';
import { PageHeader } from '@/components/app-shell';
import { SourceGate } from '@/components/source-gate';
import { AmountField, BlockStamp, LiveData, TxPanel, ago, fmtTok, hfAfter, oracleAge, parseAmount, priceAtHf, priceWad } from '@/components/hedgora-ui';
import { Drawer, EmptyState, HfValue, Kv, Notice, Pair, PolicyBadge, RiskBadge } from '@/components/ui';
import { ILayers, IShield } from '@/components/icons';
import { PriceLab } from '@/components/price-lab';
import { mockErc20Abi, mockMarketAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { READ_ONLY_REASON, STABLE_SIGN, explorerAddress } from '@/lib/chain';
import { WAD, type PositionLive } from '@/lib/hedgora';
import { usePortfolio, type TxStepDef } from '@/lib/portfolio';
import { fmtAmt, fmtHf } from '@/lib/risk';

export default function PositionsPage() {
  return (
    <div className="page-container">
      <PageHeader title="Positions" sub="Loans read from lending markets that have a registered Hedgora adapter." actions={<BlockStamp />} />
      <SourceGate what="your positions" live={<LiveData what="your positions"><PositionsLive /></LiveData>} />
    </div>
  );
}

function PositionsLive() {
  const { net } = useApp();
  const { data } = usePortfolio();
  const [open, setOpen] = useState<string | null>(null);
  const [initialOp, setInitialOp] = useState<Op | undefined>();
  // Deep links from the getting-started guide: /positions?manage=cirbtc-usdc&op=collateral
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const k = q.get('manage'), op = q.get('op') as Op | null;
    if (k && net.markets.some((m) => m.key === k)) { setOpen(k); if (op && OPS.some(([o]) => o === op)) setInitialOp(op); }
    if (window.location.hash === '#price-lab') setTimeout(() => document.getElementById('price-lab')?.scrollIntoView({ behavior: 'smooth' }), 300);
  }, [net.markets]);
  if (!net.markets.length) return <div className="card"><EmptyState icon={<ILayers />} title="No lending adapter on this network" body={`No market with a registered Hedgora adapter is configured for ${net.label}.`} /></div>;
  const current = data!.positions.find((p) => p.market.key === open) ?? null;
  return (
    <div className="stack">
      <TxPanel />
      {net.markets.some((m) => m.mock) && (
        <Notice tone="warning" title="Testnet mock market, not a real lending protocol">
          Hedgora&apos;s own test markets: lock Circle&apos;s testnet cirBTC (from the <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">Circle faucet ↗</a>),
          or mcirBTC, a test token anyone can mint, as collateral and borrow real Arc Testnet USDC or EURC.
          No interest and no liquidations. The price comes from a testnet mock feed, because no fresh BTC oracle is published on Arc Testnet
          (<Link className="link" href="/docs#sources">why</Link>). It exists so the protection flow can be tried end to end.
        </Notice>
      )}
      <div className="grid-2">{data!.positions.map((p) => <PositionCard key={p.market.key} p={p} onManage={() => setOpen(p.market.key)} />)}</div>
      {!net.readOnly && <PriceLab />}
      {current && <ManageDrawer p={current} initialOp={initialOp} onClose={() => { setOpen(null); setInitialOp(undefined); }} />}
    </div>
  );
}

function PositionCard({ p, onManage }: { p: PositionLive; onManage: () => void }) {
  const { net } = useApp();
  const { data } = usePortfolio();
  const policy = data!.policies.find((x) => x.id === p.livePolicyId);
  const dDec = net.tokens[p.market.debt].decimals;
  const sign = STABLE_SIGN[p.market.debt];
  const age = oracleAge(p, data!.blockTime);
  const stale = age > data!.maxOracleAge;
  const liq = priceAtHf(p, WAD);
  const trig = policy ? priceAtHf(p, policy.params.trigger) : null;
  const empty = p.collateral === 0n && p.debt === 0n;
  return (
    <div className="card stack">
      <div className="card-header" style={{ marginBottom: 0 }}>
        <Pair c={{ symbol: p.market.collateral.symbol, color: '#f7931a' }} d={{ symbol: p.market.debt, color: '#2775ca' }} sub={<>{p.market.label}{p.market.mock ? ' · testnet' : ''}</>} />
        {empty ? <span className="badge">No position</span> : <RiskBadge hf={p.hf} trigger={policy?.params.trigger} showHf />}
      </div>
      {empty ? (
        <p className="muted" style={{ margin: 0 }}>No collateral or debt in this market yet. Open a test position to try protection.</p>
      ) : (
        <Kv items={[
          ['Collateral', `${fmtTok(p.collateral, p.market.collateral.decimals, 4)} ${p.market.collateral.symbol} · ${sign}${fmtTok(p.collateralValue, dDec, 2)}`],
          ['Debt', `${fmtTok(p.debt, dDec, 2)} ${p.market.debt}`],
          ['Health factor', <HfValue key="h" hf={p.hf} trigger={policy?.params.trigger} />],
          ['Liquidation threshold', `${fmtAmt(p.lt * 100n, 0)}%`],
          ['Oracle price', <span key="o" className={stale ? 't-warning' : undefined}>{sign}{fmtAmt(priceWad(p), 0)} · {ago(age)} ago{stale ? ' · stale' : ''}</span>],
          ['HF 1.00 at price', liq ? `${sign}${fmtAmt(liq, 0)}` : '—'],
          ...(trig ? [[`Trigger ${fmtHf(policy!.params.trigger)} at price`, `${sign}${fmtAmt(trig, 0)}`] as [string, string]] : []),
          ['Protection', policy ? <Link key="p" href="/protection" className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><PolicyBadge status={policy.expired ? 'expired' : policy.status === 'none' ? 'revoked' : policy.status} /> #{policy.id.toString()}</Link> : <PolicyBadge key="p" status="none" />],
        ]} />
      )}
      {stale && !empty && <p className="tiny t-warning" style={{ margin: 0 }}>The price is older than the {ago(data!.maxOracleAge)} limit, so the keeper cannot act until the feed is updated.</p>}
      <div className="row-wrap">
        <button className="btn btn-secondary" onClick={onManage}>{empty ? 'Open test position' : 'Manage position'}</button>
        {!policy && p.debt > 0n && !net.readOnly && <Link className="btn btn-primary" href={`/protection?create=${p.market.key}`}><IShield size={16} />Protect</Link>}
        <a className="link tiny" style={{ marginLeft: 'auto' }} href={explorerAddress(net, p.market.market)} target="_blank" rel="noreferrer">Market ↗</a>
      </div>
    </div>
  );
}

type Op = 'mint' | 'collateral' | 'withdraw' | 'borrow' | 'repay';
const OPS: [Op, string][] = [['mint', 'Get mcirBTC'], ['collateral', 'Add collateral'], ['borrow', 'Borrow'], ['repay', 'Repay'], ['withdraw', 'Remove collateral']];

function ManageDrawer({ p, onClose, initialOp }: { p: PositionLive; onClose: () => void; initialOp?: Op }) {
  const { net, address } = useApp();
  const { send, busy, readOnly } = usePortfolio();
  const col = p.market.collateral;
  const ops = OPS.filter(([o]) => o !== 'mint' || col.mintable);
  const [op, setOp] = useState<Op>(() => {
    const want = initialOp ?? (p.collateralWallet === 0n && p.collateral === 0n ? 'mint' : p.collateral === 0n ? 'collateral' : 'borrow');
    return want === 'mint' && !col.mintable ? 'collateral' : want;
  });
  const [amt, setAmt] = useState('');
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
  const MINT_CAP = 10n ** BigInt(col.decimals); // 1 mcirBTC per mint keeps test positions small
  const max = op === 'mint' ? MINT_CAP : op === 'collateral' ? p.collateralWallet : op === 'withdraw' ? maxWithdraw
    : op === 'borrow' ? (maxBorrowAtHf1 < p.liquidity ? maxBorrowAtHf1 : p.liquidity) : (p.debt < p.debtWallet ? p.debt : p.debtWallet);

  const preview = value && value > 0n ? (
    op === 'borrow' ? hfAfter(p, value) : op === 'repay' ? hfAfter(p, -value) : op === 'collateral' ? hfAfter(p, 0n, colValue(value)) : op === 'withdraw' ? hfAfter(p, 0n, -colValue(value)) : undefined
  ) : undefined;
  const error = amt === '' ? null : value === null ? 'Enter a valid amount' : value === 0n ? 'Enter an amount above zero'
    : value > max ? ({ mint: 'Up to 1 mcirBTC per mint', collateral: `More than the ${col.symbol} in your wallet`, withdraw: 'Would drop the position below HF 1.00', borrow: maxBorrowAtHf1 < p.liquidity ? 'Would drop the position below HF 1.00' : 'More than the market can lend', repay: p.debt < p.debtWallet ? 'More than the debt' : 'More than your wallet balance' }[op]) : null;

  const submit = async () => {
    if (!value || error || !address) return;
    const a = fmtTok(value, dec, dec === col.decimals ? 4 : 2);
    const m = p.market.market;
    let steps: TxStepDef[] = [];
    if (op === 'mint') steps = [{ label: `Mint ${a} test ${col.symbol}`, call: { address: col.address, abi: mockErc20Abi, functionName: 'mint', args: [address, value] } }];
    if (op === 'collateral') steps = [
      ...(p.collateralAllowance < value ? [{ label: `Approve ${a} ${col.symbol}`, call: { address: col.address, abi: erc20Abi, functionName: 'approve', args: [m, value] } }] : []),
      { label: `Deposit ${a} ${col.symbol} as collateral`, call: { address: m, abi: mockMarketAbi, functionName: 'depositCollateral', args: [value] } },
    ];
    if (op === 'withdraw') steps = [{ label: `Withdraw ${a} ${col.symbol}`, call: { address: m, abi: mockMarketAbi, functionName: 'withdrawCollateral', args: [value] } }];
    if (op === 'borrow') steps = [{ label: `Borrow ${a} ${debt}`, call: { address: m, abi: mockMarketAbi, functionName: 'borrow', args: [value] } }];
    if (op === 'repay') steps = [
      ...(p.debtAllowance < value ? [{ label: `Approve ${a} ${debt}`, call: { address: debtAddr as Address, abi: erc20Abi, functionName: 'approve', args: [m, value] } }] : []),
      { label: `Repay ${a} ${debt}`, call: { address: m, abi: mockMarketAbi, functionName: 'repay', args: [address, value] } },
    ];
    if (await send(OPS.find((o) => o[0] === op)![1], steps)) setAmt('');
  };

  return (
    <Drawer open onClose={onClose} title={`${col.symbol} / ${debt} position`} sub={`${p.market.label} · ${net.label}`}
      footer={<button className="btn btn-primary btn-block" onClick={submit} disabled={busy || readOnly || !value || !!error}
        title={readOnly ? READ_ONLY_REASON : undefined}>{busy ? 'Waiting for the current transaction…' : OPS.find((o) => o[0] === op)![1]}</button>}>
      <div className="stack">
        <div className="segmented" role="group" aria-label="Position action">
          {ops.map(([k, l]) => <button key={k} aria-pressed={op === k} onClick={() => { setOp(k); setAmt(''); }}>{l}</button>)}
        </div>
        {!col.mintable && p.collateralWallet === 0n && p.collateral === 0n && (
          <Notice tone="neutral" title="Get testnet cirBTC from Circle">
            This market takes Circle&apos;s official testnet cirBTC (<a className="link" href={explorerAddress(net, col.address)} target="_blank" rel="noreferrer">{col.address.slice(0, 6)}…{col.address.slice(-4)} ↗</a>).
            Request it from the <a className="link" href={net.funding.url} target="_blank" rel="noreferrer">Circle faucet ↗</a> (choose Arc Testnet), or use the mcirBTC fallback market, where you can mint test collateral.
          </Notice>
        )}
        <AmountField label="Amount" value={amt} onChange={setAmt} symbol={sym} decimals={dec} max={max} maxLabel={op === 'borrow' || op === 'withdraw' ? 'Max at HF 1.00' : 'Max'}
          error={error} disabled={busy || readOnly}
          hint={op === 'mint' ? 'mcirBTC is a test token with no value. Anyone can mint it on testnet.'
            : op === 'borrow' ? <>Borrowing below your policy trigger lets the keeper repay from your reserve. Market liquidity: {fmtTok(p.liquidity, dDec, 2)} {debt}.</>
            : op === 'repay' ? 'Approves this exact amount, then repays it.' : undefined} />
        {preview !== undefined && (
          <Kv items={[['Health factor now', <HfValue key="a" hf={p.hf} />], ['After this action', <HfValue key="b" hf={preview} />]]} />
        )}
        <Kv items={[
          [`${col.symbol} in wallet`, fmtTok(p.collateralWallet, col.decimals, 4)],
          [`${debt} in wallet`, fmtTok(p.debtWallet, dDec, 2)],
          ['Collateral locked', `${fmtTok(p.collateral, col.decimals, 4)} ${col.symbol}`],
          ['Debt', `${fmtTok(p.debt, dDec, 2)} ${debt}`],
        ]} />
        <TxPanel />
      </div>
    </Drawer>
  );
}
