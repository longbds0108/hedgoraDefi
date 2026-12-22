// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockPriceFeed} from "../src/mocks/MockPriceFeed.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";

/// @notice Arc Testnet deployment: core contracts on real testnet USDC/EURC, plus clearly labelled mocks
///         (mock cirBTC collateral, owner-controlled price feeds, mock lending markets).
/// The deployer (a throwaway keystore) wires everything, then offers ownership to ADMIN_ADDRESS. The admin's key
/// is never used here; the admin takes control by calling acceptOwnership() on ProtectionManager.
/// Usage:
///   ADMIN_ADDRESS=0x... KEEPER_ADDRESS=0x... FEED_OWNER_ADDRESS=0x... ARC_TESTNET_USDC=0x3600000000000000000000000000000000000000 \
///   ARC_TESTNET_EURC=0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a \
///   forge script script/Deploy.s.sol --rpc-url arc_testnet --account <throwaway-keystore> --broadcast
/// The public RPC sometimes refuses eth_sendRawTransaction for a moment; script/deploy-testnet.mjs re-sends the
/// same signed bytes and is the script used for the live deployments.
/// The mock feeds go to FEED_OWNER_ADDRESS, a wallet that is not the keeper: the keeper only executes, and moving a
/// test price is a separate role (keeper/feed-refresher.mjs). Without it the deployer keeps the feeds.
contract Deploy is Script {
    uint256 internal constant ARC_TESTNET = 5042002;
    address internal constant EXPOSED_V1_ADMIN = 0xF9642B695D4DDf58599c953a791F94c2e96b6a57;

    function run() external {
        require(block.chainid == ARC_TESTNET, "Arc Testnet only: mocks never go to mainnet");
        address usdc = vm.envAddress("ARC_TESTNET_USDC");
        address eurc = vm.envAddress("ARC_TESTNET_EURC");
        address admin = vm.envAddress("ADMIN_ADDRESS");
        require(admin != EXPOSED_V1_ADMIN, "ADMIN_ADDRESS is the exposed v1 admin");

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        require(deployer != admin && deployer != EXPOSED_V1_ADMIN, "use a fresh throwaway deployer");

        // ---- core ----
        address[] memory tokens = new address[](2);
        tokens[0] = usdc;
        tokens[1] = eurc;
        ReserveVault vault = new ReserveVault(tokens);

        // ---- testnet mocks ----
        MockERC20 mbtc = new MockERC20("Mock cirBTC (testnet)", "mcirBTC", 8);
        MockPriceFeed feedUsd = new MockPriceFeed(8, 80_000e8); // mock cirBTC/USD
        MockPriceFeed feedEur = new MockPriceFeed(8, 74_000e8); // mock cirBTC/EUR
        MockLendingMarket marketUsd = new MockLendingMarket(mbtc, IERC20Metadata(usdc), feedUsd, 0.8e18);
        MockLendingMarket marketEur = new MockLendingMarket(mbtc, IERC20Metadata(eurc), feedEur, 0.8e18);
        // testnet mock borrow rate: 10 % simple interest a year (the market caps it at 100 %)
        marketUsd.setBorrowRate(uint256(0.1e18) / 365 days);
        marketEur.setBorrowRate(uint256(0.1e18) / 365 days);
        MockLendingAdapter adapterUsd = new MockLendingAdapter(marketUsd);
        MockLendingAdapter adapterEur = new MockLendingAdapter(marketEur);

        (ProtectionManager manager, RepayExecutor executor) = _core(vault, deployer, adapterUsd, adapterEur);
        _roles(manager, feedUsd, feedEur);
        manager.transferOwnership(admin); // pending until the admin calls acceptOwnership()

        vm.stopBroadcast();

        console2.log("== Hedgora core (put the first two in apps/web/.env.local) ==");
        console2.log("NEXT_PUBLIC_PROTECTION_MANAGER", address(manager));
        console2.log("NEXT_PUBLIC_RESERVE_VAULT     ", address(vault));
        console2.log("RepayExecutor                 ", address(executor));
        console2.log("== Testnet mocks ==");
        console2.log("Mock cirBTC                   ", address(mbtc));
        console2.log("Mock feed cirBTC/USD          ", address(feedUsd));
        console2.log("Mock feed cirBTC/EUR          ", address(feedEur));
        console2.log("Mock market USDC              ", address(marketUsd));
        console2.log("Mock market EURC              ", address(marketEur));
        console2.log("Adapter USDC                  ", address(adapterUsd));
        console2.log("Adapter EURC                  ", address(adapterEur));
        console2.log("Admin (pending: call acceptOwnership)", admin);
    }

    /// @dev KEEPER_ADDRESS is allowlisted (only consulted by keeperOnly policies). FEED_OWNER_ADDRESS receives the mock
    ///      feeds; it re-posts mock prices before they go stale, and it must not be the keeper.
    function _roles(ProtectionManager manager, MockPriceFeed feedUsd, MockPriceFeed feedEur) internal {
        address keeper = vm.envOr("KEEPER_ADDRESS", address(0));
        address feedOwner = vm.envOr("FEED_OWNER_ADDRESS", address(0));
        require(feedOwner == address(0) || feedOwner != keeper, "the feed owner must not be the keeper");
        // keepers take effect after ADMIN_DELAY: run manager.executeSetKeeper(keeper, true) once it has passed
        if (keeper != address(0)) manager.queueSetKeeper(keeper, true);
        if (feedOwner != address(0)) {
            feedUsd.transferOwnership(feedOwner);
            feedEur.transferOwnership(feedOwner);
        }
    }

    /// @dev The two adapters are enabled at construction; any later adapter change waits 24 hours.
    function _core(ReserveVault vault, address deployer, MockLendingAdapter a, MockLendingAdapter b)
        internal
        returns (ProtectionManager manager, RepayExecutor executor)
    {
        address[] memory adapters = new address[](2);
        adapters[0] = address(a);
        adapters[1] = address(b);
        manager = new ProtectionManager(vault, deployer, 1 hours, adapters);
        executor = new RepayExecutor(address(manager));
        manager.bindExecutor(executor);
        vault.bind(address(manager), address(executor));
    }
}
