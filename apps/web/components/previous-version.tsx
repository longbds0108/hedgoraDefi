'use client';

/**
 * Policies and reserve balances left on the replaced v3 contracts (lib/chain.ts TESTNET_PREVIOUS_CORE). The app no longer
 * creates policies there; it only lets the owner stop a live v3 policy and take the money back in one flow:
 * revokePolicy on the v3 manager (the allocation returns to the v3 reserve), then withdraw from the v3 vault.
 */
import { useCallback, useEffect, useState } from 'react';
import { createPublicClient, http, type Address } from 'viem';
import { protectionManagerAbi, reserveVaultAbi } from '@/lib/abi';
import { useApp } from '@/lib/app-state';
import { TESTNET_CORE, TESTNET_PREVIOUS_CORE, explorerAddress } from '@/lib/chain';
import { usePortfolio, type TxStepDef } from '@/lib/portfolio';
import { fmtMoney } from '@/lib/presets';
import { Notice } from '@/components/ui';

type Sym = 'USDC' | 'EURC';
interface OldPolicy { id: bigint; sym: Sym; status: 'active' | 'paused'; allocation: bigint }
interface OldState { policies: OldPolicy[]; free: Record<Sym, bigint> }

export function PreviousVersion() {
  const { net, address } = useApp();
  const { send, busy, readOnly } = usePortfolio();
  const [state, setState] = useState<OldState | null>(null);
  const applies = net.id === 'testnet' && net.deployment.protectionManager.toLowerCase() === TESTNET_CORE.protectionManager.toLowerCase();
  const pm = TESTNET_PREVIOUS_CORE.protectionManager as Address;
  const vault = TESTNET_PREVIOUS_CORE.reserveVault as Address;

  const load = useCallback(async () => {
    if (!applies || !address) { setState(null); return; }
    const c = createPublicClient({ chain: net.chain, transport: http(net.rpc, { retryCount: 2 }) });
    const tokens = (['USDC', 'EURC'] as const).map((sym) => ({ sym, address: net.tokens[sym].address as Address }));
    const ids = await c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'policiesOf', args: [address] });
    const policies: OldPolicy[] = [];
    for (const id of ids) {
      const p = await c.readContract({ address: pm, abi: protectionManagerAbi, functionName: 'policy', args: [id] });
      if (p.status !== 1 && p.status !== 2) continue; // only Active (1) or Paused (2) can be revoked
      const allocation = await c.readContract({ address: vault, abi: reserveVaultAbi, functionName: 'allocation', args: [id] });
      const sym = tokens.find((t) => t.address.toLowerCase() === p.token.toLowerCase())?.sym;
      if (sym) policies.push({ id, sym, status: p.status === 1 ? 'active' : 'paused', allocation });
    }
    const free = { USDC: 0n, EURC: 0n } as Record<Sym, bigint>;
    for (const t of tokens) free[t.sym] = await c.readContract({ address: vault, abi: reserveVaultAbi, functionName: 'freeBalance', args: [address, t.address] });
    setState({ policies, free });
  }, [applies, address, net, pm, vault]);

  useEffect(() => { load().catch(() => setState(null)); }, [load]);

  if (!state || (state.policies.length === 0 && state.free.USDC === 0n && state.free.EURC === 0n)) return null;
  const cash = (x: bigint, sym: Sym) => fmtMoney(x, sym, net.tokens[sym].decimals, 2);

  /** Revoke every live v3 policy, then withdraw everything the v3 reserve holds for this wallet, per token. */
  const stopAll = async () => {
    const steps: TxStepDef[] = state.policies.map((p) => ({
      label: `Stop v3 protection #${p.id} (${cash(p.allocation, p.sym)} back to the v3 reserve)`,
      call: { address: pm, abi: protectionManagerAbi, functionName: 'revokePolicy', args: [p.id] },
    }));
    for (const sym of ['USDC', 'EURC'] as const) {
      const total = state.free[sym] + state.policies.filter((p) => p.sym === sym).reduce((s, p) => s + p.allocation, 0n);
      if (total > 0n) steps.push({ label: `Withdraw ${cash(total, sym)} from the v3 reserve`, call: { address: vault, abi: reserveVaultAbi, functionName: 'withdraw', args: [net.tokens[sym].address, total] } });
    }
    const ok = await send('Stop protection and return funds (previous version)', steps);
    if (ok) await load().catch(() => undefined);
  };

  return (
    <section className="card stack" aria-labelledby="prev-title">
      <div className="row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
        <h2 id="prev-title" className="card-title">Previous version</h2>
        <span className="badge">v{TESTNET_PREVIOUS_CORE.version}</span>
      </div>
      <Notice tone="warning" role="status" title="Hedgora moved to contract v4">
        These are on the previous contract ({' '}
        <a className="link" href={explorerAddress(net, pm)} target="_blank" rel="noreferrer">v3 manager ↗</a>). It still repays, but new protection is
        created on v4 only. Stop it here to get the funds back, then protect the loan again on v4.
      </Notice>
      <ul className="stack-sm" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {state.policies.map((p) => (
          <li key={p.id.toString()} className="row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
            <span>Protection #{p.id.toString()} · {p.sym} · {p.status === 'active' ? 'Active' : 'Paused'}</span>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{cash(p.allocation, p.sym)}</span>
          </li>
        ))}
        {(['USDC', 'EURC'] as const).filter((s) => state.free[s] > 0n).map((s) => (
          <li key={s} className="row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
            <span>v3 reserve, not in a policy · {s}</span>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{cash(state.free[s], s)}</span>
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
