'use client';

/**
 * Policies and reserve balances on the older testnet cores (lib/deployment.ts, legacyCores). The app never creates a
 * policy there. For each core it lets the owner:
 *  1. stop a live policy (revokePolicy: the allocation returns to that core's reserve),
 *  2. withdraw the reserve (withdraw),
 *  3. copy the terms to the active core (migrateTerms), so Protect Loan opens with them. A limit too small for a
 *     2.00 repayment plus its fee is raised to the smallest value that works, and the card says so.
 */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { createPublicClient, http, type Address } from 'viem';
import { protectionManagerAbi, reserveVaultAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { TESTNET_LEGACY, TESTNET_VERSION, explorerAddress } from '@/lib/chain';
import type { LegacyCore } from '@/lib/deployment';
import { migrateTerms, parsePrefills, PREFILL_KEY, savePrefill, type MigratedTerms } from '@/lib/migration';
import { usePortfolio, type TxStepDef } from '@/lib/portfolio';
import { fmtMoney } from '@/lib/presets';
import { Notice } from '@/components/ui';

type Sym = 'USDC' | 'EURC';
interface OldPolicy {
  id: bigint; sym: Sym; status: 'active' | 'paused'; allocation: bigint;
  params: { adapter: Address; positionId: `0x${string}`; trigger: bigint; target: bigint; maxPerExecution: bigint; dailyLimit: bigint; cooldown: number; expiry: bigint; tipBps: number; tipMax: bigint };
}
interface OldState { policies: OldPolicy[]; free: Record<Sym, bigint> }

export function PreviousVersion() {
  const { net, address } = useApp();
  if (net.id !== 'testnet' || !address || TESTNET_LEGACY.length === 0) return null;
  return <>{TESTNET_LEGACY.map((core) => <LegacyCard key={core.version} core={core} />)}</>;
}

function LegacyCard({ core }: { core: LegacyCore }) {
  const { net, address } = useApp();
  const { send, busy, readOnly } = usePortfolio();
  const [state, setState] = useState<OldState | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const pm = core.protectionManager;
  const vault = core.reserveVault;
  const active = net.deployed && TESTNET_VERSION > core.version;

  const load = useCallback(async () => {
    if (!address) { setState(null); return; }
    const c = createPublicClient({ chain: net.chain, transport: http(net.rpc, { retryCount: 2 }) });
    const tokens = (['USDC', 'EURC'] as const).map((sym) => ({ sym, address: net.tokens[sym].address as Address }));
    const ids = await c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'policiesOf', args: [address] });
    const policies: OldPolicy[] = [];
    for (const id of ids) {
      const p = await c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'policy', args: [id] });
      if (p.status !== 1 && p.status !== 2) continue; // only Active (1) or Paused (2) can be revoked
      const allocation = await c.readContract({ address: vault, abi: reserveVaultAbi, functionName: 'allocation', args: [id] });
      const sym = tokens.find((t) => t.address.toLowerCase() === p.token.toLowerCase())?.sym;
      if (sym) policies.push({ id, sym, status: p.status === 1 ? 'active' : 'paused', allocation, params: p.params as OldPolicy['params'] });
    }
    const free = { USDC: 0n, EURC: 0n } as Record<Sym, bigint>;
    for (const t of tokens) free[t.sym] = await c.readContract({ address: vault, abi: reserveVaultAbi, functionName: 'freeBalance', args: [address, t.address] });
    setState({ policies, free });
  }, [address, net, pm, vault]);

  useEffect(() => { load().catch(() => setState(null)); }, [load]);

  if (!state || (state.policies.length === 0 && state.free.USDC === 0n && state.free.EURC === 0n)) return null;
  const cash = (x: bigint, sym: Sym) => fmtMoney(x, sym, net.tokens[sym].decimals, 2);

  /** Revoke every live policy on this core, then withdraw everything its reserve holds for this wallet, per token. */
  const stopAll = async () => {
    const steps: TxStepDef[] = state.policies.map((p) => ({
      label: `Stop v${core.version} protection #${p.id} (${cash(p.allocation, p.sym)} back to the v${core.version} reserve)`,
      call: { address: pm, abi: protectionManagerAbi, functionName: 'revokePolicy', args: [p.id] },
    }));
    for (const sym of ['USDC', 'EURC'] as const) {
      const total = state.free[sym] + state.policies.filter((p) => p.sym === sym).reduce((s, p) => s + p.allocation, 0n);
      if (total > 0n) steps.push({ label: `Withdraw ${cash(total, sym)} from the v${core.version} reserve`, call: { address: vault, abi: reserveVaultAbi, functionName: 'withdraw', args: [net.tokens[sym].address, total] } });
    }
    const ok = await send(`Stop protection and return funds (v${core.version})`, steps);
    if (ok) await load().catch(() => undefined);
  };

  /** Saves the policy's terms, adjusted for the 2.00 floor, for Protect Loan on the active core. */
  const copyTerms = (p: OldPolicy): MigratedTerms | null => {
    const d = net.tokens[p.sym].decimals;
    const expiryDays = Math.max(1, Math.ceil((Number(p.params.expiry) - Date.now() / 1000) / 86400));
    if (Number(p.params.expiry) <= Date.now() / 1000) return null; // expired: nothing to carry over
    const m = migrateTerms({
      trigger: p.params.trigger, target: p.params.target, maxPerExecution: p.params.maxPerExecution, dailyLimit: p.params.dailyLimit,
      cooldown: p.params.cooldown, expiryDays, tipBps: p.params.tipBps, tipMax: p.params.tipMax, funds: p.allocation,
    }, d);
    const list = savePrefill(parsePrefills(localStorage.getItem(PREFILL_KEY)), {
      adapter: p.params.adapter, positionId: p.params.positionId, version: TESTNET_VERSION, savedAt: Date.now(),
      trigger: m.trigger.toString(), target: m.target.toString(), maxPerExecution: m.maxPerExecution.toString(), dailyLimit: m.dailyLimit.toString(),
      cooldown: m.cooldown, expiryDays: m.expiryDays, tipBps: m.tipBps, tipMax: m.tipMax.toString(), funds: m.funds.toString(),
    });
    localStorage.setItem(PREFILL_KEY, JSON.stringify(list));
    setCopied(p.id.toString());
    return m;
  };

  return (
    <section className="card stack" aria-labelledby={`prev-title-${core.version}`}>
      <div className="row-wrap justify-between gap-2">
        <h2 id={`prev-title-${core.version}`} className="card-title">Previous version</h2>
        <span className="badge">v{core.version}</span>
      </div>
      <Notice tone="warning" role="status" title={`Hedgora moved to contract v${TESTNET_VERSION}`}>
        These are on the v{core.version} contracts (
        <a className="link" href={explorerAddress(net, pm)} target="_blank" rel="noreferrer">manager&nbsp;↗</a>). They still repay, but no new
        protection is created there. To move: stop it here, withdraw the funds, then protect the loan again on v{TESTNET_VERSION}.
        The terms can be copied over. A limit too small for a 2.00 repayment plus its fee is raised to the smallest value that works.
      </Notice>
      <ul className="stack-sm list-plain">
        {state.policies.map((p) => {
          const expired = Number(p.params.expiry) <= Date.now() / 1000;
          return (
            <li key={p.id.toString()} className="stack-sm">
              <div className="row-wrap justify-between gap-2">
                <span>Protection #{p.id.toString()} · {p.sym} · {p.status === 'active' ? 'Active' : 'Paused'}</span>
                <span className="num">{cash(p.allocation, p.sym)}</span>
              </div>
              {active && !expired && (
                <div className="row-wrap gap-2">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => copyTerms(p)}>Copy terms to v{TESTNET_VERSION}</button>
                  {copied === p.id.toString() && <span className="small muted">Saved. <Link className="link" href="/protect">Protect the loan on v{TESTNET_VERSION} →</Link></span>}
                </div>
              )}
            </li>
          );
        })}
        {(['USDC', 'EURC'] as const).filter((s) => state.free[s] > 0n).map((s) => (
          <li key={s} className="row-wrap justify-between gap-2">
            <span>v{core.version} reserve, not in a policy · {s}</span>
            <span className="num">{cash(state.free[s], s)}</span>
          </li>
        ))}
      </ul>
      <div className="row-wrap">
        <button className="btn btn-primary btn-sm" disabled={busy || readOnly} onClick={stopAll}>
          {state.policies.length ? 'Stop protection and return funds' : 'Return funds'}
        </button>
      </div>
    </section>
  );
}
