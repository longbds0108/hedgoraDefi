// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Optional interface for a lending adapter (or a price feed) whose price can be refreshed with signed data
///         inside the same transaction that reads it. ProtectionManager.executeProtectionWithPrice calls it on the
///         policy's adapter, which is allowlisted by the admin, then reads the position.
interface IPriceUpdatable {
    /// @param data provider-specific signed update; the implementation must verify it before the price is used.
    function updatePrice(bytes calldata data) external payable;
}
