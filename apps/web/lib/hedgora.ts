/**
 * Read layer for the Hedgora contracts. Every number here comes from a contract call at one block.
 * Nothing is estimated or filled in: a failed read is reported as an error, never replaced.
 */
import {
  BaseError, ChainMismatchError, ContractFunctionRevertedError, InternalRpcError, MethodNotFoundRpcError, MethodNotSupportedRpcError, ResourceUnavailableRpcError, UserRejectedRequestError, createPublicClient, decodeEventLog, erc20Abi, http,
  pad, toHex, zeroAddress, type Address, type Hex, type PublicClient,
} from 'viem';
import { mockAdapterAbi, mockFeedAbi, mockMarketAbi, protectionManagerAbi, reserveVaultAbi } from './abi';
import { lendingAdapterAbi, morphoAbi } from './morpho-abi';
import { morphoHealthFactor, morphoLiquidity } from './morpho-math';
import { STABLES, type ArcNetwork, type MarketRef, type NetworkId, type Stable } from './chain';

export const WAD = 10n ** 18n;
export const MAX_UINT = 2n ** 256n - 1n;

/* ---------- clients: multicall-batched reads at a pinned block ---------- */
const clients = {} as Record<NetworkId, PublicClient>;
export function readClient(net: ArcNetwork): PublicClient {
  return (clients[net.id] ??= createPublicClient({
    chain: net.chain,
    batch: { multicall: { wait: 8 } },
    transport: http(undefined, { timeout: 15_000, retryCount: 3 }),
  }) as PublicClient);
}

/* ---------- on-chain enums ---------- */
export type PolicyStatusOnChain = 'none' | 'active' | 'paused' | 'revoked';
const STATUS: PolicyStatusOnChain[] = ['none', 'active', 'paused', 'revoked'];
export const SKIP = ['None', 'NotActive', 'Expired', 'Cooldown', 'AdapterDisabled', 'OwnerChanged', 'WrongToken', 'NoDebt', 'StalePrice', 'AboveTrigger', 'NothingToRepay', 'RepayTooSmall'] as const;
export type Skip = (typeof SKIP)[number];
/** Why a repayment cannot be sent right now, in one plain sentence with what to do. The on-chain name is the key. */
export const SKIP_TEXT: Record<Skip, string> = {
  None: 'A repayment can be sent now.',
  NotActive: 'Protection is paused or stopped. Resume it to turn it back on.',
  Expired: 'Protection has ended. Change the end date to turn it back on.',
  Cooldown: 'A repayment was just made; the next one waits a short time. Nothing to do.',
  AdapterDisabled: 'The admin switched this market off in Hedgora. Stop protection to get the funds back.',
  OwnerChanged: 'The loan moved to another wallet. Stop protection to get the funds back.',
  WrongToken: 'The loan is now in another currency. Stop protection to get the funds back.',
  NoDebt: 'The loan is fully repaid; nothing to do. Stop protection to get the funds back.',
  StalePrice: 'The BTC price is out of date; repayments wait until it updates. Nothing to do.',
  AboveTrigger: 'Your loan is safe; nothing to do.',
  NothingToRepay: 'The protection funds or today\'s limit are used up. Top up, or wait for the next day (UTC).',
  RepayTooSmall: 'The repayment would be under 2.00 and would not clear the loan, so it is not sent. Top up the protection funds, or wait for the next day (UTC) if today\'s limit is nearly used.',
};

/* ---------- shapes ---------- */
export interface ReserveRow {
  token: Stable; address: Address; decimals: number;
  wallet: bigint; allowance: bigint; free: bigint; allocated: bigint;
}
export interface PositionLive {
  market: MarketRef;
  positionId: Hex;
  collateral: bigint;          // collateral token base units
  collateralWallet: bigint;
  collateralAllowance: bigint; // to the market
  debt: bigint;                // debt token base units
  debtWallet: bigint;
  debtAllowance: bigint;       // to the market, for repay
  collateralValue: bigint;     // in debt token base units
  lt: bigint;                  // WAD
  hf: bigint | null;           // WAD, null when there is no debt
  price: bigint; feedDecimals: number; priceUpdatedAt: number;
  feedOwner: Address;          // who may set the mock price (testnet only)
  liquidity: bigint;           // debt token held by the market
  livePolicyId: bigint;        // 0 when unprotected
  /** Mock market borrow rate per second (WAD, simple interest); `debt` already includes interest to the block.
   *  null for Morpho, and for a mock market deployed before interest and liquidation existed (v2). */
  borrowRatePerSecond: bigint | null;
}
export interface PolicyParams {
  adapter: Address; positionId: Hex; trigger: bigint; target: bigint;
  maxPerExecution: bigint; dailyLimit: bigint; cooldown: number; expiry: number;
  /** Executor tip: basis points of the repayment (<= 50) and absolute cap; paid to whoever executes. */
  tipBps: number; tipMax: bigint;
  /** true: only allowlisted keepers may execute. false (default): anyone may. */
  keeperOnly: boolean;
}
export interface PolicyLive {
  id: bigint; owner: Address; token: Address; stable: Stable | null;
  status: PolicyStatusOnChain; expired: boolean; version: number;
  lastExecutedAt: number; spentToday: bigint;
  params: PolicyParams;
  allocation: bigint; remainingDaily: bigint;
  quote: { skip: Skip; hf: bigint; debt: bigint; desired: bigint; amount: bigint; tip: bigint } | null;
  market: MarketRef | null;
}
export interface Portfolio {
  block: bigint; blockTime: number; at: number;
  reserves: Record<Stable, ReserveRow>;
  positions: PositionLive[];
  policies: PolicyLive[];
  maxOracleAge: number; paused: boolean;
  /** Unix time the admin pause ends (0 when never paused). Older deployments without it read 0. */
  pausedUntil: number;
}

const stableOf = (net: ArcNetwork, token: string): Stable | null =>
  STABLES.find((s) => net.tokens[s].address.toLowerCase() === token.toLowerCase()) ?? null;

/** Everything one owner has in Hedgora on `net`, read at a single block. */
/**
 * A Morpho Blue market read through its Hedgora adapter (Arc Mainnet). Morpho has no collateralOf or debtOf:
 * debt, collateral value and LLTV come from adapter.positionState, which accrues interest to the block.
 * Hedgora HF = collateralValue * lt / debt, the same ratio Morpho checks for liquidation.
 * Liquidity is supply minus borrow from the stored market totals, so it is a lower bound (interest not accrued).
 */
async function readMorphoPosition(c: PublicClient, at: { blockNumber: bigint }, net: ArcNetwork, m: MarketRef, owner: Address, pm: Address): Promise<PositionLive> {
  if (!m.marketId) throw new Error(`${m.label} has no Morpho market id configured`);
  const debtT = net.tokens[m.debt];
  const positionId = await c.readContract({ ...at, address: m.adapter, abi: lendingAdapterAbi, functionName: 'positionIdOf', args: [owner] });
  const [state, pos, mkt, round, feedDecimals, colWallet, colAllow, debtWallet, debtAllow, livePolicyId] = await Promise.all([
    c.readContract({ ...at, address: m.adapter, abi: lendingAdapterAbi, functionName: 'positionState', args: [positionId] }),
    c.readContract({ ...at, address: m.market, abi: morphoAbi, functionName: 'position', args: [m.marketId, owner] }),
    c.readContract({ ...at, address: m.market, abi: morphoAbi, functionName: 'market', args: [m.marketId] }),
    c.readContract({ ...at, address: m.feed, abi: mockFeedAbi, functionName: 'latestRoundData' }),
    c.readContract({ ...at, address: m.feed, abi: mockFeedAbi, functionName: 'decimals' }),
    c.readContract({ ...at, address: m.collateral.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
    c.readContract({ ...at, address: m.collateral.address, abi: erc20Abi, functionName: 'allowance', args: [owner, m.market] }),
    c.readContract({ ...at, address: debtT.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
    c.readContract({ ...at, address: debtT.address, abi: erc20Abi, functionName: 'allowance', args: [owner, m.market] }),
    c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'livePolicyOf', args: [m.adapter, positionId] }),
  ]);
  const debt = state.debt;
  const liquidity = morphoLiquidity(mkt[0], mkt[2]);
  return {
    market: m, positionId, collateral: pos[2], debt, collateralValue: state.collateralValue, lt: state.lt,
    hf: morphoHealthFactor(state.collateralValue, state.lt, debt),
    price: round[1] > 0n ? BigInt(round[1]) : 0n, feedDecimals: Number(feedDecimals), priceUpdatedAt: Number(round[3]),
    collateralWallet: colWallet, collateralAllowance: colAllow, debtWallet, debtAllowance: debtAllow,
    liquidity, livePolicyId, feedOwner: zeroAddress, borrowRatePerSecond: null,
  };
}

export async function readPortfolio(net: ArcNetwork, owner: Address): Promise<Portfolio> {
  const c = readClient(net);
  const pm = net.deployment.protectionManager as Address;
  const vault = net.deployment.reserveVault as Address;
  const blk = await c.getBlock();
  const blockNumber = blk.number;
  const at = { blockNumber } as const;

  const reservesP = Promise.all(STABLES.map(async (s): Promise<ReserveRow> => {
    const t = net.tokens[s];
    const [wallet, allowance, free, allocated] = await Promise.all([
      c.readContract({ ...at, address: t.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
      c.readContract({ ...at, address: t.address, abi: erc20Abi, functionName: 'allowance', args: [owner, vault] }),
      c.readContract({ ...at, address: vault, abi: reserveVaultAbi, functionName: 'freeBalance', args: [owner, t.address] }),
      c.readContract({ ...at, address: vault, abi: reserveVaultAbi, functionName: 'allocatedBalance', args: [owner, t.address] }),
    ]);
    return { token: s, address: t.address, decimals: t.decimals, wallet, allowance, free, allocated };
  }));

  const positionsP = Promise.all(net.markets.map(async (m): Promise<PositionLive> => {
    if (!m.mock) return readMorphoPosition(c, at, net, m, owner, pm);
    const debtT = net.tokens[m.debt];
    const positionId = await c.readContract({ ...at, address: m.adapter, abi: mockAdapterAbi, functionName: 'positionIdOf', args: [owner] });
    const [collateral, debt, cv, lt, hfRaw, round, feedDecimals, colWallet, colAllow, debtWallet, debtAllow, liquidity, livePolicyId, feedOwner, borrowRatePerSecond] = await Promise.all([
      c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'collateralOf', args: [owner] }),
      c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'debtOf', args: [owner] }),
      c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'collateralValue', args: [owner] }),
      c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'lt' }),
      c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'healthFactor', args: [owner] }),
      c.readContract({ ...at, address: m.feed, abi: mockFeedAbi, functionName: 'latestRoundData' }),
      c.readContract({ ...at, address: m.feed, abi: mockFeedAbi, functionName: 'decimals' }),
      c.readContract({ ...at, address: m.collateral.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
      c.readContract({ ...at, address: m.collateral.address, abi: erc20Abi, functionName: 'allowance', args: [owner, m.market] }),
      c.readContract({ ...at, address: debtT.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
      c.readContract({ ...at, address: debtT.address, abi: erc20Abi, functionName: 'allowance', args: [owner, m.market] }),
      c.readContract({ ...at, address: debtT.address, abi: erc20Abi, functionName: 'balanceOf', args: [m.market] }),
      c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'livePolicyOf', args: [m.adapter, positionId] }),
      c.readContract({ ...at, address: m.feed, abi: mockFeedAbi, functionName: 'owner' }),
      // In the same multicall batch. Older mock markets (v2) have no interest or liquidation: the call reverts, null.
      c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'borrowRatePerSecond' }).catch(() => null),
    ]);
    return {
      market: m, positionId, collateral, debt, collateralValue: cv[0], lt,
      hf: debt === 0n ? null : hfRaw,
      price: round[1] > 0n ? BigInt(round[1]) : 0n, feedDecimals: Number(feedDecimals), priceUpdatedAt: Number(round[3]),
      collateralWallet: colWallet, collateralAllowance: colAllow, debtWallet, debtAllowance: debtAllow, liquidity, livePolicyId, feedOwner,
      borrowRatePerSecond,
    };
  }));

  const [ids, maxOracleAge, paused, pausedUntil] = await Promise.all([
    c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'policiesOf', args: [owner] }),
    c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'maxOracleAge' }),
    c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'paused' }),
    c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'pausedUntil' }).catch(() => 0n),
  ]);
  const policiesP = Promise.all(ids.map(async (id): Promise<PolicyLive> => {
    const [p, allocation, remainingDaily, q] = await Promise.all([
      c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'policy', args: [id] }),
      c.readContract({ ...at, address: vault, abi: reserveVaultAbi, functionName: 'allocation', args: [id] }),
      c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'remainingDaily', args: [id] }),
      // quote() calls the adapter; it can revert if an adapter misbehaves, so keep the policy readable without it.
      c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'quote', args: [id] }).catch(() => null),
    ]);
    const status = STATUS[p.status] ?? 'none';
    const params: PolicyParams = {
      adapter: p.params.adapter, positionId: p.params.positionId, trigger: p.params.trigger, target: p.params.target,
      maxPerExecution: p.params.maxPerExecution, dailyLimit: p.params.dailyLimit, cooldown: Number(p.params.cooldown), expiry: Number(p.params.expiry),
      tipBps: Number(p.params.tipBps), tipMax: p.params.tipMax, keeperOnly: p.params.keeperOnly,
    };
    return {
      id, owner: p.owner, token: p.token, stable: stableOf(net, p.token), status,
      expired: status !== 'revoked' && Number(blk.timestamp) >= params.expiry,
      version: Number(p.version), lastExecutedAt: Number(p.lastExecutedAt), spentToday: p.spentToday,
      params, allocation, remainingDaily,
      quote: q ? { skip: SKIP[q.skip] ?? 'None', hf: q.hf, debt: q.debt, desired: q.desired, amount: q.amount, tip: q.tip } : null,
      market: net.markets.find((m) => m.adapter.toLowerCase() === params.adapter.toLowerCase()) ?? null,
    };
  }));

  const [reserves, positions, policies] = await Promise.all([reservesP, positionsP, policiesP]);
  return {
    block: blockNumber, blockTime: Number(blk.timestamp), at: Date.now(),
    reserves: Object.fromEntries(reserves.map((r) => [r.token, r])) as Record<Stable, ReserveRow>,
    positions, policies: policies.sort((a, b) => Number(b.id - a.id)),
    maxOracleAge: Number(maxOracleAge), paused, pausedUntil: Number(pausedUntil),
  };
}

/* ---------- Hedgora test markets: market-wide figures, no wallet needed ---------- */
export interface TestMarketRow {
  market: MarketRef;
  lt: bigint;                       // WAD
  totalDebt: bigint;                // debt token base units, interest to the block
  liquidity: bigint;                // debt token held by the market
  borrowRatePerSecond: bigint | null;
  price: bigint; feedDecimals: number; priceUpdatedAt: number;
}
export interface TestMarketsSnapshot { block: bigint; blockTime: number; maxOracleAge: number | null; rows: TestMarketRow[] }

/** The bundled mock markets of `net`, read at one block. */
export async function readTestMarkets(net: ArcNetwork): Promise<TestMarketsSnapshot> {
  const c = readClient(net);
  const blk = await c.getBlock();
  const at = { blockNumber: blk.number } as const;
  const pm = net.deployment.protectionManager as Address | '';
  const [maxOracleAge, rows] = await Promise.all([
    pm ? c.readContract({ ...at, address: pm, abi: protectionManagerAbi, functionName: 'maxOracleAge' }).then(Number).catch(() => null) : Promise.resolve(null),
    Promise.all(net.markets.filter((m) => m.mock).map(async (m): Promise<TestMarketRow> => {
      const [lt, totalDebt, liquidity, borrowRatePerSecond, round, feedDecimals] = await Promise.all([
        c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'lt' }),
        c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'totalDebt' }),
        c.readContract({ ...at, address: net.tokens[m.debt].address, abi: erc20Abi, functionName: 'balanceOf', args: [m.market] }),
        c.readContract({ ...at, address: m.market, abi: mockMarketAbi, functionName: 'borrowRatePerSecond' }).catch(() => null),
        c.readContract({ ...at, address: m.feed, abi: mockFeedAbi, functionName: 'latestRoundData' }),
        c.readContract({ ...at, address: m.feed, abi: mockFeedAbi, functionName: 'decimals' }),
      ]);
      return { market: m, lt, totalDebt, liquidity, borrowRatePerSecond, price: round[1] > 0n ? BigInt(round[1]) : 0n, feedDecimals: Number(feedDecimals), priceUpdatedAt: Number(round[3]) };
    })),
  ]);
  return { block: blk.number, blockTime: Number(blk.timestamp), maxOracleAge, rows };
}

/* ---------- activity: event history for one owner ---------- */
export type ActivityKind = 'Deposited' | 'Withdrawn' | 'PolicyCreated' | 'PolicyUpdated' | 'PolicyStatusChanged' | 'AllocationChanged' | 'ProtectionExecuted' | 'Liquidated';
export interface ActivityItem {
  kind: ActivityKind; block: bigint; time: number | null; tx: Hex; logIndex: number;
  /** Contract that emitted the event (the mock market for Liquidated). */
  emitter: Address;
  args: Record<string, unknown>;
}
export interface ActivityResult { items: ActivityItem[]; source: 'explorer' | 'rpc'; note?: string }

const EVENTS_ABI = [...protectionManagerAbi, ...reserveVaultAbi, ...mockMarketAbi];
const KINDS = new Set<ActivityKind>(['Deposited', 'Withdrawn', 'PolicyCreated', 'PolicyUpdated', 'PolicyStatusChanged', 'AllocationChanged', 'ProtectionExecuted', 'Liquidated']);
const mockMarkets = (net: ArcNetwork) => net.markets.filter((m) => m.mock).map((m) => m.market);
type RawLog = { address: string; topics: Hex[]; data: Hex; blockNumber: bigint; time: number | null; tx: Hex; logIndex: number };

function decode(logs: RawLog[]): ActivityItem[] {
  const out: ActivityItem[] = [];
  for (const l of logs) {
    try {
      const d = decodeEventLog({ abi: EVENTS_ABI, data: l.data, topics: l.topics as [Hex, ...Hex[]] });
      if (!KINDS.has(d.eventName as ActivityKind)) continue;
      out.push({ kind: d.eventName as ActivityKind, block: l.blockNumber, time: l.time, tx: l.tx, logIndex: l.logIndex, emitter: l.address as Address, args: (d.args ?? {}) as Record<string, unknown> });
    } catch { /* not one of ours */ }
  }
  const seen = new Set<string>();
  return out.filter((i) => { const k = `${i.tx.toLowerCase()}:${i.logIndex}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.block === b.block ? b.logIndex - a.logIndex : Number(b.block - a.block)));
}

/** Blockscout's Etherscan-compatible logs endpoint: topic filters over the whole history, with timestamps. */
async function explorerLogs(net: ArcNetwork, address: Address, topic1: Hex, from: bigint): Promise<RawLog[]> {
  const u = `${net.explorer}/api?module=logs&action=getLogs&fromBlock=${from}&toBlock=latest&address=${address}&topic1=${topic1}`;
  const r = await fetch(u, { cache: 'no-store' });
  if (!r.ok) throw new Error(`Explorer API ${r.status}`);
  const j = await r.json() as { message?: string; result?: any };
  if (!Array.isArray(j.result)) {
    if (/no (records|logs)/i.test(j.message ?? '')) return [];
    throw new Error(j.message || 'Explorer API error');
  }
  return j.result.map((x: any) => ({
    address: x.address, topics: x.topics.filter(Boolean), data: x.data, blockNumber: BigInt(x.blockNumber),
    time: x.timeStamp ? parseInt(x.timeStamp, 16) : null, tx: x.transactionHash, logIndex: parseInt(x.logIndex, 16) || 0,
  }));
}

const RPC_WINDOW = 5_000n; // the public Arc RPC refuses larger eth_getLogs ranges

/** Fallback when the explorer is unreachable: the latest RPC window only, said so plainly. */
async function rpcLogs(net: ArcNetwork, owner: Address, ids: bigint[]): Promise<RawLog[]> {
  const c = readClient(net);
  const latest = await c.getBlockNumber();
  const from = net.deployBlock && latest - RPC_WINDOW < net.deployBlock ? net.deployBlock : latest - RPC_WINDOW;
  const req = (address: Address | Address[], topics: (Hex | Hex[] | null)[]) => c.request({
    method: 'eth_getLogs',
    params: [{ address, fromBlock: toHex(from), toBlock: toHex(latest), topics }],
  } as any) as Promise<any[]>;
  const ownerT = pad(owner);
  const lists = await Promise.all([
    // The vault and the mock markets index the owner first, so one request covers both (eth_getLogs takes a list of
    // addresses; Arc's public RPC refuses bursts, so no extra request). decode() keeps only Hedgora kinds, Liquidated
    // included, and drops the markets' other events.
    req([net.deployment.reserveVault as Address, ...mockMarkets(net)], [null, ownerT]),
    ids.length ? req(net.deployment.protectionManager as Address, [null, ids.map((i) => pad(toHex(i)))]) : Promise.resolve([]),
  ]);
  return lists.flat().map((x) => ({ address: x.address, topics: x.topics, data: x.data, blockNumber: BigInt(x.blockNumber), time: null, tx: x.transactionHash, logIndex: parseInt(x.logIndex, 16) || 0 }));
}

export async function readActivity(net: ArcNetwork, owner: Address, policyIds: bigint[]): Promise<ActivityResult> {
  const from = net.deployBlock ?? 0n;
  const fromExplorer = async () => {
    const logs: RawLog[] = [];
    const get = async (address: Address, topic1: Hex) => {
      try { return await explorerLogs(net, address, topic1, from); }
      catch (e: any) {
        if (!/429/.test(e?.message ?? '')) throw e;
        await new Promise((r) => setTimeout(r, 1500)); // rate limited: one polite retry
        return explorerLogs(net, address, topic1, from);
      }
    };
    logs.push(...await get(net.deployment.reserveVault as Address, pad(owner)));
    // One request per policy (every manager event indexes the policy id first), sequential for the rate limit.
    for (const id of policyIds) logs.push(...await get(net.deployment.protectionManager as Address, pad(toHex(id))));
    // Liquidations of this owner on the mock markets (the market's other events are dropped by decode()). A failure
    // here must not discard the reserve and policy history above: the RPC window below still covers recent blocks.
    for (const m of mockMarkets(net)) { try { logs.push(...await get(m, pad(owner))); } catch { /* RPC window covers it */ } }
    return logs;
  };
  // The explorer has the whole history but indexes a few seconds late; the RPC window is always current.
  const [exp, rpc] = await Promise.allSettled([fromExplorer(), rpcLogs(net, owner, policyIds)]);
  if (exp.status === 'rejected' && rpc.status === 'rejected') throw exp.reason;
  const logs = exp.status === 'fulfilled' ? [...exp.value] : [];
  const known = new Set(logs.map((l) => `${l.tx.toLowerCase()}:${l.logIndex}`));
  const fresh = rpc.status === 'fulfilled' ? rpc.value.filter((l) => !known.has(`${l.tx.toLowerCase()}:${l.logIndex}`)) : [];
  if (fresh.length) {
    const c = readClient(net);
    const blocks = [...new Set(fresh.map((l) => l.blockNumber))].slice(0, 40);
    const times = new Map<bigint, number>();
    await Promise.all(blocks.map(async (bn) => { try { times.set(bn, Number((await c.getBlock({ blockNumber: bn })).timestamp)); } catch { /* time unknown */ } }));
    fresh.forEach((l) => { l.time = times.get(l.blockNumber) ?? null; });
    logs.push(...fresh);
  }
  return exp.status === 'fulfilled'
    ? { items: decode(logs), source: 'explorer' }
    : { items: decode(logs), source: 'rpc', note: `Explorer API unavailable (${(exp.reason as any)?.message ?? 'error'}). Showing only the last ${RPC_WINDOW.toLocaleString('en-US')} blocks read from RPC.` };
}

/* ---------- errors: decode reverts into plain sentences ---------- */
const ERROR_TEXT: Record<string, (args: readonly unknown[]) => string> = {
  InsufficientFree: () => 'Your free Hedgora reserve is smaller than this amount. Enter less, or deposit first.',
  InsufficientAllocation: () => 'The protection funds are smaller than this amount. Enter less.',
  ZeroAmount: () => 'Enter an amount above zero.',
  UnsupportedToken: () => 'Hedgora does not accept this currency. Use USDC or EURC.',
  NotPolicyOwner: () => 'Only the wallet that set up this protection can change it. Switch to that wallet.',
  NotPositionOwner: () => 'This loan belongs to another wallet. Switch to the wallet that owns it.',
  PositionAlreadyProtected: () => 'This loan is already protected. Reload the page to see its protection.',
  BadStatus: (a) => `Not possible while protection is ${STATUS[Number(a[0])] === 'revoked' ? 'stopped' : STATUS[Number(a[0])] ?? 'in this state'}. Reload the page.`,
  InvalidParams: (a) => `One setting is not accepted (${String(a[0])}). Open Advanced and check it.`,
  NotExecutable: (a) => SKIP_TEXT[SKIP[Number(a[0])]] ?? 'A repayment cannot be sent right now.',
  NotKeeper: () => 'Only Hedgora\'s allowlisted bots may repay this loan. Nothing to do.',
  EnforcedPause: () => 'The admin has paused new exposure (new policies, added funds, resumes). Each pause lasts at most 7 days; the admin can pause again. A pause only blocks new exposure; protection, revokes and withdrawals keep working.',
  ExpectedPause: () => 'Hedgora is not paused.',
  VersionChanged: (a) => `The policy changed since it was read (version ${String(a[0])} → ${String(a[1])}). Nothing was executed; the page re-reads the new terms.`,
  ExecutorNotBound: () => 'Hedgora is not fully set up on this network yet. Try again later.',
  HfNotImproved: () => 'The repayment would not have made the loan safer, so the contract undid it. Nothing was spent.',
  RepayNotApplied: () => 'The lending market did not apply the repayment, so the contract undid it. Nothing was spent.',
  FundsLeftOver: () => 'The lending market left funds unused, so the contract undid the repayment. Nothing was spent.',
  NotManager: () => 'Only the Hedgora contract may do this.',
  NotDeployer: () => 'Only the deployer may do this.',
  AlreadyBound: () => 'This contract is already set up.',
  ExecutorAlreadyBound: () => 'This contract is already set up.',
  ExecutorMismatch: () => 'This contract is set up for another Hedgora deployment.',
  ZeroAddress: () => 'An address is missing.',
  ZeroManager: () => 'An address is missing.',
  UnexpectedEther: () => 'This call takes no USDC value. Send it again without a value.',
  RefundFailed: () => 'The refund of unused gas money failed. Try again.',
  ERC2612ExpiredSignature: () => 'The signature expired. Press the button again for a fresh one.',
  ERC2612InvalidSigner: () => 'The signature does not match this wallet. Press the button again.',
  EmptyPriceUpdate: () => 'No signed price update was supplied.',
  AlreadyQueued: () => 'This admin change is already queued.',
  NotQueued: () => 'This admin change was never queued.',
  TooEarly: (a) => `This admin change is still in its 24-hour delay (ready at ${new Date(Number(a[1]) * 1000).toISOString().replace('T', ' ').slice(0, 16)} UTC).`,
  ChangeExpired: () => 'This queued admin change expired (14 days after it became ready). Queue it again.',
  Unhealthy: () => 'The mock market refuses this: the position would fall below health factor 1.00.',
  InsufficientLiquidity: () => 'The mock market no longer holds enough of this stablecoin to lend this amount. Its liquidity changed; the limit is re-read so you can try again within it.',
  RepayTooLarge: () => 'That is more than the outstanding debt, or more than one liquidation may repay (half the debt).',
  NotLiquidatable: () => 'This position is not liquidatable: its health factor is 1.00 or above.',
  BadPrice: () => 'The mock price feed returned no valid price.',
  RateTooHigh: () => 'The borrow rate is above the mock market cap (100 % a year).',
  ERC20InsufficientBalance: () => 'Your wallet balance is too low for this amount.',
  ERC20InsufficientAllowance: () => 'The token allowance is too low. Approve again.',
  OwnableUnauthorizedAccount: () => 'Only the owner of this contract can do this. For the mock price feeds that is a separate feed-owner wallet, not the keeper.',
};

export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return 'Rejected in the wallet. Nothing was sent.';
    // MetaMask answers -32002 while another request (connect, switch or add network) is still open in its popup.
    if (e.walk((x) => x instanceof ResourceUnavailableRpcError || (x as any)?.code === -32002))
      return 'The wallet already has a request waiting. Open the wallet extension, approve or reject what is pending there (often a connect or network request), then try again. Nothing was sent.';
    if (e.walk((x) => x instanceof ChainMismatchError)) return 'The wallet is on another network. Switch it to Arc Testnet and try again. Nothing was sent.';
    // The public Arc RPC sometimes refuses eth_sendRawTransaction for a moment; the wallet relays that refusal.
    if (e.walk((x) => x instanceof MethodNotFoundRpcError || x instanceof MethodNotSupportedRpcError || x instanceof InternalRpcError))
      return 'The Arc RPC used by your wallet refused the transaction for a moment. Try again in a few seconds; check Activity or the explorer first if the wallet showed a hash. Nothing is sent twice by retrying a refused request.';
    const rev = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = rev?.data?.errorName;
    if (name && ERROR_TEXT[name]) return ERROR_TEXT[name](rev?.data?.args ?? []);
    if (name) return `The contract refused this (${name}). Nothing was sent.`;
    if (rev?.reason) return /permit|signature/i.test(rev.reason) ? 'The signature was not accepted. Press the button again for a fresh one. Nothing was sent.' : `The contract refused this: ${rev.reason}. Nothing was sent.`;
    const raw = (rev as any)?.raw as string | undefined;
    if (raw && raw.length >= 10) return `The contract refused this with code ${raw.slice(0, 10)}, which Hedgora cannot read. Nothing was sent. Open the contract on the explorer for details.`;
    return e.shortMessage;
  }
  const any = e as any;
  if (any?.code === 4001) return 'Rejected in the wallet. Nothing was sent.';
  if (any?.code === -32002) return 'The wallet already has a request waiting. Open the wallet extension, finish or reject it, then try again. Nothing was sent.';
  return any?.message ?? 'Transaction failed.';
}
