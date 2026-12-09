// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";
import {StorkPriceAdapter} from "../src/oracles/StorkPriceAdapter.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {StorkStructs} from "../src/oracles/IStork.sol";
import {StorkHarness} from "./helpers/StorkHarness.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// @dev Stork-priced market: the price is refreshed with a signed update inside executeProtectionWithPrice.
contract StorkPriceTest is BaseTest {
    uint256 internal storkPk = 0x5707C;
    StorkHarness internal stork;
    StorkPriceAdapter internal storkFeed;
    MockLendingMarket internal storkMarket;
    MockLendingAdapter internal storkAdapter;
    uint256 internal id;
    address internal carol = makeAddr("carol");

    function setUp() public override {
        super.setUp();
        stork = new StorkHarness(vm.addr(storkPk));
        storkFeed = new StorkPriceAdapter(stork, "BTCUSD");
        stork.updateTemporalNumericValuesV1{value: 1}(_one(80_000e18, block.timestamp));
        storkMarket = new MockLendingMarket(mbtc, usdc, AggregatorV3Interface(address(storkFeed)), 0.8e18);
        storkAdapter = new MockLendingAdapter(storkMarket);
        AdminOps.setAdapter(manager, admin, address(storkAdapter), true);
        usdc.mint(address(this), 100_000 * USD);
        usdc.approve(address(storkMarket), type(uint256).max);
        storkMarket.supply(100_000 * USD);

        // alice: 0.1 BTC at 80,000, debt 4,000 -> HF 1.6
        _openPosition(alice, storkMarket, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 3_000 * USD);
        id = _create(alice, _params(storkAdapter, alice), 3_000 * USD);
        vm.deal(carol, 1 ether);
        vm.deal(keeper, 1 ether);
    }

    function _input(int192 price, uint256 tsSec, uint256 pk) internal view returns (StorkStructs.TemporalNumericValueInput memory u) {
        u.temporalNumericValue = StorkStructs.TemporalNumericValue(uint64(tsSec * 1e9), price);
        u.id = keccak256("BTCUSD");
        u.publisherMerkleRoot = keccak256("publishers");
        u.valueComputeAlgHash = keccak256("median");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, stork.messageHash(u));
        (u.v, u.r, u.s) = (v, r, s);
    }

    function _one(int192 price, uint256 tsSec) internal view returns (StorkStructs.TemporalNumericValueInput[] memory a) {
        a = new StorkStructs.TemporalNumericValueInput[](1);
        a[0] = _input(price, tsSec, storkPk);
    }

    function _bytes(StorkStructs.TemporalNumericValueInput memory u) internal pure returns (bytes memory) {
        StorkStructs.TemporalNumericValueInput[] memory a = new StorkStructs.TemporalNumericValueInput[](1);
        a[0] = u;
        return abi.encode(a);
    }

    function test_FeedReadsStorkValueAndTime() public view {
        (, int256 answer,, uint256 updatedAt,) = storkFeed.latestRoundData();
        assertEq(answer, 80_000e18);
        assertEq(updatedAt, block.timestamp);
        assertEq(storkFeed.decimals(), 18);
        (uint256 value,) = storkMarket.collateralValue(alice);
        assertEq(value, 8_000 * USD, "0.1 BTC at 80,000 with an 18-decimal feed");
    }

    function test_StalePriceBlocksPlainExecution_SignedUpdateExecutesInSameTx() public {
        vm.warp(block.timestamp + 2 hours); // stored Stork value older than maxOracleAge (1 h)
        assertEq(uint8(manager.quote(id).skip), uint8(ProtectionManager.Skip.StalePrice));
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.StalePrice));
        manager.executeProtection(id, ver);

        // a fresh signed price of 60,000 -> HF 1.2: the update is verified, stored and used in the same call
        ver = manager.policy(id).version;
        vm.prank(carol);
        uint256 paid = manager.executeProtectionWithPrice{value: 1}(id, ver, _bytes(_input(60_000e18, block.timestamp, storkPk)));
        assertEq(paid, 1_000 * USD, "maxPerExecution binds");
        (, int256 answer,, uint256 updatedAt,) = storkFeed.latestRoundData();
        assertEq(answer, 60_000e18);
        assertEq(updatedAt, block.timestamp);
        assertEq(storkMarket.debtOf(alice), 3_000 * USD);
    }

    function test_ForgedSignatureRejected() public {
        vm.warp(block.timestamp + 2 hours);
        bytes memory forged = _bytes(_input(60_000e18, block.timestamp, 0xBAD));
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(StorkHarness.InvalidSignature.selector);
        manager.executeProtectionWithPrice{value: 1}(id, ver, forged);
        assertEq(storkMarket.debtOf(alice), 4_000 * USD);
    }

    function test_TamperedValueRejected() public {
        StorkStructs.TemporalNumericValueInput memory u = _input(80_000e18, block.timestamp + 1, storkPk);
        u.temporalNumericValue.quantizedValue = 50_000e18; // signature was for 80,000
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(StorkHarness.InvalidSignature.selector);
        manager.executeProtectionWithPrice{value: 1}(id, ver, _bytes(u));
    }

    function test_UpdateForAnotherFeedRejected() public {
        StorkStructs.TemporalNumericValueInput memory u = _input(60_000e18, block.timestamp + 1, storkPk);
        u.id = keccak256("ETHUSD");
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(StorkPriceAdapter.WrongFeed.selector, keccak256("BTCUSD"), keccak256("ETHUSD")));
        manager.executeProtectionWithPrice{value: 1}(id, ver, _bytes(u));
    }

    function test_MoreThanOneUpdateRejected() public {
        StorkStructs.TemporalNumericValueInput[] memory a = new StorkStructs.TemporalNumericValueInput[](2);
        a[0] = _input(60_000e18, block.timestamp + 1, storkPk);
        a[1] = _input(60_000e18, block.timestamp + 2, storkPk);
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(StorkPriceAdapter.OneUpdateOnly.selector);
        manager.executeProtectionWithPrice{value: 2}(id, ver, abi.encode(a));
    }

    function test_OldSignedUpdateStillFailsFreshnessCheck() public {
        vm.warp(block.timestamp + 3 hours);
        // validly signed and newer than the stored value, but 2 h old: maxOracleAge still refuses it
        bytes memory old = _bytes(_input(60_000e18, block.timestamp - 2 hours, storkPk));
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.StalePrice));
        manager.executeProtectionWithPrice{value: 1}(id, ver, old);
    }

    function test_InsufficientFeeRejected() public {
        vm.warp(block.timestamp + 2 hours);
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(StorkHarness.InsufficientFee.selector);
        manager.executeProtectionWithPrice(id, ver, u);
    }

    function test_NotFresherUpdateIsSkippedNotReverted() public {
        stork.updateTemporalNumericValuesV1{value: 1}(_one(60_000e18, block.timestamp + 10));
        vm.warp(block.timestamp + 10);
        // same signed update again (a second executor raced with it): skipped, execution still runs
        bytes memory same = _bytes(_input(60_000e18, block.timestamp, storkPk));
        vm.expectEmit(address(storkFeed));
        emit StorkPriceAdapter.PriceUpdateSkipped(keccak256("BTCUSD"), uint64(block.timestamp * 1e9), uint64(block.timestamp * 1e9));
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        assertEq(manager.executeProtectionWithPrice{value: 1}(id, ver, same), 1_000 * USD);
    }

    function test_TwoExecutorsWithTheSameUpdate_SecondRevertsOnCooldown() public {
        vm.warp(block.timestamp + 2 hours);
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        manager.executeProtectionWithPrice{value: 1}(id, ver, u);
        ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.Cooldown));
        manager.executeProtectionWithPrice{value: 1}(id, ver, u);
    }

    function test_EmptyUpdateRejected() public {
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(ProtectionManager.EmptyPriceUpdate.selector);
        manager.executeProtectionWithPrice(id, ver, "");
    }

    function test_AdapterWithoutSignedPriceRefusesUpdate() public {
        // BaseTest's USDC market reads a MockPriceFeed, which has no updatePrice
        _openPosition(bob, marketUsd, 0.1e8, 4_000 * USD);
        _fundReserve(bob, usdc, 3_000 * USD);
        uint256 bobId = _create(bob, _params(adapterUsd, bob), 3_000 * USD);
        feedUsd.setPrice(60_000e8);
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));
        uint32 ver = manager.policy(bobId).version;
        vm.prank(carol);
        vm.expectRevert();
        manager.executeProtectionWithPrice{value: 1}(bobId, ver, u);
        ver = manager.policy(bobId).version;
        vm.prank(carol);
        assertEq(manager.executeProtection(bobId, ver), 1_000 * USD, "the plain path still works");
    }

    function test_PriceVariantHonoursKeeperOnlyAndStatus() public {
        vm.warp(block.timestamp + 2 hours);
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));

        ProtectionManager.Params memory p = _params(storkAdapter, alice);
        p.keeperOnly = true;
        vm.prank(alice);
        manager.updatePolicy(id, p);
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        vm.expectRevert(ProtectionManager.NotKeeper.selector);
        manager.executeProtectionWithPrice{value: 1}(id, ver, u);

        vm.prank(alice);
        manager.pausePolicy(id);
        ver = manager.policy(id).version;
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.NotExecutable.selector, ProtectionManager.Skip.NotActive));
        manager.executeProtectionWithPrice{value: 1}(id, ver, u);
        // nothing reached the oracle in any refused call
        (, int256 answer,,,) = storkFeed.latestRoundData();
        assertEq(answer, 80_000e18);
    }

    /// The admin pause stops new exposure only: a signed-price execution still protects the position.
    function test_PriceVariantRunsDuringAdminPause() public {
        vm.warp(block.timestamp + 2 hours);
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));
        vm.prank(admin);
        manager.pause();
        assertTrue(manager.paused());
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        uint256 amount = manager.executeProtectionWithPrice{value: 1}(id, ver, u);
        assertGt(amount, 0);
        (, int256 answer,,,) = storkFeed.latestRoundData();
        assertEq(answer, 60_000e18);
    }

    /// FIX 6 on the signed-price path: a stale version reverts before the update reaches the oracle.
    function test_PriceVariantChecksTheVersion() public {
        vm.warp(block.timestamp + 2 hours);
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));
        ProtectionManager.Params memory p = _params(storkAdapter, alice);
        vm.prank(alice);
        manager.updatePolicy(id, p); // version 2
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ProtectionManager.VersionChanged.selector, 1, 2));
        manager.executeProtectionWithPrice{value: 1}(id, 1, u);
        (, int256 answer,,,) = storkFeed.latestRoundData();
        assertEq(answer, 80_000e18, "the update never reached the oracle");
        vm.prank(carol);
        assertGt(manager.executeProtectionWithPrice{value: 1}(id, 2, u), 0);
    }

    function test_FirstEverValueAccepted() public {
        StorkPriceAdapter fresh = new StorkPriceAdapter(stork, "BTCEUR");
        StorkStructs.TemporalNumericValueInput memory u = _input(70_000e18, block.timestamp, storkPk);
        u.id = keccak256("BTCEUR");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(storkPk, stork.messageHash(u));
        (u.v, u.r, u.s) = (v, r, s);
        fresh.updatePrice{value: 1}(_bytes(u));
        (, int256 answer,,,) = fresh.latestRoundData();
        assertEq(answer, 70_000e18);
    }
}
