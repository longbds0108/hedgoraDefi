'use client';

import { useState } from 'react';

type NodeId = 'U' | 'UI' | 'AI' | 'RPC' | 'O' | 'K' | 'PM' | 'V' | 'E' | 'R' | 'A' | 'L' | 'EV';
const NW = 176, NH = 54;
const N: Record<NodeId, { x: number; y: number; label: string; sub: string; chain: 'on' | 'off'; desc: string }> = {
  U: { x: 24, y: 34, label: 'User wallet', sub: 'signs owner actions', chain: 'off', desc: 'Signs deposits, policy creation, edits, pause and revoke. Never signs keeper executions after the policy is authorised.' },
  UI: { x: 24, y: 150, label: 'ArcShield app', sub: 'Next.js · viem', chain: 'off', desc: 'Reads state at a known block, previews and simulates calls, then asks the wallet to sign. Shows success only after a receipt.' },
  AI: { x: 24, y: 266, label: 'AI assistant', sub: 'read-only', chain: 'off', desc: 'Reads authorised context and drafts policies. Holds no keys, cannot sign, cannot set recipients or raise limits.' },
  RPC: { x: 252, y: 34, label: 'Arc RPC / indexer', sub: 'logs · confirmations', chain: 'off', desc: 'Indexes events by chainId + txHash + logIndex, tracks confirmations and reorgs.' },
  O: { x: 252, y: 150, label: 'Verified price feed', sub: 'protocol-consistent', chain: 'off', desc: 'Price source consistent with the lending protocol. Stale, zero or mis-scaled prices are rejected on-chain.' },
  K: { x: 252, y: 266, label: 'Keeper / CRE', sub: 'bounded trigger', chain: 'off', desc: 'Scans for HF ≤ trigger, simulates, submits executeProtection(id, version, deadline). Cannot choose amount or recipient.' },
  PM: { x: 520, y: 34, label: 'Protection Manager', sub: 'policies · versions', chain: 'on', desc: 'Owns policy CRUD, status, version, per-execution and daily limits, cooldown and expiry.' },
  V: { x: 520, y: 150, label: 'Reserve Vault', sub: 'free / allocated ledger', chain: 'on', desc: 'Owner-scoped USDC ledger. Spends only for that owner’s policy, never across users. Admin cannot sweep funds.' },
  E: { x: 520, y: 266, label: 'Repay Executor', sub: 'atomic · nonReentrant', chain: 'on', desc: 'Re-reads state, re-validates every condition, computes repayment, calls the adapter and checks post-conditions — or reverts everything.' },
  R: { x: 752, y: 34, label: 'Risk Engine', sub: 'oracle validation', chain: 'on', desc: 'Deterministic HF and repayment maths in integer fixed-point, using the protocol’s own risk parameters.' },
  A: { x: 752, y: 150, label: 'Lending adapter', sub: 'allowlisted', chain: 'on', desc: 'Repays exactly the designated position. Exact approvals. No arbitrary transfers. Disabled if compromised.' },
  L: { x: 752, y: 266, label: 'Lending market', sub: 'mock on testnet', chain: 'on', desc: 'Mock market on testnet, clearly labelled. Aave V4 only after ABI, position model and markets are verified.' },
  EV: { x: 636, y: 368, label: 'Protection events', sub: 'proof of protection', chain: 'on', desc: 'ProtectionExecuted and friends emit actual amounts, HF and debt before/after — the evidence shown in Activity.' },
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
    <div className="stack">
      <div style={{ overflowX: 'auto' }} className="card" tabIndex={0} aria-label="Architecture diagram, scrollable">
        <svg viewBox="0 0 952 440" className="chart-svg" style={{ minWidth: 760 }} role="group" aria-label="ArcShield data flow: off-chain components on the left, on-chain contracts on Arc on the right">
          <rect x="500" y="10" width="444" height="424" rx="14" fill="var(--primary-soft)" stroke="var(--border)" strokeDasharray="4 4" />
          <text x="516" y="28" style={{ fill: 'var(--primary)', letterSpacing: '0.1em' }}>ON-CHAIN · ARC</text>
          <text x="24" y="20" style={{ letterSpacing: '0.1em' }}>OFF-CHAIN</text>
          {EDGES.map(([a, b, hot]) => {
            const d = edgePath(a, b);
            const active = sel === a || sel === b;
            return (
              <g key={a + b}>
                <path d={d} fill="none" stroke={active ? 'var(--primary)' : hot ? 'var(--border-strong)' : 'var(--border)'} strokeWidth={active ? 1.8 : 1.3} markerEnd="url(#arrow)" />
                {hot && <circle r="3" fill="var(--primary)" className="flow-dot" style={{ offsetPath: `path('${d}')` }} />}
              </g>
            );
          })}
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="var(--border-strong)" />
            </marker>
          </defs>
          {(Object.keys(N) as NodeId[]).map((id) => {
            const n = N[id];
            return (
              <g key={id} className="arch-node" data-active={sel === id} transform={`translate(${n.x},${n.y})`} tabIndex={0} role="button"
                aria-pressed={sel === id} aria-label={`${n.label}: ${n.desc}`} style={{ cursor: 'pointer', outline: 'none' }}
                onClick={() => setSel(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(id); } }} onMouseEnter={() => setSel(id)}>
                <rect width={NW} height={NH} rx="10" fill={sel === id ? 'var(--elevated)' : 'var(--surface)'} stroke="var(--border-strong)" strokeWidth="1.3" />
                <circle cx="16" cy="18" r="3.5" fill={n.chain === 'on' ? 'var(--primary)' : 'var(--muted)'} />
                <text x="28" y="22" style={{ fill: 'var(--text)', fontFamily: 'var(--font-ui)', fontSize: 13, fontWeight: 600 }}>{n.label}</text>
                <text x="16" y="40" style={{ fontSize: 11 }}>{n.sub}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="inset row" style={{ alignItems: 'flex-start', minHeight: 76 }} aria-live="polite">
        <span className={`badge ${node.chain === 'on' ? 'badge-info' : ''}`}>{node.chain === 'on' ? 'On-chain' : 'Off-chain'}</span>
        <div><div style={{ fontWeight: 600 }}>{node.label}</div><div className="small secondary">{node.desc}</div></div>
      </div>
      <p className="tiny muted">Illustrative design. Contract modules are a proposed interface, not a deployed ABI. Animated dots trace the automated protection path.</p>
    </div>
  );
}
