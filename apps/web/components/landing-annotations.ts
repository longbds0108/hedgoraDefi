/* Hero annotation data: world-space anchors on the core and label positions. Pure data, shared by the hero art and the phone list. */


/** World-space anchors on the core (units match lib/core-scene). Labels are placed as fractions of the art box. */
/** Phones: one code per row, top to bottom, alternating sides, so no two codes share a row or cross. */
export const PHONE_ROW: Record<string, number> = { POLICY_LAYER: -2, AUTO_REPAY: -1, RISK_ENGINE: 0, STABLE_RESERVE: 1, ONCHAIN_PROOF: 2 };

export const ANNOTATIONS: { code: string; at: [number, number]; label: [number, number]; side: 'l' | 'r' }[] = [
  { code: 'POLICY_LAYER', at: [-1.22, 1.36], label: [0.03, 0.07], side: 'l' },
  { code: 'RISK_ENGINE', at: [-0.12, 0.06], label: [0.02, 0.53], side: 'l' },
  { code: 'ONCHAIN_PROOF', at: [-0.92, -1.42], label: [0.05, 0.82], side: 'l' },
  { code: 'AUTO_REPAY', at: [1.28, 1.02], label: [0.74, 0.1], side: 'r' },
  { code: 'STABLE_RESERVE', at: [1.22, -1.08], label: [0.76, 0.72], side: 'r' },
];
