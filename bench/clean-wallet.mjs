#!/usr/bin/env node
/**
 * Clears a test wallet on Arc Testnet before a proof: revokes every live policy, withdraws the whole Hedgora reserve,
 * repays every test-market loan in full and withdraws the collateral. Prints each transaction, then the final state.
 *
 *   node bench/clean-wallet.mjs PROOF_UNPROTECTED_PRIVATE_KEY [--dry]
 *
 * The key is read from the untracked .env files by name and never printed. --dry only reads and prints the state.
 */
import { erc20Abi } from 'viem';
import { MARKETS, PM, TOKENS, VAULT, abi, assertArcTestnet, json, read, send, wallet } from './lib.mjs';

const KEY = process.argv[2];
const DRY = process.argv.includes('--dry');
if (!KEY || !/_PRIVATE_KEY$/.test(KEY)) { console.error('usage: node bench/clean-wallet.mjs <NAME>_PRIVATE_KEY [--dry]'); process.exit(1); }
await assertArcTestnet();
const w = wallet(KEY);
const vaultAbi = (await import('./lib.mjs')).abi.vault ?? (await import('../contracts/out/ReserveVault.sol/ReserveVault.json', { with: { type: 'json' } })).default.abi;
const txs = [];
const step = async (to, a, fn, args, label) => { const r = await send(w, to, a, fn, args, label); txs.push({ step: label, tx: r.hash, block: r.block?.number?.toString?.() ?? String(r.block) }); return r; };

async function state() {
  const s = { wallet: w.address, policies: [], live: {}, reserve: {}, markets: {} };
  const ids = await read(PM, abi.manager, 'policiesOf', [w.address]);
  for (const id of ids) {
    const p = await read(PM, abi.manager, 'policy', [id]);
    s.policies.push({ id: id.toString(), status: ['none', 'active', 'paused', 'revoked'][Number(p.status)], allocation: (await read(VAULT, vaultAbi, 'allocation', [id])).toString() });
  }
  for (const sym of ['USDC', 'EURC']) {
    s.reserve[sym] = {
      free: (await read(VAULT, vaultAbi, 'freeBalance', [w.address, TOKENS[sym].address])).toString(),
      allocated: (await read(VAULT, vaultAbi, 'allocatedBalance', [w.address, TOKENS[sym].address])).toString(),
    };
  }
  for (const [k, m] of Object.entries(MARKETS)) {
    const positionId = await read(m.adapter, abi.adapter, 'positionIdOf', [w.address]);
    s.live[k] = (await read(PM, abi.manager, 'livePolicyOf', [m.adapter, positionId])).toString();
    s.markets[k] = {
      debt: (await read(m.market, abi.market, 'debtOf', [w.address])).toString(),
      collateral: (await read(m.market, abi.market, 'collateralOf', [w.address])).toString(),
    };
  }
  return s;
}

const before = await state();
console.log('before', json(before));
if (DRY) process.exit(0);

// 1. Revoke every live policy (its allocation returns to the free reserve).
for (const p of before.policies) if (p.status === 'active' || p.status === 'paused') await step(PM, abi.manager, 'revokePolicy', [BigInt(p.id)], `revoke policy #${p.id}`);

// 2. Repay every loan in full. Interest accrues each second and repay() refuses more than the settled debt, so repay
//    what is owed now, then whatever accrued in between, until nothing is left.
for (const [k, m] of Object.entries(MARKETS)) {
  const token = TOKENS[m.debt].address;
  for (let i = 0; i < 4; i++) {
    const debt = await read(m.market, abi.market, 'debtOf', [w.address]);
    if (debt === 0n) break;
    const allowance = await read(token, erc20Abi, 'allowance', [w.address, m.market]);
    if (allowance < debt + 1_000n) await step(token, erc20Abi, 'approve', [m.market, debt + 1_000n], `approve ${m.debt} to ${k}`);
    try {
      await step(m.market, abi.market, 'repay', [w.address, debt], `repay ${debt} on ${k}`);
    } catch (e) {
      if (!/RepayTooLarge/.test(String(e?.message ?? e))) throw e;
      await step(m.market, abi.market, 'repay', [w.address, debt - 1n], `repay ${debt - 1n} on ${k}`);
    }
  }
}

// 3. Withdraw all collateral.
for (const [k, m] of Object.entries(MARKETS)) {
  const col = await read(m.market, abi.market, 'collateralOf', [w.address]);
  if (col > 0n) await step(m.market, abi.market, 'withdrawCollateral', [col], `withdraw collateral ${col} from ${k}`);
}

// 4. Withdraw the whole free reserve (after the revokes above, that is everything).
for (const sym of ['USDC', 'EURC']) {
  const free = await read(VAULT, vaultAbi, 'freeBalance', [w.address, TOKENS[sym].address]);
  if (free > 0n) await step(VAULT, vaultAbi, 'withdraw', [TOKENS[sym].address, free], `withdraw ${free} ${sym} from the reserve`);
}

const after = await state();
console.log('after', json(after));
console.log('txs', json(txs));
