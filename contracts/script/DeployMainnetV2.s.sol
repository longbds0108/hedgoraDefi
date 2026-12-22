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

/// @notice Future Arc Mainnet redeploy (v2): the same contracts and checks as DeployMainnet.s.sol, with the
///         price-update refund fix. It does NOT run unless CONFIRM_MAINNET=yes, and it is not to be run before an
///         independent audit. Ownership is not given to the deployer: it is offered to OWNER_ADDRESS, who must
///         accept it (Ownable2Step), so no single deployment key stays in control.
///
/// Usage (the deployer key comes from a keystore, never typed into a command):
///   OWNER_ADDRESS=0x... CONFIRM_MAINNET=yes \
///   forge script script/DeployMainnetV2.s.sol --rpc-url https://rpc.mainnet.arc.io \
///     --account <deployer-keystore> --sender <deployer address> --broadcast
/// Without --broadcast the script only simulates on a fork of Arc Mainnet.
contract DeployMainnetV2 is Script {
    uint256 internal constant ARC_MAINNET = 5042;

    // Arc Mainnet addresses, checked on-chain (see docs/SOURCES.md)
    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant MORPHO = 0x34CD04070dD72b14E241112F6d83812Df5Af7fCD;
    bytes32 internal constant MORPHO_MARKET_CIRBTC_USDC = 0xc2db905f174e5defcce01d321b09f15f78856a36a21b90cc7e1abbc29225815d;
    address internal constant BTC_USD_FEED = 0x7777547914e03BCbB04Ae034942765a0dbb26aE3;
    // The v1 mainnet owner. Its key is the one the repo flags as exposed in contracts/script/Deploy.s.sol.
    address internal constant EXPOSED_V1_ADMIN = 0xF9642B695D4DDf58599c953a791F94c2e96b6a57;

    uint256 internal constant MAX_ORACLE_AGE = 1 hours;

    function run() external {
        require(block.chainid == ARC_MAINNET, "Arc Mainnet only");
        require(keccak256(bytes(vm.envOr("CONFIRM_MAINNET", string("")))) == keccak256("yes"), "set CONFIRM_MAINNET=yes");
        address newOwner = vm.envAddress("OWNER_ADDRESS");
        require(newOwner != address(0) && newOwner != EXPOSED_V1_ADMIN, "OWNER_ADDRESS must be a new, non-zero address");

        (, int256 answer,, uint256 updatedAt,) = AggregatorV3Interface(BTC_USD_FEED).latestRoundData();
        require(answer > 0, "feed price");
        require(block.timestamp - updatedAt < MAX_ORACLE_AGE, "feed stale");

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        require(deployer != newOwner && deployer != EXPOSED_V1_ADMIN, "use a fresh deployer, not the owner");

        address[] memory tokens = new address[](1);
        tokens[0] = USDC;
        ReserveVault vault = new ReserveVault(tokens);
        // Rescuer convention (owner decision, 2026-12-22): after deploy, the deployer calls adapter.setRescuer(<multisig Safe>)
        // once. The rescuer is a Safe, never the keeper or an EOA, and it cannot be changed. This script does not call it.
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
        manager.transferOwnership(newOwner); // pending until newOwner calls acceptOwnership()

        vm.stopBroadcast();

        console2.log("== Hedgora mainnet v2 (Arc Mainnet, chain 5042) ==");
        console2.log("deployer                ", deployer);
        console2.log("owner (pending accept)  ", newOwner);
        console2.log("ReserveVault            ", address(vault));
        console2.log("ProtectionManager       ", address(manager));
        console2.log("RepayExecutor           ", address(executor));
        console2.log("MorphoBlueAdapter       ", address(adapter));
        console2.log("maxOracleAge (s)        ", MAX_ORACLE_AGE);
    }
}
