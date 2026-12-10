/**
 * lib/presets.ts previewLocal against ProtectionManager.previewPolicy on real Arc Testnet loans (network test).
 * Positions: every test market of the current deployment × the addresses below that have debt at the latest block, plus PREVIEW_ADDRS
 * (comma separated). Each one is compared for all three presets with their default terms, exactly (BigInt).
 * Needs at least three loans with debt, USDC and EURC both present; it skips with a message otherwise.
 * Run: npm run test:onchain
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient, http, type Address } from 'viem';
import { NETWORKS } from '../lib/chain.ts';
import { mockAdapterAbi, mockMarketAbi, protectionManagerAbi } from '../lib/abi.ts';
import { PRESETS, defaultTerms, openTerms, previewLocal, suggestedFunds, type PresetKey } from '../lib/presets.ts';

// Public addresses of the proof and bench wallets (no keys here) and anyone listed in PREVIEW_ADDRS.
const ADDRS = [
  '0x42614A8782C36D94125d995f14BD12260e6E31D4', // proof, protected
  '0x098Ca371DB842c725DE34a184BFF9aac743Ca9b1', // proof, unprotected
  '0xe56215b0b64bca8Bb0ee456314C0a8b32beC63d9', // bench executor
  ...(process.env.PREVIEW_ADDRS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
] as Address[];

const net = NETWORKS.testnet;
const c = createPublicClient({ chain: net.chain, transport: http(net.rpc, { retryCount: 3 }) });
const pm = net.deployment.protectionManager as Address;
const KEYS: PresetKey[] = ['safe', 'balanced', 'minimal'];

test('previewLocal equals on-chain previewPolicy on real Arc Testnet loans (3 presets each)', async (t) => {
  const block = await c.getBlock();
  const at = { blockNumber: block.number };
  const loans: { key: string; debtSym: string; owner: Address; positionId: `0x${string}`; adapter: Address; debt: bigint; cv: bigint; lt: bigint }[] = [];
  for (const m of net.markets.filter((x) => x.mock)) {
    for (const owner of ADDRS) {
      const debt = await c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'debtOf', args: [owner] });
      if (debt === 0n) continue;
      const positionId = await c.readContract({ ...at, address: m.adapter, abi: mockAdapterAbi, functionName: 'positionIdOf', args: [owner] });
      const s = await c.readContract({ ...at, address: m.adapter, abi: mockAdapterAbi, functionName: 'positionState', args: [positionId] }) as any;
      loans.push({ key: m.key, debtSym: m.debt, owner, positionId, adapter: m.adapter, debt: s.debt, cv: s.collateralValue, lt: s.lt });
    }
  }
  const syms = new Set(loans.map((l) => l.debtSym));
  const needBoth = process.env.PREVIEW_REQUIRE_BOTH !== 'no'; // 'no' only for a fork run, where native USDC cannot be lent
  if (loans.length < 3 || (needBoth && (!syms.has('USDC') || !syms.has('EURC')))) {
    t.skip(`only ${loans.length} loan(s) with debt on Arc Testnet (${[...syms].join(', ') || 'none'}); need 3 with USDC and EURC`);
    return;
  }
  let compared = 0;
  for (const l of loans) {
    const d = net.tokens[l.debtSym as 'USDC' | 'EURC'].decimals;
    const state = { debt: l.debt, collateralValue: l.cv, lt: l.lt };
    for (const k of KEYS) {
      const open = openTerms(PRESETS[k], d);
      const funds = suggestedFunds(previewLocal(state, open, 10n ** BigInt(d + 12)).repayAtTrigger, d);
      for (const [terms, alloc] of [[open, 10n ** BigInt(d + 12)], [defaultTerms(PRESETS[k], previewLocal(state, open, 10n ** BigInt(d + 12)).repayAtTrigger, funds, d)!, funds]] as const) {
        const params = { adapter: l.adapter, positionId: l.positionId, ...terms, cooldown: 60, expiry: block.timestamp + 86400n, keeperOnly: false };
        const r = await c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'previewPolicy', args: [params, alloc] }) as any;
        const mine = previewLocal(state, terms, alloc, d);
        const label = `${l.key} ${l.owner.slice(0, 8)} ${k} alloc=${alloc}`;
        for (const f of ['hf', 'triggerPriceRatio', 'liquidationPriceRatio', 'repayAtTrigger', 'tipAtTrigger', 'hfAfter', 'liquidationPriceRatioAfter'] as const) {
          assert.equal(mine[f], r[f], `${label}: ${f}`);
        }
        assert.equal(mine.skipAtTrigger, ['None', 'NothingToRepay', 'RepayTooSmall'][[0, 10, 11].indexOf(Number(r.skipAtTrigger))], `${label}: skipAtTrigger`);
        compared++;
      }
    }
  }
  console.log(`compared ${compared} previews on ${loans.length} loans at block ${block.number}: ${loans.map((l) => `${l.key}/${l.owner.slice(0, 8)}`).join(', ')}`);
});
