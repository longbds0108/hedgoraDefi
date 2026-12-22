/**
 * Read layer for the Hedgora contracts. Every number here comes from a contract call at one block.
 * Nothing is estimated or filled in: a failed read is reported as an error, never replaced.
 */
import {
  BaseError, ChainMismatchError, ContractFunctionRevertedError, InternalRpcError, MethodNotFoundRpcError, MethodNotSupportedRpcError, ResourceUnavailableRpcError, UserRejectedRequestError, createPublicClient, decodeEventLog, erc20Abi,
  pad, toHex, zeroAddress, type Address, type Hex, type PublicClient,
} from 'viem';
import { rpcTransport } from './rpc-transport';
import { mockAdapterAbi, mockFeedAbi, mockMarketAbi, protectionManagerAbi, reserveVaultAbi } from './abi';
import { cacheKey, loadCache, mergeLogs, saveCache, type StoredLog } from './activity-cache';
import { lendingAdapterAbi, morphoAbi } from './morpho-abi';
import { limitCopy } from './limit-rule.ts';
import { morphoHealthFactor, morphoLiquidity } from './morpho-math';
import { STABLES, rpcUrlsOf, type ArcNetwork, type MarketRef, type NetworkId, type Stable } from './chain';

export const WAD = 10n ** 18n;
export const MAX_UINT = 2n ** 256n - 1n;

/* ---------- clients: multicall-batched reads at a pinned block ---------- */
const clients = {} as Record<NetworkId, PublicClient>;
export function readClient(net: ArcNetwork): PublicClient {
  return (clients[net.id] ??= createPublicClient({
    chain: net.chain,
    // No cached block number: a read right after a transaction must not use the block from before it.
    cacheTime: 0,
    batch: { multicall: { wait: 8 } },
    // The public RPC refuses bursts (429): wait 0.5, 1, 2 and 4 s rather than give up within a second.
    transport: rpcTransport(rpcUrlsOf(net.id), { timeout: 15_000, retryCount: 4, retryDelay: 500 }),
  }) as PublicClient);
}

/** Latest block, but not one older than `min`: the public RPC is several nodes, and one can lag behind a receipt. */
export async function latestBlock(net: ArcNetwork, min = 0n): Promise<bigint> {
  const c = readClient(net);
  let b = await c.getBlockNumber();
  for (let i = 0; b < min && i < 5; i++) { await new Promise((r) => setTimeout(r, 700)); b = await c.getBlockNumber(); }
  return b;
}

/* ---------- on-chain enums ---------- */
export type PolicyStatusOnChain = 'none' | 'active' | 'paused' | 'revoked';
const STATUS: PolicyStatusOnChain[] = ['none', 'active', 'paused', 'revoked'];
export const SKIP = ['None', 'NotActive', 'Expired', 'Cooldown', 'AdapterDisabled', 'OwnerChanged', 'WrongToken', 'NoDebt', 'StalePrice', 'AboveTrigger', 'NothingToRepay', 'RepayTooSmall', 'OracleDeviation'] as const;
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
  AboveTrigger: 'The loan is above its trigger; nothing to repay.',
  NothingToRepay: `The protection funds or the limit for ${limitCopy().window} are used up. Top up, or ${limitCopy().wait}.`,
  RepayTooSmall: `The repayment would be under 2.00 and would not clear the loan, so it is not sent. Top up the protection funds, or ${limitCopy().wait} if the limit is nearly used.`,
  OracleDeviation: 'The two price sources disagree by more than the limit, so nothing is repaid until they agree. Nothing to do; the keeper alerts the team.',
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
  lastExecutedAt: number; spentWindow: bigint;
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

  // Both are awaited at the end; if the next read fails first, their own failure must not go unhandled.
  reservesP.catch(() => {}); positionsP.catch(() => {});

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
      version: Number(p.version), lastExecutedAt: Number(p.lastExecutedAt), spentWindow: p.spentWindow,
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
export type ActivityKind = 'Deposited' | 'Withdrawn' | 'PolicyCreated' | 'PolicyUpdated' | 'PolicyStatusChanged' | 'AllocationChanged' | 'ProtectionExecuted' | 'Liquidated'
  | 'CollateralDeposited' | 'CollateralWithdrawn' | 'Borrowed' | 'Repaid';
export interface ActivityItem {
  kind: ActivityKind; block: bigint; time: number | null; tx: Hex; logIndex: number;
  /** Contract that emitted the event (the mock market for loan events and Liquidated). */
  emitter: Address;
  args: Record<string, unknown>;
}
export interface ActivityResult { items: ActivityItem[]; source: 'explorer' | 'rpc'; note?: string }

const EVENTS_ABI = [...protectionManagerAbi, ...reserveVaultAbi, ...mockMarketAbi];
const KINDS = new Set<ActivityKind>(['Deposited', 'Withdrawn', 'PolicyCreated', 'PolicyUpdated', 'PolicyStatusChanged', 'AllocationChanged', 'ProtectionExecuted', 'Liquidated', 'CollateralDeposited', 'CollateralWithdrawn', 'Borrowed', 'Repaid']);
const mockMarkets = (net: ArcNetwork) => net.markets.filter((m) => m.mock).map((m) => m.market);
type RawLog = StoredLog;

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
let explorerFreeAt = 0;
const EXPLORER_PAGE = 1_000; // the explorer returns at most this many logs and does not say when it cut the list
async function explorerLogs(net: ArcNetwork, address: Address | null, topic1: Hex | null, from: bigint): Promise<RawLog[]> {
  const u = `${net.explorer}/api?module=logs&action=getLogs&fromBlock=${from}&toBlock=latest${address ? `&address=${address}` : ''}${topic1 ? `&topic1=${topic1}` : ''}`;
  if (Date.now() < explorerFreeAt) throw new Error('Explorer API 429');
  const r = await fetch(u, { cache: 'no-store' });
  // The explorer says when it answers again; asking before that only fails.
  if (r.status === 429) explorerFreeAt = Date.now() + Math.min(Number(r.headers.get('x-ratelimit-reset')) || 2_000, 3_600_000);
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
const RPC_WINDOWS = 8n; // at most this many ranges (about five hours of blocks) before the explorer is asked instead

/** Logs of one block range from the RPC. */
async function rpcLogs(net: ArcNetwork, owner: Address, ids: bigint[], from: bigint, to: bigint): Promise<RawLog[]> {
  const c = readClient(net);
  const req = (address: Address | Address[], topics: (Hex | Hex[] | null)[]) => c.request({
    method: 'eth_getLogs',
    params: [{ address, fromBlock: toHex(from), toBlock: toHex(to), topics }],
  } as any) as Promise<any[]>;
  const ownerT = pad(owner);
  const lists = await Promise.all([
    // The vault and the mock markets index the owner first, so one request covers both (eth_getLogs takes a list of
    // addresses; Arc's public RPC refuses bursts, so no extra request). decode() keeps only Hedgora kinds.
    req([net.deployment.reserveVault as Address, ...mockMarkets(net)], [null, ownerT]),
    ids.length ? req(net.deployment.protectionManager as Address, [null, ids.map((i) => pad(toHex(i)))]) : Promise.resolve([]),
  ]);
  return lists.flat().map((x) => ({ address: x.address, topics: x.topics, data: x.data, blockNumber: BigInt(x.blockNumber), time: null, tx: x.transactionHash, logIndex: parseInt(x.logIndex, 16) || 0 }));
}

/**
 * The wallet's events, newest first. What this browser has already read is continued from its last block over the RPC;
 * the explorer, which allows few requests, is asked only for a history that is missing or too old to continue.
 */
export async function readActivity(net: ArcNetwork, owner: Address, minBlock?: bigint): Promise<ActivityResult> {
  const start = net.deployBlock ?? 0n;
  const key = cacheKey(net.deployment.protectionManager as string, owner);
  const cache = loadCache(key);
  const latest = await latestBlock(net, minBlock);
  // Read at the same block as the history: a stored history must not miss a policy that existed when it was written.
  const policyIds = [...await readClient(net).readContract({ address: net.deployment.protectionManager as Address, abi: protectionManagerAbi, functionName: 'policiesOf', args: [owner], blockNumber: latest })];
  const ids = policyIds.map(String);
  const floor = (x: bigint) => (x < start ? start : x);

  // 1. Continue the stored history over the RPC when the gap is short.
  const windowsFrom = async (from: bigint) => {
    const logs: RawLog[] = [];
    for (let a = from; a <= latest; a += RPC_WINDOW) logs.push(...await rpcLogs(net, owner, policyIds, a, a + RPC_WINDOW - 1n < latest ? a + RPC_WINDOW - 1n : latest));
    return logs;
  };
  const known = !!cache && ids.every((i) => cache.ids.includes(i));
  // A new policy may be read a block or two after it was made: start a little before the stored end.
  const resume = cache ? floor(cache.to - 300n) : start;
  const canResume = cache && latest - resume < RPC_WINDOW * RPC_WINDOWS && (known || latest - cache.to < RPC_WINDOW * RPC_WINDOWS);
  let logs: RawLog[] = cache?.logs ?? [];
  let complete = false;
  let failure: unknown;
  if (canResume) {
    try { logs = mergeLogs(logs, await windowsFrom(resume)); complete = true; } catch (e) { failure = e; }
  }

  // 2. Otherwise the explorer, from the last stored block; the newest blocks still come from the RPC (it indexes late).
  if (!complete) {
    const from = known ? floor(cache!.to - 300n) : start;
    const fromExplorer = async () => {
      const manager = net.deployment.protectionManager as Address;
      const sources = [net.deployment.reserveVault as Address, ...mockMarkets(net)];
      const own = new Set(sources.map((a) => a.toLowerCase()));
      // Two requests when the answers are not cut short: everything that indexes the wallet first (vault and markets),
      // and the manager's events, which index the policy id first. Otherwise one request per contract and per policy.
      let wallet = (await explorerLogs(net, null, pad(owner), from));
      if (wallet.length >= EXPLORER_PAGE) { wallet = []; for (const a of sources) wallet.push(...await explorerLogs(net, a, pad(owner), from)); }
      const mine = new Set(policyIds.map((i) => pad(toHex(i))));
      let policies: RawLog[] = policyIds.length > 1 ? await explorerLogs(net, manager, null, from) : [];
      if (policyIds.length === 1 || policies.length >= EXPLORER_PAGE) { policies = []; for (const i of mine) policies.push(...await explorerLogs(net, manager, i, from)); }
      return [...wallet.filter((l) => own.has(l.address.toLowerCase())), ...policies.filter((l) => mine.has(l.topics[1]))];
    };
    const [exp, recent] = await Promise.allSettled([fromExplorer(), rpcLogs(net, owner, policyIds, floor(latest - RPC_WINDOW + 1n), latest)]);
    // Without the explorer, at least the last hours are read from the RPC.
    const rpc = exp.status === 'fulfilled' || recent.status === 'rejected' ? recent
      : (await Promise.allSettled([windowsFrom(floor(latest - RPC_WINDOW * RPC_WINDOWS + 1n))])).map((r) => (r.status === 'fulfilled' ? r : recent))[0];
    if (exp.status === 'rejected' && rpc.status === 'rejected' && !logs.length) throw failure ?? exp.reason;
    logs = mergeLogs(logs, exp.status === 'fulfilled' ? exp.value : [], rpc.status === 'fulfilled' ? rpc.value : []);
    complete = exp.status === 'fulfilled' && rpc.status === 'fulfilled';
    if (exp.status === 'rejected') failure = exp.reason;
  }

  const untimed = [...new Set(logs.filter((l) => l.time === null).map((l) => l.blockNumber))].slice(-40);
  if (untimed.length) {
    const c = readClient(net);
    const times = new Map<bigint, number>();
    await Promise.all(untimed.map(async (bn) => { try { times.set(bn, Number((await c.getBlock({ blockNumber: bn })).timestamp)); } catch { /* time unknown */ } }));
    logs = logs.map((l) => (l.time === null ? { ...l, time: times.get(l.blockNumber) ?? null } : l));
  }
  if (complete) saveCache(key, { to: latest, ids: [...new Set([...(cache?.ids ?? []), ...ids])], logs });
  const items = decode(logs).filter((i) => i.kind !== 'Repaid' || String(i.args.payer).toLowerCase() === owner.toLowerCase());
  return complete
    ? { items, source: 'explorer' }
    : { items, source: 'rpc', note: `Explorer API unavailable (${(failure as any)?.message ?? 'error'}).` };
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

/** A failed read in plain words: viem's own text ("HTTP request failed.") does not say what to do. */
export function readError(e: unknown): string {
  const any = e as any;
  const text = `${any?.name ?? ''} ${any?.shortMessage ?? ''} ${any?.message ?? ''}`;
  if (any?.status === 429 || /\b429\b|rate limit|request limit/i.test(text)) return 'The network is busy. Try again in a few seconds.';
  if (/HttpRequest|HTTP request failed|Timeout|took too long|fetch/i.test(text)) return 'The network did not answer. Check your connection and try again.';
  return any?.shortMessage || any?.message || 'The read failed. Try again.';
}

export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return 'Rejected in the wallet. Nothing was sent.';
    // MetaMask answers -32002 while another request (connect, switch or add network) is still open in its popup.
    if (e.walk((x) => x instanceof ResourceUnavailableRpcError || (x as any)?.code === -32002))
      return 'The wallet already has a request waiting. Open the wallet extension, approve or reject what is pending there (often a connect or network request), then try again. Nothing was sent.';
    if (e.walk((x) => x instanceof ChainMismatchError)) return 'The wallet is on another network. Switch it to Arc Testnet and try again. Nothing was sent.';
    // The public Arc RPC sometimes refuses eth_sendRawTransaction for a moment; the wallet relays that refusal.
    if (e.walk((x) => x instanceof MethodNotFoundRpcError || x instanceof MethodNotSupportedRpcError || x instanceof InternalRpcError))
      return 'The Arc network did not accept the transaction. Try again in a few seconds. If your wallet showed a transaction hash, check it in the explorer first.';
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
