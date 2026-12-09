/**
 * Read-only ABIs for Morpho Blue and the Hedgora Morpho adapter (Arc Mainnet).
 * Kept apart from lib/abi.ts, which is generated from contracts/out.
 * Signatures match contracts/src/adapters/external/IMorphoBlue.sol and contracts/src/adapters/MorphoBlueAdapter.sol.
 */
import { parseAbi } from 'viem';

export const morphoAbi = parseAbi([
  'function position(bytes32 id, address user) view returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral)',
  'function market(bytes32 id) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)',
]);

export const lendingAdapterAbi = parseAbi([
  'function positionIdOf(address user) pure returns (bytes32)',
  'function positionState(bytes32 positionId) view returns ((address owner, address debtToken, uint256 debt, uint256 collateralValue, uint256 lt, uint256 priceUpdatedAt))',
]);
