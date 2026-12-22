// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Pyth Pro (formerly Pyth Lazer) verifier, as deployed at 0xACeA761c27A909d4D3895128EBe6370FDE2dF481
///         on Arc Mainnet and Arc Testnet (docs.pyth.network/pro/contract-addresses). It checks the signature of an
///         EVM-format update against its trusted signers and returns the signed payload. It stores nothing.
interface IPythLazer {
    function verification_fee() external view returns (uint256);
    function verifyUpdate(bytes calldata update) external payable returns (bytes memory payload, address signer);
}

/// @notice A Chainlink-style feed whose price its owner sets, such as the testnet MockPriceFeed.
interface IOwnedPriceFeed {
    function decimals() external view returns (uint8);
    function setPrice(int256 answer) external;
    function transferOwnership(address newOwner) external;
}

/// @title PythProFeedRelay
/// @notice Owns one settable price feed and writes into it only prices signed by Pyth Pro. Anyone may relay an
///         update: the Pyth Pro contract verifies the signature in the same transaction, then this contract checks
///         the feed ids, freshness and order, converts the price to the feed's decimals and calls `setPrice`.
///         With a quote feed the stored price is base / quote (for example BTC/USD / EUR/USD = BTC in EUR).
/// @dev    The feed stamps `updatedAt` with the block time of the write, so the update itself must be recent:
///         at most `maxDelay` seconds old and not in the future. Updates not newer than the last one are skipped,
///         not reverted, so two relayers sending the same update do not fail. The quote may be older than the
///         update by up to `maxQuoteAge`, because FX feeds pause while their market is closed (EUR/USD from Friday
///         17:00 to Sunday 17:00 New York time). A quote timestamp in the future is refused, and so is a payload that
///         lists the same feed id twice. `queueReleaseFeed` / `executeReleaseFeed` hand the feed back to a wallet (to
///         move the price on purpose in a proof run) only after ADMIN_DELAY (24 h); while released, relayed updates
///         revert because this contract is not owner. The payload parser accepts the properties Hedgora requests
///         (price, exponent, feedUpdateTimestamp) and refuses any other, so an unknown layout can never be misread.
contract PythProFeedRelay is Ownable {
    IPythLazer public immutable pyth;
    IOwnedPriceFeed public immutable feed;
    uint32 public immutable baseFeedId;
    /// @dev 0 when the base feed is already quoted in the feed's unit (USD).
    uint32 public immutable quoteFeedId;
    uint256 public immutable maxDelay;
    uint256 public immutable maxQuoteAge;
    uint8 public immutable feedDecimals;

    /// @notice Payload timestamp (microseconds) of the last update written.
    uint64 public lastTimestampUs;

    uint32 internal constant PAYLOAD_MAGIC = 0x93C7D375;
    uint8 internal constant PROP_PRICE = 0;
    uint8 internal constant PROP_EXPONENT = 4;
    uint8 internal constant PROP_FEED_UPDATE_TIMESTAMP = 12;
    uint256 internal constant MAX_FUTURE = 60;
    /// @notice Wait between queueing a feed release and executing it.
    uint256 public constant ADMIN_DELAY = 24 hours;
    /// @notice A queued release not executed within this window after it is ready expires.
    uint256 public constant ADMIN_GRACE = 14 days;
    /// @notice Queued change => timestamp from which it may execute (0 = not queued).
    mapping(bytes32 => uint256) public readyAt;

    struct Quote {
        int64 price;
        int16 exponent;
        uint64 updatedUs;
        bool seen;
    }

    event Relayed(
        int256 answer, uint64 timestampUs, int64 basePrice, int64 quotePrice, address signer, address indexed relayer
    );
    event Skipped(uint64 timestampUs, uint64 lastTimestampUs);
    event FeedReleased(address indexed to);
    event ReleaseQueued(bytes32 indexed opId, address indexed to, uint256 readyAt);
    event ReleaseCancelled(bytes32 indexed opId);

    error BadMagic();
    error Truncated();
    error ExtraBytes();
    error UnsupportedProperty(uint8 propertyId);
    error MissingFeed(uint32 feedId);
    error MissingValue(uint32 feedId);
    error StaleUpdate(uint64 timestampUs);
    error FutureUpdate(uint64 timestampUs);
    error StaleQuote(uint64 updatedUs);
    error InvalidPrice();
    error RefundFailed();
    error ZeroAddress();
    error DuplicateFeed(uint32 feedId);
    error FutureQuote(uint64 updatedUs);
    error AlreadyQueued(bytes32 opId);
    error NotQueued(bytes32 opId);
    error TooEarly(bytes32 opId, uint256 readyAt);
    error ChangeExpired(bytes32 opId);

    constructor(
        IPythLazer pyth_,
        IOwnedPriceFeed feed_,
        uint32 baseFeedId_,
        uint32 quoteFeedId_,
        uint256 maxDelay_,
        uint256 maxQuoteAge_,
        address owner_
    ) Ownable(owner_) {
        if (address(pyth_) == address(0) || address(feed_) == address(0)) revert ZeroAddress();
        pyth = pyth_;
        feed = feed_;
        baseFeedId = baseFeedId_;
        quoteFeedId = quoteFeedId_;
        maxDelay = maxDelay_;
        maxQuoteAge = maxQuoteAge_;
        feedDecimals = feed_.decimals();
    }

    /// @param update EVM-format Pyth Pro update (envelope with signature), as served by the Pyth Pro API
    function relay(bytes calldata update) external payable {
        uint256 fee = pyth.verification_fee();
        uint256 pay = msg.value < fee ? msg.value : fee; // a short payment lets Pyth revert with its own message
        (bytes memory payload, address signer) = pyth.verifyUpdate{value: pay}(update);
        uint256 change = msg.value - pay;

        (uint64 ts, Quote memory base, Quote memory quote) = _parse(payload);
        if (ts <= lastTimestampUs) {
            emit Skipped(ts, lastTimestampUs);
            _refund(msg.sender, change);
            return;
        }
        uint256 tsSec = ts / 1e6;
        if (tsSec > block.timestamp + MAX_FUTURE) revert FutureUpdate(ts);
        if (tsSec + maxDelay < block.timestamp) revert StaleUpdate(ts);
        if (base.updatedUs / 1e6 + maxDelay < block.timestamp) revert StaleUpdate(base.updatedUs);
        if (base.updatedUs / 1e6 > block.timestamp + MAX_FUTURE) revert FutureQuote(base.updatedUs);
        if (quoteFeedId != 0) {
            if (quote.updatedUs / 1e6 + maxQuoteAge < block.timestamp) revert StaleQuote(quote.updatedUs);
            if (quote.updatedUs / 1e6 > block.timestamp + MAX_FUTURE) revert FutureQuote(quote.updatedUs);
        }

        int256 answer = _convert(base, quote);
        lastTimestampUs = ts;
        feed.setPrice(answer);
        emit Relayed(answer, ts, base.price, quote.price, signer, msg.sender);
        _refund(msg.sender, change);
    }

    /// @notice Queues giving the feed back to `to`. Executable after ADMIN_DELAY. Relaying stops until ownership is
    ///         transferred back to this contract.
    function queueReleaseFeed(address to) external onlyOwner returns (bytes32 opId) {
        if (to == address(0)) revert ZeroAddress();
        opId = releaseFeedOpId(to);
        if (readyAt[opId] != 0) revert AlreadyQueued(opId);
        uint256 at = block.timestamp + ADMIN_DELAY;
        readyAt[opId] = at;
        emit ReleaseQueued(opId, to, at);
    }

    function executeReleaseFeed(address to) external onlyOwner {
        bytes32 opId = releaseFeedOpId(to);
        uint256 at = readyAt[opId];
        if (at == 0) revert NotQueued(opId);
        if (block.timestamp < at) revert TooEarly(opId, at);
        if (block.timestamp > at + ADMIN_GRACE) revert ChangeExpired(opId);
        delete readyAt[opId];
        feed.transferOwnership(to);
        emit FeedReleased(to);
    }

    /// @notice Drops a queued release before it executes.
    function cancelRelease(bytes32 opId) external onlyOwner {
        if (readyAt[opId] == 0) revert NotQueued(opId);
        delete readyAt[opId];
        emit ReleaseCancelled(opId);
    }

    function releaseFeedOpId(address to) public pure returns (bytes32) {
        return keccak256(abi.encode("releaseFeed", to));
    }

    /* ---------- price maths ---------- */

    /// @dev answer = base * 10^(decimals + baseExp) when quoted in USD, else base * 10^(decimals + baseExp - quoteExp) / quote.
    function _convert(Quote memory base, Quote memory quote) internal view returns (int256 answer) {
        if (base.price <= 0) revert InvalidPrice();
        int256 shift = int256(uint256(feedDecimals)) + base.exponent;
        int256 num = int256(base.price);
        int256 den = 1;
        if (quoteFeedId != 0) {
            if (quote.price <= 0) revert InvalidPrice();
            shift -= quote.exponent;
            den = int256(quote.price);
        }
        if (shift > 38 || shift < -38) revert InvalidPrice();
        if (shift >= 0) num *= int256(10 ** uint256(shift));
        else den *= int256(10 ** uint256(-shift));
        answer = num / den;
        if (answer <= 0) revert InvalidPrice();
    }

    /* ---------- payload parsing (big-endian, docs.pyth.network/pro/payload-reference) ---------- */

    function _parse(bytes memory p) internal view returns (uint64 ts, Quote memory base, Quote memory quote) {
        uint256 pos = 0;
        uint256 magic;
        (magic, pos) = _uint(p, pos, 4);
        if (magic != PAYLOAD_MAGIC) revert BadMagic();
        uint256 v;
        (v, pos) = _uint(p, pos, 8);
        ts = uint64(v);
        (, pos) = _uint(p, pos, 1); // channel
        uint256 feeds;
        (feeds, pos) = _uint(p, pos, 1);
        uint32[] memory seen = new uint32[](feeds);
        for (uint256 i; i < feeds; ++i) {
            uint32 id;
            Quote memory q;
            (id, q, pos) = _feed(p, pos);
            // the same feed id twice would let a later entry overwrite the one that was checked
            if (_contains(seen, i, id)) revert DuplicateFeed(id);
            seen[i] = id;
            if (id == baseFeedId) base = q;
            else if (quoteFeedId != 0 && id == quoteFeedId) quote = q;
        }
        if (pos != p.length) revert ExtraBytes();
        _require(base, baseFeedId);
        if (quoteFeedId != 0) _require(quote, quoteFeedId);
    }

    /// @dev One feed entry: its id, and the properties Hedgora reads (price, exponent, feed update timestamp).
    function _feed(bytes memory p, uint256 pos) internal pure returns (uint32 id, Quote memory q, uint256 next) {
        uint256 v;
        uint256 idWide;
        uint256 props;
        (idWide, next) = _uint(p, pos, 4);
        id = uint32(idWide);
        (props, next) = _uint(p, next, 1);
        q = Quote({price: 0, exponent: 0, updatedUs: 0, seen: false});
        for (uint256 k; k < props; ++k) {
            uint256 pid;
            (pid, next) = _uint(p, next, 1);
            if (pid == PROP_PRICE) {
                (v, next) = _uint(p, next, 8);
                q.price = int64(uint64(v));
            } else if (pid == PROP_EXPONENT) {
                (v, next) = _uint(p, next, 2);
                q.exponent = int16(uint16(v));
            } else if (pid == PROP_FEED_UPDATE_TIMESTAMP) {
                uint256 present;
                (present, next) = _uint(p, next, 1);
                if (present != 0) {
                    (v, next) = _uint(p, next, 8);
                    q.updatedUs = uint64(v);
                }
            } else {
                revert UnsupportedProperty(uint8(pid));
            }
        }
        q.seen = true;
    }

    function _contains(uint32[] memory list, uint256 n, uint32 id) internal pure returns (bool) {
        for (uint256 j; j < n; ++j) {
            if (list[j] == id) return true;
        }
        return false;
    }

    function _require(Quote memory q, uint32 id) internal pure {
        if (!q.seen) revert MissingFeed(id);
        if (q.price == 0 || q.updatedUs == 0) revert MissingValue(id);
    }

    function _uint(bytes memory p, uint256 pos, uint256 size) internal pure returns (uint256 v, uint256 next) {
        next = pos + size;
        if (next > p.length) revert Truncated();
        for (uint256 i = pos; i < next; ++i) {
            v = (v << 8) | uint8(p[i]);
        }
    }

    function _refund(address to, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert RefundFailed();
    }
}
