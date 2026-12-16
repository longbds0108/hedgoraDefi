/*
 * Evidence from JUDGE.md, "Proof on contract v4" (Arc Testnet, 2026-12-10). Numbers are copied as written there;
 * the hashes are the full ones from that table. tests/landing-proof.test.ts checks every hash against JUDGE.md.
 */
export const REPO = 'https://github.com/longbds0108/hedgoraDefi';
const repoFile = (path: string) => `${REPO}/blob/main/${path}`;

export const PROOF_TX = {
  protected1: '0x046f73512d80013bf40ccf0168b77b18954807788ce57714a35d527cf88df51f',
  protected2: '0xcd9f57d0e4f6632d2a7d22f013eff071b7baaac234094c49de535df7e06a8252',
  unprotected: '0x1b67ec4f7e305c4807cc723f908cbac78329c290fcf2800d0e4b4cd50dba069e',
} as const;

/* Core v4 contracts on Arc Testnet: contracts/deployments/arc-testnet.json, "core". The verification line there says all three are source-verified. */
export const CORE_CONTRACTS = [
  { name: 'ProtectionManager', address: '0x477f454357B245A74FBae66b62D9d4CC671F65b2', role: 'Policies, limits and execution checks' },
  { name: 'ReserveVault', address: '0xfBf76f90a15229e6c1De55286067c7E5BA85C1db', role: 'USDC and EURC reserve: free and allocated' },
  { name: 'RepayExecutor', address: '0x8c82333fa9ACbC88131a1fa09E89ac7A50e2508d', role: 'Performs one repayment and checks it on the market' },
] as const;
