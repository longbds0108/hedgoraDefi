// Read-only view of the Aave V4 Main Spoke on Ethereum mainnet and its hub.
// Hedgora does not run on Ethereum and does not protect these positions: the numbers are for comparison only.
import { createPublicClient, http, parseAbi, type Address } from 'viem';
import { mainnet } from 'viem/chains';

export const AAVE_V4_ETH = {
  spoke: '0x94e7A5dCbE816e498b89aB752661904E2F56c485' as Address,
  oracle: '0x99B2B6CEa9C3D2fd8F4d90f86741C44B212a6127' as Address,
  rpc: 'https://ethereum-rpc.publicnode.com',
};

const spokeAbi = parseAbi([
  'function getReserveCount() view returns (uint256)',
  'function getReserve(uint256 reserveId) view returns ((address underlying, address hub, uint16 assetId, uint8 decimals, uint24 collateralRisk, uint8 flags, uint32 dynamicConfigKey))',
  'function getDynamicReserveConfig(uint256 reserveId, uint32 dynamicConfigKey) view returns ((uint16 collateralFactor, uint32 maxLiquidationBonus, uint16 liquidationFee))',
]);
const hubAbi = parseAbi([
  'function getAssetDrawnRate(uint256 assetId) view returns (uint256)',
  'function getAssetTotalOwed(uint256 assetId) view returns (uint256)',
  'function getAssetLiquidity(uint256 assetId) view returns (uint256)',
]);
const oracleAbi = parseAbi(['function getReservePrice(uint256 reserveId) view returns (uint256)']);
const erc20Abi = parseAbi(['function symbol() view returns (string)']);

/** JSON-safe row. Market figures come from the hub, because the hub sets the rate and holds the liquidity. */
export interface AaveV4Reserve {
  id: number;
  symbol: string;
  decimals: number;
  /** Market supplied in USD: hub liquidity plus total owed. Null if a read failed. */
  supplyUsd: number | null;
  /** Market borrowed in USD: total owed to the hub. */
  borrowUsd: number | null;
  /** borrowed ÷ supplied, in percent. */
  utilization: number | null;
  /** Hub drawn rate as an annual rate, e.g. 0.0477 for 4.77%. */
  borrowApr: number | null;
  /** Collateral factor in percent. 0 means the reserve cannot be used as collateral. */
  collateralFactor: number | null;
  /** Maximum liquidation bonus in percent of the repaid debt value, e.g. 105 means a 5% bonus. */
  liquidationBonus: number | null;
}

export interface AaveV4Snapshot {
  block: string;
  reserves: AaveV4Reserve[];
}

const RAY = 10 ** 27;
const PRICE_DECIMALS = 10 ** 8;

type Result<T> = { status: 'success'; result: T } | { status: 'failure'; error: Error };
const val = <T,>(r: Result<T> | undefined): T | null => (r && r.status === 'success' ? r.result : null);

export async function readAaveV4Reserves(): Promise<AaveV4Snapshot> {
  const client = createPublicClient({ chain: mainnet, transport: http(AAVE_V4_ETH.rpc, { timeout: 15_000, retryCount: 2 }) });
  const block = await client.getBlockNumber();
  const count = await client.readContract({ address: AAVE_V4_ETH.spoke, abi: spokeAbi, functionName: 'getReserveCount' });
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i));

  const reserves = await client.multicall({
    allowFailure: false,
    contracts: ids.map((id) => ({ address: AAVE_V4_ETH.spoke, abi: spokeAbi, functionName: 'getReserve' as const, args: [id] as const })),
  });

  // Five reads per reserve. allowFailure keeps one broken reserve from hiding the rest.
  const calls = reserves.flatMap((r, i) => {
    const id = ids[i];
    const assetId = BigInt(r.assetId);
    return [
      { address: AAVE_V4_ETH.spoke, abi: spokeAbi, functionName: 'getDynamicReserveConfig' as const, args: [id, r.dynamicConfigKey] as const },
      { address: AAVE_V4_ETH.oracle, abi: oracleAbi, functionName: 'getReservePrice' as const, args: [id] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetDrawnRate' as const, args: [assetId] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetTotalOwed' as const, args: [assetId] as const },
      { address: r.hub, abi: hubAbi, functionName: 'getAssetLiquidity' as const, args: [assetId] as const },
      { address: r.underlying, abi: erc20Abi, functionName: 'symbol' as const },
    ];
  });
  const results = (await client.multicall({ allowFailure: true, contracts: calls })) as Result<unknown>[];

  const rows = reserves.map((r, i): AaveV4Reserve => {
    const [cfg, price, rate, owed, liquidity, symbol] = results.slice(i * 6, i * 6 + 6);
    const c = val(cfg) as { collateralFactor: number; maxLiquidationBonus: number } | null;
    const p = val(price) as bigint | null;
    const rt = val(rate) as bigint | null;
    const o = val(owed) as bigint | null;
    const l = val(liquidity) as bigint | null;
    const dec = Number(r.decimals);
    const priceUsd = p == null ? null : Number(p) / PRICE_DECIMALS;
    const supplied = o == null || l == null ? null : o + l;
    const toUsd = (amount: bigint | null) => (amount == null || priceUsd == null ? null : (Number(amount) / 10 ** dec) * priceUsd);
    return {
      id: i,
      symbol: (val(symbol) as string | null) ?? `#${i}`,
      decimals: dec,
      supplyUsd: toUsd(supplied),
      borrowUsd: toUsd(o),
      utilization: supplied == null || o == null || supplied === 0n ? null : Number((o * 10_000n) / supplied) / 100,
      borrowApr: rt == null ? null : Number(rt) / RAY,
      collateralFactor: c == null ? null : c.collateralFactor / 100,
      liquidationBonus: c == null ? null : c.maxLiquidationBonus / 100,
    };
  });

  return { block: block.toString(), reserves: rows };
}
