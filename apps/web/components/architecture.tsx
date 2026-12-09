'use client';

import { useState } from 'react';

type NodeId = 'U' | 'UI' | 'AI' | 'RPC' | 'O' | 'K' | 'PM' | 'V' | 'E' | 'R' | 'A' | 'L' | 'EV';
const NW = 176, NH = 54;
const N: Record<NodeId, { x: number; y: number; code: string; label: string; sub: string; chain: 'on' | 'off'; desc: string }> = {
  U: { code: 'OWNER_WALLET', x: 24, y: 34, label: 'User wallet', sub: 'signs owner actions', chain: 'off', desc: 'Signs deposits, policy creation, edits, pause and revoke. Never signs keeper executions after the policy is authorised.' },
  UI: { code: 'CLIENT', x: 24, y: 150, label: 'Hedgora app', sub: 'Next.js · viem', chain: 'off', desc: 'Reads state at a known block, previews and simulates calls, then asks the wallet to sign. Shows success only after a receipt.' },
  AI: { code: 'ASSISTANT', x: 24, y: 266, label: 'AI assistant', sub: 'read-only', chain: 'off', desc: 'Reads authorised context and drafts policies. Holds no keys, cannot sign, cannot set recipients or raise limits.' },
  RPC: { code: 'INDEXER', x: 252, y: 34, label: 'Arc RPC / indexer', sub: 'logs · confirmations', chain: 'off', desc: 'Indexes events by chainId + txHash + logIndex, tracks confirmations and reorgs.' },
  O: { code: 'ORACLE_FEED', x: 252, y: 150, label: 'Verified price feed', sub: 'protocol-consistent', chain: 'off', desc: 'Price source consistent with the lending protocol. Stale, zero or mis-scaled prices are rejected on-chain.' },
  K: { code: 'KEEPER', x: 252, y: 266, label: 'Executor / keeper', sub: 'permissionless trigger', chain: 'off', desc: 'Anyone may call executeProtection(id, version); the version makes the call refuse if the owner changed the policy since it was read. Hedgora’s keeper checks HF ≤ trigger, simulates and submits; the testnet keeper follows new blocks over WebSocket, at most one round every 2 s. The caller cannot choose amount, recipient or limits, and earns only the policy’s optional capped tip.' },
  PM: { code: 'POLICY_LAYER', x: 520, y: 34, label: 'Protection Manager', sub: 'policies · versions', chain: 'on', desc: 'Owns policy CRUD, status, version, per-execution and daily limits, cooldown and expiry.' },
  V: { code: 'STABLE_RESERVE', x: 520, y: 150, label: 'Reserve Vault', sub: 'free / allocated ledger', chain: 'on', desc: 'Owner-scoped ledgers, one for USDC and one for EURC. Each repays only debt in its own currency. Spends only for that owner’s policy, never across users. Admin cannot sweep funds.' },
  E: { code: 'REPAY_EXECUTOR', x: 520, y: 266, label: 'Repay Executor', sub: 'atomic · nonReentrant', chain: 'on', desc: 'Re-reads state, re-validates every condition, computes repayment, calls the adapter and checks post-conditions — or reverts everything.' },
  R: { code: 'RISK_ENGINE', x: 752, y: 34, label: 'Risk Engine', sub: 'oracle validation', chain: 'on', desc: 'Deterministic HF and repayment maths in integer fixed-point, using the protocol’s own risk parameters.' },
  A: { code: 'ADAPTER', x: 752, y: 150, label: 'Lending adapter', sub: 'allowlisted', chain: 'on', desc: 'Repays exactly the designated position. Exact approvals. No arbitrary transfers. Disabled if compromised.' },
  L: { code: 'LENDING_MARKET', x: 752, y: 266, label: 'Lending market', sub: 'mock on testnet', chain: 'on', desc: 'Hedgora test market on testnet, clearly labelled, with Circle testnet cirBTC collateral. Morpho Blue and Aave V4 adapters are built and fork-tested but not deployed: neither protocol is on Arc Testnet.' },
  EV: { code: 'ONCHAIN_PROOF', x: 636, y: 368, label: 'Protection events', sub: 'proof of protection', chain: 'on', desc: 'ProtectionExecuted and friends emit actual amounts, HF and debt before/after — the evidence shown in Activity.' },
};
const EDGES: [NodeId, NodeId, boolean?][] = [
  ['U', 'UI'], ['UI', 'PM'], ['UI', 'V'], ['UI', 'RPC'], ['AI', 'UI'], ['AI', 'RPC'],
  ['O', 'K', true], ['RPC', 'K'], ['K', 'E', true], ['E', 'PM', true], ['E', 'R', true], ['E', 'V', true],
  ['E', 'A', true], ['A', 'L', true], ['E', 'EV', true], ['EV', 'RPC'],
];

function edgePath(a: NodeId, b: NodeId) {
  const A = N[a], B = N[b];
  const acx = A.x + NW / 2, bcx = B.x + NW / 2;
  if (Math.abs(acx - bcx) < 20) {
    const down = B.y > A.y;
    const y1 = down ? A.y + NH : A.y, y2 = down ? B.y : B.y + NH;
    const off = Math.abs(B.y - A.y) > 140 ? 40 : 0;
    return `M${acx - off},${y1} C${acx - off},${(y1 + y2) / 2} ${bcx - off},${(y1 + y2) / 2} ${bcx - off},${y2}`;
  }
  const right = bcx > acx;
  const x1 = right ? A.x + NW : A.x, x2 = right ? B.x : B.x + NW;
  const y1 = A.y + NH / 2, y2 = B.y + NH / 2;
  const mx = (x1 + x2) / 2;
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
}

export function ArchitectureDiagram() {
  const [sel, setSel] = useState<NodeId>('E');
  const node = N[sel];
  return (
    <div className="arch">
      <div className="frame arch-canvas" tabIndex={0} aria-label="Architecture diagram, scrollable">
        <svg viewBox="0 0 952 440" className="chart-svg" style={{ minWidth: 760 }} role="group" aria-label="Hedgora data flow: off-chain components on the left, on-chain contracts on Arc on the right">
          <defs>
            <pattern id="onchain-grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="var(--grid)" /></pattern>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,1 L9,5 L0,9" fill="none" stroke="var(--border-strong)" />
            </marker>
          </defs>
          <rect x="500" y="10" width="444" height="424" fill="url(#onchain-grid)" stroke="var(--border-strong)" strokeDasharray="3 5" />
          <text x="516" y="30" style={{ fill: 'var(--accent)', fontFamily: 'var(--font-ui)', fontSize: 13 }}>On-chain · Arc</text>
          <text x="24" y="22" style={{ fill: 'var(--muted)', fontFamily: 'var(--font-ui)', fontSize: 13 }}>Off-chain</text>
          {EDGES.map(([a, b, hot]) => {
            const d = edgePath(a, b);
            const active = sel === a || sel === b;
            return (
              <g key={a + b}>
                <path d={d} fill="none" stroke={active ? 'var(--accent)' : hot ? 'var(--border-strong)' : 'var(--border)'} strokeWidth="1" markerEnd="url(#arrow)"
                  style={active ? { filter: 'drop-shadow(0 0 4px rgba(180,223,255,.6))' } : undefined} />
                {hot && <rect x="-2.5" y="-2.5" width="5" height="5" fill="#e6f4ff" className="flow-dot" style={{ offsetPath: `path('${d}')` }} />}
              </g>
            );
          })}
          {(Object.keys(N) as NodeId[]).map((id) => {
            const n = N[id];
            const on = sel === id;
            return (
              <g key={id} className="arch-node" data-active={on} transform={`translate(${n.x},${n.y})`} tabIndex={0} role="button"
                aria-pressed={on} aria-label={`${n.label}: ${n.desc}`} style={{ cursor: 'pointer', outline: 'none' }}
                onClick={() => setSel(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(id); } }} onMouseEnter={() => setSel(id)}>
                <rect width={NW} height={NH} fill={on ? 'var(--elevated)' : 'var(--background)'} stroke={on ? 'var(--accent)' : 'var(--border-strong)'} />
                {on && <path d={`M-4,6 V-4 H6 M${NW + 4},${NH - 6} V${NH + 4} H${NW - 6}`} fill="none" stroke="var(--accent)" />}
                <rect x="12" y="13" width="5" height="5" fill={n.chain === 'on' ? 'var(--accent)' : 'none'} stroke={n.chain === 'on' ? 'none' : 'var(--muted)'} />
                <text x="24" y="21" style={{ fill: 'var(--text)', fontFamily: 'var(--font-ui)', fontSize: 13.5, letterSpacing: '-0.01em' }}>{n.label}</text>
                <text x="12" y="40" style={{ fill: on ? 'var(--accent)' : 'var(--muted)', fontFamily: 'var(--font-ui)', fontSize: 12 }}>{n.sub}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="arch-readout" aria-live="polite">
        <span className="label">{node.chain === 'on' ? 'On-chain · Arc' : 'Off-chain'}</span>
        <h3>{node.label}</h3>
        <span className="small muted">{node.sub}</span>
        <p>{node.desc}</p>
        <p className="tiny muted" style={{ marginTop: 'auto' }}>Arc Testnet · unaudited · mock market</p>
      </div>
    </div>
  );
}
