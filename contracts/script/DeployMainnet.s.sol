// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RepayExecutor} from "../src/RepayExecutor.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {IPriceUpdatable} from "../src/interfaces/IPriceUpdatable.sol";
import {MorphoBlueAdapter} from "../src/adapters/MorphoBlueAdapter.sol";
import {IMorphoBlue} from "../src/adapters/external/IMorphoBlue.sol";

/// @notice Arc Mainnet deployment of the core contracts and the Morpho Blue adapter for the cirBTC / USDC market.
///         No mocks: USDC is the real Arc USDC, the market and the BTC/USD feed are the live ones.
///         The deployer keeps ownership (no admin address is given). Deposits, policies and keepers are not set up here.
///
/// Usage (the deployer key is read from a keystore, never typed into a command):
///   cast wallet import hedgora-deployer --interactive            # once: paste the key, set a password
///   forge script script/DeployMainnet.s.sol --rpc-url https://rpc.mainnet.arc.io \
///     --account hedgora-deployer --sender <deployer address> --broadcast
/// Without --broadcast the script only simulates on a fork of Arc Mainnet.
contract DeployMainnet is Script {
    uint256 internal constant ARC_MAINNET = 5042;

    // Arc Mainnet addresses, checked on-chain (see docs/SOURCES.md)
    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant MORPHO = 0x34CD04070dD72b14E241112F6d83812Df5Af7fCD;
    bytes32 internal constant MORPHO_MARKET_CIRBTC_USDC = 0xc2db905f174e5defcce01d321b09f15f78856a36a21b90cc7e1abbc29225815d;
    address internal constant BTC_USD_FEED = 0x7777547914e03BCbB04Ae034942765a0dbb26aE3;

    uint256 internal constant MAX_ORACLE_AGE = 1 hours;

    function run() external {
        require(block.chainid == ARC_MAINNET, "Arc Mainnet only");
        // The live feed must exist and be fresh before anything is deployed against it.
        (, int256 answer,, uint256 updatedAt,) = AggregatorV3Interface(BTC_USD_FEED).latestRoundData();
        require(answer > 0, "feed price");
        require(block.timestamp - updatedAt < MAX_ORACLE_AGE, "feed stale");

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();

        address[] memory tokens = new address[](1);
        tokens[0] = USDC;
        ReserveVault vault = new ReserveVault(tokens);
        MorphoBlueAdapter adapter = new MorphoBlueAdapter(
            IMorphoBlue(MORPHO), MORPHO_MARKET_CIRBTC_USDC, AggregatorV3Interface(BTC_USD_FEED), IPriceUpdatable(address(0))
        );
        // The adapter is enabled at construction; any later adapter change goes through the 24-hour timelock.
        // (The contracts already on Arc Mainnet were built from an earlier commit, before the timelock.)
        address[] memory adapters = new address[](1);
        adapters[0] = address(adapter);
        ProtectionManager manager = new ProtectionManager(vault, deployer, MAX_ORACLE_AGE, adapters);
        RepayExecutor executor = new RepayExecutor(address(manager));
        manager.bindExecutor(executor);
        vault.bind(address(manager), address(executor));

        vm.stopBroadcast();

        console2.log("== Hedgora mainnet (Arc Mainnet, chain 5042) ==");
        console2.log("deployer / owner        ", deployer);
        console2.log("ReserveVault            ", address(vault));
        console2.log("ProtectionManager       ", address(manager));
        console2.log("RepayExecutor           ", address(executor));
        console2.log("MorphoBlueAdapter       ", address(adapter));
        console2.log("Morpho market cirBTC/USDC", vm.toString(MORPHO_MARKET_CIRBTC_USDC));
        console2.log("BTC/USD feed            ", BTC_USD_FEED);
        console2.log("maxOracleAge (s)        ", MAX_ORACLE_AGE);
    }
}
