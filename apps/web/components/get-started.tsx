'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '@/lib/app-state';
import { usePortfolio } from '@/lib/portfolio';
import { ICheck, IClose } from './icons';

interface Step { key: string; title: string; body: ReactNode; done: boolean; action?: ReactNode }

/**
 * Testnet onboarding: each step is ticked from on-chain state, never from clicks.
 * Hidden once dismissed (per wallet) or when there is no testnet market to try.
 */
export function GetStarted() {
  const { net, address } = useApp();
  const { data } = usePortfolio();
  const storeKey = `hedgora:onboarding:${net.id}:${address ?? ''}`;
  const [hidden, setHidden] = useState(true);
  useEffect(() => { setHidden(localStorage.getItem(storeKey) === 'hidden'); }, [storeKey]);
  if (!data || hidden || !net.markets.some((m) => m.mock)) return null;

  const touched = data.positions.find((p) => p.debt > 0n) ?? data.positions.find((p) => p.collateral > 0n || p.collateralWallet > 0n) ?? data.positions[0];
  const key = touched.market.key;
  const debtAsset = touched.market.debt;
  const hasGas = data.reserves.USDC.wallet > 0n;
  const hasStable = data.reserves[debtAsset].wallet > 0n || data.reserves[debtAsset].free + data.reserves[debtAsset].allocated > 0n;
  const minted = data.positions.some((p) => p.collateralWallet > 0n || p.collateral > 0n);
  const locked = data.positions.some((p) => p.collateral > 0n);
  const borrowed = data.positions.some((p) => p.debt > 0n);
  const funded = data.positions.some((p) => p.debt > 0n && data.reserves[p.market.debt].free + data.reserves[p.market.debt].allocated > 0n);
  const protectedPos = data.positions.some((p) => p.debt > 0n && p.livePolicyId !== 0n);
  const keeperActed = data.policies.some((p) => p.lastExecutedAt > 0);
  const owner = data.positions.some((p) => address && p.feedOwner.toLowerCase() === address.toLowerCase());

  const steps: Step[] = [
    { key: 'faucet', title: 'Get testnet USDC and EURC', done: hasGas && hasStable,
      body: 'USDC pays gas on Arc. The faucet sends both stablecoins for free. Holding USDC on another testnet? Top up through CCTP.',
      action: <a className="btn btn-secondary btn-sm" href={net.funding.url} target="_blank" rel="noreferrer">Open faucet ↗</a> },
    { key: 'mint', title: 'Get cirBTC collateral', done: minted,
      body: 'Circle\'s testnet cirBTC comes from the Circle faucet (Arc Testnet). No cirBTC? The fallback market takes mcirBTC, a test token you can mint.',
      action: touched.market.collateral.mintable
        ? <Link className="btn btn-secondary btn-sm" href={`/positions?manage=${key}&op=mint`}>Mint mcirBTC</Link>
        : <a className="btn btn-secondary btn-sm" href={net.funding.url} target="_blank" rel="noreferrer">Circle faucet ↗</a> },
    { key: 'lock', title: 'Lock it as collateral', done: locked,
      body: `Deposit ${touched.market.collateral.symbol} into the test lending market.`,
      action: <Link className="btn btn-secondary btn-sm" href={`/positions?manage=${key}&op=collateral`}>Add collateral</Link> },
    { key: 'borrow', title: 'Borrow a stablecoin', done: borrowed,
      body: 'Borrow close to your future trigger to see protection act sooner.',
      action: <Link className="btn btn-secondary btn-sm" href={`/positions?manage=${key}&op=borrow`}>Borrow</Link> },
    { key: 'reserve', title: `Fund a ${debtAsset} reserve`, done: funded,
      body: 'Protection repays from a reserve in the same stablecoin as the debt.',
      action: <Link className="btn btn-secondary btn-sm" href="/reserve">Deposit</Link> },
    { key: 'policy', title: 'Create a protection policy', done: protectedPos,
      body: 'Set trigger, target and limits; allocate part of the reserve.',
      action: <Link className="btn btn-secondary btn-sm" href={`/protection?create=${key}`}>Create policy</Link> },
    { key: 'keeper', title: 'See protection repay', done: keeperActed,
      body: owner ? 'You own the mock price feeds: lower the price in the Price lab and watch the next keeper round.' : 'When the health factor reaches your trigger, the Hedgora keeper (or anyone) executes the policy and the contract repays from the allocation. Results appear in Activity.',
      action: owner ? <Link className="btn btn-secondary btn-sm" href="/positions#price-lab">Price lab</Link> : <Link className="btn btn-secondary btn-sm" href="/activity">Activity</Link> },
  ];
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const hide = () => { localStorage.setItem(storeKey, 'hidden'); setHidden(true); };

  return (
    <section className="card onboarding" aria-label="Get started on testnet">
      <div className="card-header">
        <div>
          <div className="card-title">{done === steps.length ? 'You have tried the full protection flow' : 'Get started on Arc Testnet'}</div>
          <div className="card-sub">{done} of {steps.length} steps done · ticked from on-chain state</div>
        </div>
        <button className="icon-btn" onClick={hide} aria-label="Hide the getting started guide"><IClose size={16} /></button>
      </div>
      <div className="onb-bar" aria-hidden><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <ol className="onb-steps">
        {steps.map((s, i) => (
          <li key={s.key} data-done={s.done} data-next={next?.key === s.key}>
            <span className="onb-dot" aria-hidden>{s.done ? <ICheck size={12} /> : i + 1}</span>
            <div className="onb-text"><strong>{s.title}</strong><span className="tiny muted">{s.body}</span></div>
            {!s.done && next?.key === s.key && s.action}
            <span className="sr-only">{s.done ? 'done' : 'not done'}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
