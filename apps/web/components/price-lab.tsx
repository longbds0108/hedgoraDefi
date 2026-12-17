'use client';

import { useState } from 'react';
import { mockFeedAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { STABLE_SIGN, explorerAddress } from '@/lib/chain';
import { SKIP_TEXT, type PositionLive } from '@/lib/hedgora';
import { FEED_NOTE } from '@/lib/integration-status';
import { usePortfolio } from '@/lib/portfolio';
import { fmtAmt, fmtHf } from '@/lib/risk';
import { ago, fmtTok, parseAmount, priceWad } from './hedgora-ui';
import { byRisk } from './loan-view';
import { HfValue, Kv } from './ui';

const PRESETS = [-30, -20, -10, 10];

/**
 * Testnet-only control of the mock price feeds, for proof runs. Only the feed owner can set a price, so only the feed
 * owner sees it. The Pyth Pro relays own the feeds otherwise (keeper/README.md), and then nobody does.
 */
export function PriceLab() {
  const { net, address } = useApp();
  const { data } = usePortfolio();
  const [open, setOpen] = useState(true);
  if (!data || !address) return null;
  const owned = data.positions.filter((p) => p.market.mock && p.feedOwner.toLowerCase() === address.toLowerCase()).sort(byRisk);
  // Two markets share each feed: one control per feed, on the owner's riskiest loan there.
  const feeds = owned.filter((p, i) => owned.findIndex((q) => q.market.feed.toLowerCase() === p.market.feed.toLowerCase()) === i);
  if (!feeds.length) return null;
  return (
    <details id="price-lab" className="card fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><h2 className="card-title">Testnet price lab</h2></summary>
      <div className="stack mt-2">
      <p className="small secondary measure">Move the mock cirBTC price and watch the keeper respond. Two markets share each feed, so a change moves every position on both. Mock feeds only, never a real oracle. {FEED_NOTE}</p>
      <div className="grid-2">{feeds.map((p) => <FeedControl key={p.market.feed} p={p} />)}</div>
      <p className="tiny muted m-0">
        The keeper acts on its next round when a policy&apos;s health factor is at or below its trigger and the price is fresh (younger than {ago(data.maxOracleAge)}).
        Prices older than that block execution on purpose. {net.label} only.
      </p>
      </div>
    </details>
  );
}

function FeedControl({ p }: { p: PositionLive }) {
  const { net } = useApp();
  const { data, send, busy, readOnly } = usePortfolio();
  const [val, setVal] = useState('');
  const sign = STABLE_SIGN[p.market.debt];
  const dec = p.feedDecimals;
  const age = data!.blockTime - p.priceUpdatedAt;
  const stale = age > data!.maxOracleAge;
  const next = parseAmount(val, dec);
  const policy = data!.policies.find((x) => x.id === p.livePolicyId);

  // HF scales linearly with the collateral price.
  const hfAt = (price: bigint) => (p.hf === null || p.price === 0n ? null : (p.hf * price) / p.price);
  const nextHf = next ? hfAt(next) : null;
  const crosses = policy && nextHf !== null && nextHf <= policy.params.trigger;

  const set = (price: bigint, label: string) => send(`${label} · cirBTC/${p.market.debt}`, [{
    label: `Set mock price to ${sign}${fmtTok(price, dec, 0)}`,
    call: { address: p.market.feed, abi: mockFeedAbi, functionName: 'setPrice', args: [price] },
  }]).then((ok) => { if (ok) setVal(''); });

  return (
    <div className="stack-sm price-feed">
      <div className="between"><strong>cirBTC / {p.market.debt === 'USDC' ? 'USD' : 'EUR'}</strong>
        <a className="link tiny" href={explorerAddress(net, p.market.feed)} target="_blank" rel="noreferrer">Feed&nbsp;↗</a></div>
      <Kv items={[
        ['Price', <span key="p" className={stale ? 't-warning' : undefined}>{sign}{fmtAmt(priceWad(p), 0)} · {ago(age)} ago{stale ? ' · stale' : ''}</span>],
        ['Your HF on ' + p.market.collateral.symbol + ' / ' + p.market.debt, <HfValue key="h" hf={p.hf} trigger={policy?.params.trigger} />],
      ]} />
      <div className="segmented" role="group" aria-label="Price change presets">
        {PRESETS.map((d) => (
          <button key={d} disabled={busy || readOnly} onClick={() => setVal(fmtTok((p.price * BigInt(100 + d)) / 100n, dec, 0).replace(/,/g, ''))}>{d > 0 ? '+' : ''}{d}%</button>
        ))}
      </div>
      <div className="input-group">
        <input inputMode="decimal" placeholder={`New price in ${p.market.debt === 'USDC' ? 'USD' : 'EUR'}`} aria-label="New mock price" value={val} onChange={(e) => setVal(e.target.value)} disabled={busy || readOnly} />
        <span className="suffix">{sign}</span>
      </div>
      {next !== null && next > 0n && p.hf === null && (
        <p className="tiny m-0">You have no debt on this market. The new price applies to every position on it, so other wallets&apos; policies react the same way.</p>
      )}
      {next !== null && next > 0n && p.hf !== null && (
        <p className="tiny m-0">
          At {sign}{fmtTok(next, dec, 0)} your HF here becomes <HfValue hf={nextHf} trigger={policy?.params.trigger} />.
          {policy ? (crosses ? <> At or below trigger {fmtHf(policy.params.trigger)}: the keeper repays on its next round{policy.quote?.skip === 'Cooldown' ? ', after the cooldown ends' : ''}.</> : <> Above trigger {fmtHf(policy.params.trigger)}: no repayment.</>) : ' No policy protects this position.'}
        </p>
      )}
      <div className="row-wrap">
        <button className="btn btn-primary btn-sm" disabled={busy || readOnly || !next || next <= 0n} onClick={() => next && set(next, 'Set mock price')}>Set price</button>
        <button className="btn btn-secondary btn-sm" disabled={busy || readOnly || p.price <= 0n} onClick={() => set(p.price, 'Refresh mock price')} title="Re-post the same price so it is fresh again">Refresh same price</button>
      </div>
      {policy?.quote && policy.quote.skip !== 'None' && policy.quote.skip !== 'AboveTrigger' && <p className="tiny muted m-0">Policy #{policy.id.toString()} right now: {SKIP_TEXT[policy.quote.skip]}</p>}
    </div>
  );
}
