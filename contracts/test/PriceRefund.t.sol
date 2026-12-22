// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BaseTest} from "./Base.t.sol";
import {ProtectionManager} from "../src/ProtectionManager.sol";
import {MockLendingMarket} from "../src/mocks/MockLendingMarket.sol";
import {MockLendingAdapter} from "../src/mocks/MockLendingAdapter.sol";
import {StorkPriceAdapter} from "../src/oracles/StorkPriceAdapter.sol";
import {AggregatorV3Interface} from "../src/interfaces/AggregatorV3Interface.sol";
import {IPriceUpdatable} from "../src/interfaces/IPriceUpdatable.sol";
import {MorphoBlueAdapter} from "../src/adapters/MorphoBlueAdapter.sol";
import {IMorphoBlue, MarketParams} from "../src/adapters/external/IMorphoBlue.sol";
import {StorkStructs} from "../src/oracles/IStork.sol";
import {StorkHarness} from "./helpers/StorkHarness.sol";
import {MorphoBlueMock, FixedRateIrm, SettableMorphoOracle} from "./helpers/MorphoBlueMock.sol";
import {AdminOps} from "./helpers/AdminOps.sol";

/// @dev A caller whose refund handler tries to re-enter executeProtection while the refund is in flight.
contract ReentrantRefundCaller {
    ProtectionManager internal immutable manager;
    uint256 internal immutable policyId;

    constructor(ProtectionManager manager_, uint256 policyId_) {
        manager = manager_;
        policyId = policyId_;
    }

    function attack(bytes calldata update) external payable {
        manager.executeProtectionWithPrice{value: msg.value}(policyId, manager.policy(policyId).version, update);
    }

    function claim() external {
        manager.withdrawRefund();
    }

    receive() external payable {
        manager.executeProtection(policyId, manager.policy(policyId).version); // nonReentrant: must revert, which makes the refund fail
    }
}

/// @notice The price-update path must never keep ETH: exact fee, excess, skipped update, reentrancy, stray ETH.
contract PriceRefundTest is BaseTest {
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

        _openPosition(alice, storkMarket, 0.1e8, 4_000 * USD);
        _fundReserve(alice, usdc, 3_000 * USD);
        id = _create(alice, _params(storkAdapter, alice), 3_000 * USD);
        vm.deal(carol, 1 ether);
        vm.warp(block.timestamp + 2 hours); // the 80k price is now stale: the signed 60k update is needed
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

    function _noEtherLeft() internal view {
        assertEq(address(manager).balance, 0, "manager kept ETH");
        assertEq(address(storkAdapter).balance, 0, "market adapter kept ETH");
        assertEq(address(storkFeed).balance, 0, "feed kept ETH");
    }

    function test_ExactFee_CallerPaysOnlyTheFee() public {
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));
        uint256 before = carol.balance;
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        manager.executeProtectionWithPrice{value: 1}(id, ver, u);
        assertEq(before - carol.balance, 1, "exactly Stork's fee");
        _noEtherLeft();
    }

    function test_Excess_IsRefundedToTheCaller() public {
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));
        uint256 before = carol.balance;
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        manager.executeProtectionWithPrice{value: 1 ether}(id, ver, u);
        assertEq(before - carol.balance, 1, "only the fee is kept, the rest comes back");
        _noEtherLeft();
    }

    function test_SkippedUpdate_RefundsEverything() public {
        stork.updateTemporalNumericValuesV1{value: 1}(_one(60_000e18, block.timestamp + 10));
        vm.warp(block.timestamp + 10);
        bytes memory same = _bytes(_input(60_000e18, block.timestamp, storkPk));
        vm.deal(carol, 10 ether);
        uint256 before = carol.balance;
        uint32 ver = manager.policy(id).version;
        vm.prank(carol);
        assertEq(manager.executeProtectionWithPrice{value: 5 ether}(id, ver, same), 1_000 * USD);
        assertEq(before, carol.balance, "a skipped update costs nothing");
        _noEtherLeft();
    }

    /// The refund's receiver re-enters and reverts, so the push fails. The execution is not blocked: the 1 wei is
    /// credited to the caller, who can withdraw it later (withdrawRefund), and the repayment has happened.
    function test_RefundCallerThatReentersIsCredited() public {
        ReentrantRefundCaller attacker = new ReentrantRefundCaller(manager, id);
        vm.deal(address(attacker), 1 ether);
        bytes memory u = _bytes(_input(60_000e18, block.timestamp, storkPk));
        uint256 debtBefore = storkMarket.debtOf(alice);
        // 2 wei sent, 1 wei fee: the 1 wei refund reaches the receiver, whose re-entry reverts, so it is credited
        attacker.attack{value: 2}(u);
        assertEq(manager.refundOf(address(attacker)), 1, "the refund is credited, not lost");
        assertLt(storkMarket.debtOf(alice), debtBefore, "the execution still repaid");
        // withdrawing it reaches the same receiver again, which still refuses: the credit stays
        vm.expectRevert(ProtectionManager.RefundFailed.selector);
        attacker.claim();
        assertEq(manager.refundOf(address(attacker)), 1);
    }

    function test_ProtectionManager_RefusesStrayEther() public {
        vm.prank(carol);
        (bool ok,) = address(manager).call{value: 1}("");
        assertFalse(ok);
        assertEq(address(manager).balance, 0);
    }

    function test_MorphoAdapter_ForwardsFeeAndReturnsTheRest() public {
        MorphoBlueMock morpho = new MorphoBlueMock();
        SettableMorphoOracle oracle = new SettableMorphoOracle();
        oracle.setPrice(80_000 * 1e34);
        oracle.setFeeds(address(storkFeed), address(0), address(0), address(0));
        FixedRateIrm irm = new FixedRateIrm(uint256(0.1e18) / 365 days);
        bytes32 mid = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(oracle), address(irm), 0.8e18));
        MorphoBlueAdapter morphoAdapter = new MorphoBlueAdapter(
            IMorphoBlue(address(morpho)), mid, AggregatorV3Interface(address(storkFeed)), IPriceUpdatable(address(storkFeed))
        );

        bytes memory u = _bytes(_input(60_000e18, block.timestamp + 1, storkPk)); // fresher than the stored value
        uint256 before = carol.balance;
        vm.prank(carol);
        morphoAdapter.updatePrice{value: 5}(u);
        assertEq(before - carol.balance, 1, "Stork's fee only; 4 wei come back");
        assertEq(address(morphoAdapter).balance, 0);
        assertEq(address(storkFeed).balance, 0);
    }

    function test_MorphoAdapter_RefusesStrayEther() public {
        MorphoBlueMock morpho = new MorphoBlueMock();
        SettableMorphoOracle oracle = new SettableMorphoOracle();
        oracle.setPrice(80_000 * 1e34);
        oracle.setFeeds(address(storkFeed), address(0), address(0), address(0));
        FixedRateIrm irm = new FixedRateIrm(uint256(0.1e18) / 365 days);
        bytes32 mid = morpho.createMarket(MarketParams(address(usdc), address(mbtc), address(oracle), address(irm), 0.8e18));
        MorphoBlueAdapter morphoAdapter = new MorphoBlueAdapter(
            IMorphoBlue(address(morpho)), mid, AggregatorV3Interface(address(storkFeed)), IPriceUpdatable(address(storkFeed))
        );
        vm.prank(carol);
        (bool ok,) = address(morphoAdapter).call{value: 1}("");
        assertFalse(ok);
    }
}
