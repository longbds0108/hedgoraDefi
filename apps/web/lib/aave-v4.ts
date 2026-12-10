// Read-only view of the Aave V4 Main Spoke on Arc Mainnet and its Core Hub, read on-chain at one block.
// Addresses: Aave's address book (bgd-labs/aave-address-book, src/AaveV4Arc.sol: AaveV4ArcSpokes.MAIN_SPOKE and
// MAIN_SPOKE_ORACLE), checked on chain 2026-12-10. Hedgora does not protect these positions: read only.
// Signatures follow aave/aave-v4 (src/spoke/interfaces/ISpoke.sol, src/hub/interfaces/IHubBase.sol, IHub.sol).
import { createPublicClient, defineChain, http, parseAbi, type Address } from 'viem';
import { ARC_MAINNET_CHAIN_ID, type AaveV4Reserve, type AaveV4Snapshot } from './aave-v4-rows';
import type { Freshness } from './snapshot-cache';

export type { AaveV4Reserve, AaveV4Snapshot } from './aave-v4-rows';
export type AaveV4Response = AaveV4Snapshot & Freshness;

export const AAVE_V4_ARC = {
  spoke: '0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d' as Address,
  oracle: '0x6ffE98F3422041236c19923EDB949F18A69e8A09' as Address,
  rpc: process.env.NEXT_PUBLIC_ARC_MAINNET_RPC_URL || 'https://rpc.mainnet.arc.io',
};
const arcMainnet = defineChain({
  id: ARC_MAINNET_CHAIN_ID, name: 'Arc Mainnet',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: [AAVE_V4_ARC.rpc] } },
  contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } },
});

const spokeAbi = parseAbi([
  'function getReserveCount() view returns (uint256)',
  'function getReserve(uint256 reserveId) view returns ((address underlying, address hub, uint16 assetId, uint8 decimals, uint24 collateralRisk, uint8 flags, uint32 dynamicConfigKey))',
  'function getDynamicReserveConfig(uint256 reserveId, uint32 dynamicConfigKey) view returns ((uint16 collateralFactor, uint32 maxLiquidationBonus, uint16 liquidationFee))',
  'function getReserveSuppliedAssets(uint256 reserveId) view returns (uint256)',
  'function getReserveTotalDebt(uint256 reserveId) view returns (uint256)',
]);
const hubAbi = parseAbi([
  'function getAddedAssets(uint256 assetId) view returns (uint256)',
  'function getAssetTotalOwed(uint256 assetId) view returns (uint256)',
  'function getAssetLiquidity(uint256 assetId) view returns (uint256)',
  'function getAssetDrawnRate(uint256 assetId) view returns (uint256)',
]);
const oracleAbi = parseAbi(['function getReservePrice(uint256 reserveId) view returns (uint256)', 'function decimals() view returns (uint8)']);
const erc20Abi = parseAbi(['function symbol() view returns (string)']);

type Result<T> = { status: 'success'; result: T } | { status: 'failure'; error: Error };
const val = <T,>(r: Result<T> | undefined): T | null => (r && r.status === 'success' ? r.result : null);
const str = (r: Result<unknown> | undefined) => { const v = val(r); return v == null ? null : String(v); };

export async function readAaveV4Reserves(): Promise<AaveV4Snapshot> {
  const client = createPublicClient({ chain: arcMainnet, transport: http(AAVE_V4_ARC.rpc, { timeout: 15_000, retryCount: 2 }) });
  // Every read below is pinned to this block, so Spoke, Hub and oracle figures describe the same moment.
  const blockNumber = await client.getBlockNumber();
  const at = { blockNumber } as const;
  const [blk, count, priceDecimals] = await Promise.all([
    client.getBlock(at),
    client.readContract({ ...at, address: AAVE_V4_ARC.spoke, abi: spokeAbi, functionName: 'getReserveCount' }),
    client.readContract({ ...at, address: AAVE_V4_ARC.oracle, abi: oracleAbi, functionName: 'decimals' }),
  ]);
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));

  const reserves = await client.multicall({
    ...at, allowFailure: false,
    contracts: ids.map((id) => ({ address: AAVE_V4_ARC.spoke, abi: spokeAbi, functionName: 'getReserve' as const, args: [id] as const })),
  });

  // allowFailure keeps one broken read from hiding the rest; a failed figure becomes null and shows "—".
  const PER = 9; // reads per reserve, in the order destructured below
  const calls = reserves.flatMap((r, i) => {
    const id = ids[i];
    const assetId = BigInt(r.assetId);
    return [
      { address: AAVE_V4_ARC.spoke, abi: spokeAbi, functionName: 'getDynamicReserveConfig' as const, args: [id, r.dynamicConfigKey] as const },
      { address: AAVE_V4_ARC.spoke, abi: spokeAbi, functionName: 'getReserveSuppliedAssets' as const, args: [id] as const },
      { address: AAVE_V4_ARC.spoke, abi: spokeAbi, functionName: 'getReserveTotalDebt' as const, args: [id] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAddedAssets' as const, args: [assetId] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetTotalOwed' as const, args: [assetId] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetLiquidity' as const, args: [assetId] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetDrawnRate' as const, args: [assetId] as const },
      { address: AAVE_V4_ARC.oracle, abi: oracleAbi, functionName: 'getReservePrice' as const, args: [id] as const },
      { address: r.underlying, abi: erc20Abi, functionName: 'symbol' as const },
    ];
  });
  const results = (await client.multicall({ ...at, allowFailure: true, contracts: calls })) as Result<unknown>[];

  const rows = reserves.map((r, i): AaveV4Reserve => {
    const [cfg, supplied, debt, added, owed, liquidity, rate, price, symbol] = results.slice(i * PER, i * PER + PER);
    const c = val(cfg) as { collateralFactor: number; maxLiquidationBonus: number } | null;
    return {
      reserveId: i,
      underlying: r.underlying,
      symbol: (val(symbol) as string | null) ?? null,
      decimals: Number(r.decimals),
      hub: r.hub,
      assetId: Number(r.assetId),
      spoke: { supplied: str(supplied), debt: str(debt) },
      hubAsset: { added: str(added), owed: str(owed), liquidity: str(liquidity), drawnRateRay: str(rate) },
      priceRaw: str(price),
      collateralFactorBps: c == null ? null : Number(c.collateralFactor),
      maxLiquidationBonusBps: c == null ? null : Number(c.maxLiquidationBonus),
    };
  });

  return {
    chainId: ARC_MAINNET_CHAIN_ID, spoke: AAVE_V4_ARC.spoke, oracle: AAVE_V4_ARC.oracle, priceDecimals: Number(priceDecimals),
    block: blockNumber.toString(), blockTime: Number(blk.timestamp), fetchedAt: Date.now(), reserves: rows,
  };
}
