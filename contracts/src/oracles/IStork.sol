// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice The subset of Stork's EVM oracle used by Hedgora. Signatures and struct layout follow Stork's official SDK
///         (github.com/Stork-Oracle/stork-external, chains/evm/sdks/stork_evm_sdk, Apache-2.0). Written here, not copied.
///         Arc Testnet and Arc Mainnet: 0xacC0a0cF13571d30B4b8637996F5D6D774d4fd62 (docs.stork.network, see docs/SOURCES.md).
library StorkStructs {
    struct TemporalNumericValue {
        uint64 timestampNs; // nanoseconds
        int192 quantizedValue; // value * 1e18
    }

    struct TemporalNumericValueInput {
        TemporalNumericValue temporalNumericValue;
        bytes32 id; // keccak256 of the asset id, e.g. keccak256("BTCUSD")
        bytes32 publisherMerkleRoot;
        bytes32 valueComputeAlgHash;
        bytes32 r;
        bytes32 s;
        uint8 v;
    }
}

interface IStork {
    /// @dev Verifies every signature against Stork's signing keys (reverts InvalidSignature), stores the values that are
    ///      fresher than the stored ones, reverts NoFreshUpdate if none is, and InsufficientFee if msg.value is short.
    function updateTemporalNumericValuesV1(StorkStructs.TemporalNumericValueInput[] calldata updateData) external payable;

    /// @dev Reverts NotFound if the feed was never written. Does not check freshness.
    function getTemporalNumericValueUnsafeV1(bytes32 id) external view returns (StorkStructs.TemporalNumericValue memory);

    function getUpdateFeeV1(StorkStructs.TemporalNumericValueInput[] calldata updateData) external view returns (uint256);
}
