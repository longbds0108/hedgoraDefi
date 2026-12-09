// Read-only view of the Aave V4 Main Spoke on Ethereum mainnet and its Hub, read on-chain at one block.
// Hedgora does not run on Ethereum and does not protect these positions: the numbers are for comparison only.
// Signatures follow aave/aave-v4 (src/spoke/interfaces/ISpoke.sol, src/hub/interfaces/IHubBase.sol, IHub.sol).
import { createPublicClient, http, parseAbi, type Address } from 'viem';
import { mainnet } from 'viem/chains';
import { ETHEREUM_CHAIN_ID, type AaveV4Reserve, type AaveV4Snapshot } from './aave-v4-rows';
import type { Freshness } from './snapshot-cache';

export type { AaveV4Reserve, AaveV4Snapshot } from './aave-v4-rows';
export type AaveV4Response = AaveV4Snapshot & Freshness;

export const AAVE_V4_ETH = {
  spoke: '0x94e7A5dCbE816e498b89aB752661904E2F56c485' as Address,
  oracle: '0x99B2B6CEa9C3D2fd8F4d90f86741C44B212a6127' as Address,
  rpc: 'https://ethereum-rpc.publicnode.com',
};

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
  const client = createPublicClient({ chain: mainnet, transport: http(AAVE_V4_ETH.rpc, { timeout: 15_000, retryCount: 2 }) });
  // Every read below is pinned to this block, so Spoke, Hub and oracle figures describe the same moment.
  const blockNumber = await client.getBlockNumber();
  const at = { blockNumber } as const;
  const [blk, count, priceDecimals] = await Promise.all([
    client.getBlock(at),
    client.readContract({ ...at, address: AAVE_V4_ETH.spoke, abi: spokeAbi, functionName: 'getReserveCount' }),
    client.readContract({ ...at, address: AAVE_V4_ETH.oracle, abi: oracleAbi, functionName: 'decimals' }),
  ]);
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));

  const reserves = await client.multicall({
    ...at, allowFailure: false,
    contracts: ids.map((id) => ({ address: AAVE_V4_ETH.spoke, abi: spokeAbi, functionName: 'getReserve' as const, args: [id] as const })),
  });

  // allowFailure keeps one broken read from hiding the rest; a failed figure becomes null and shows "—".
  const PER = 9; // reads per reserve, in the order destructured below
  const calls = reserves.flatMap((r, i) => {
    const id = ids[i];
    const assetId = BigInt(r.assetId);
    return [
      { address: AAVE_V4_ETH.spoke, abi: spokeAbi, functionName: 'getDynamicReserveConfig' as const, args: [id, r.dynamicConfigKey] as const },
      { address: AAVE_V4_ETH.spoke, abi: spokeAbi, functionName: 'getReserveSuppliedAssets' as const, args: [id] as const },
      { address: AAVE_V4_ETH.spoke, abi: spokeAbi, functionName: 'getReserveTotalDebt' as const, args: [id] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAddedAssets' as const, args: [assetId] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetTotalOwed' as const, args: [assetId] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetLiquidity' as const, args: [assetId] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetDrawnRate' as const, args: [assetId] as const },
      { address: AAVE_V4_ETH.oracle, abi: oracleAbi, functionName: 'getReservePrice' as const, args: [id] as const },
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
    chainId: ETHEREUM_CHAIN_ID, spoke: AAVE_V4_ETH.spoke, oracle: AAVE_V4_ETH.oracle, priceDecimals: Number(priceDecimals),
    block: blockNumber.toString(), blockTime: Number(blk.timestamp), fetchedAt: Date.now(), reserves: rows,
  };
}
