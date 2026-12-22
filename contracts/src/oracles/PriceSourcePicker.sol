// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AggregatorV3Interface} from "../interfaces/AggregatorV3Interface.sol";

/// @title PriceSourcePicker
/// @notice Chooses the price source ProtectionManager uses for an adapter (ProtectionManager._oracle). It is a separate
///         library only to keep ProtectionManager under the 24 KB contract size limit: deployments link its address
///         (script/deploy-testnet-v5.mjs, linkLibrary). It holds no state and has no admin.
library PriceSourcePicker {
    /// @dev Usable: a source was picked (or the list is empty). Stale: no source is fresh, or the primary cannot be
    ///      read while a fallback is used. Deviation: two or more fresh sources are more than maxDeviationBps apart.
    enum Verdict {
        Usable,
        Stale,
        Deviation
    }

    /// @dev feed = 0 for an adapter without sources. index: the position of the used source in the adapter's list
    ///      (0 = primary). ageSec: the used source's age. When index > 0, num (the used price) and den (the primary's
    ///      last reading) rescale the collateral value. deviationBps: the largest gap between fresh sources, in bps.
    struct Pick {
        Verdict verdict;
        address feed;
        uint256 index;
        uint256 ageSec;
        uint256 num;
        uint256 den;
        uint256 deviationBps;
    }

    /// @notice Priority order: the first fresh source is used (list[0] is the primary). Stale sources are dropped; a
    ///         source that reverts or reports a non-positive or future timestamp is treated as stale.
    function pick(AggregatorV3Interface[] storage list, uint256 maxAge, uint256 maxDeviationBps)
        public
        view
        returns (Pick memory o)
    {
        uint256 n = list.length;
        if (n == 0) return o;
        uint256 pP;
        bool okP;
        uint256 fresh;
        uint256 lo = type(uint256).max;
        uint256 hi;
        for (uint256 i = 0; i < n; ++i) {
            (bool ok, uint256 p, uint256 t) = _read(list[i]);
            if (i == 0) (okP, pP) = (ok, p);
            if (!ok || !_fresh(t, maxAge)) continue;
            if (fresh == 0) {
                // the first usable source is the one used
                o.feed = address(list[i]);
                o.index = i;
                o.ageSec = block.timestamp - t;
                o.num = p;
            }
            ++fresh;
            if (p < lo) lo = p;
            if (p > hi) hi = p;
        }
        if (fresh == 0) {
            o.verdict = Verdict.Stale;
            return o;
        }
        // any pair of fresh sources is compared: the widest gap is the lowest and the highest reading
        if (fresh > 1) {
            o.deviationBps = _deviationBps(lo, hi);
            if (o.deviationBps > maxDeviationBps) {
                o.verdict = Verdict.Deviation;
                return o;
            }
        }
        if (o.index != 0) {
            // a fallback is used: the primary's last reading is needed to rescale the collateral value
            if (!okP) {
                o.verdict = Verdict.Stale;
                return o;
            }
            o.den = pP;
        }
    }

    /// @dev Same selector as ProtectionManager.InvalidParams, so a revert from this library looks the same to callers.
    error InvalidParams(string reason);

    /// @notice Checks a queued list of price sources: at most maxSources, non-zero, deployed, distinct, equal decimals.
    ///         An empty list is valid (the check is off for the adapter).
    function checkSources(address[] memory sources, uint256 maxSources) public view {
        uint256 n = sources.length;
        if (n > maxSources) revert InvalidParams("price sources");
        if (n == 0) return;
        uint8 dec = AggregatorV3Interface(sources[0]).decimals();
        for (uint256 i = 0; i < n; ++i) {
            address a = sources[i];
            if (a == address(0) || a.code.length == 0) revert InvalidParams("price source");
            for (uint256 j = 0; j < i; ++j) {
                if (sources[j] == a) revert InvalidParams("price sources");
            }
            if (AggregatorV3Interface(a).decimals() != dec) revert InvalidParams("decimals");
        }
    }

    /// @dev A reading of a price feed: ok only for a positive answer with a timestamp that is set and not in the future.
    function _read(AggregatorV3Interface feed) private view returns (bool ok, uint256 price, uint256 updatedAt) {
        // slither-disable-next-line unused-return (roundId and answeredInRound are not used: freshness is updatedAt, checked here)
        try feed.latestRoundData() returns (uint80, int256 answer, uint256, uint256 t, uint80) {
            if (answer <= 0 || t == 0 || t > block.timestamp) return (false, 0, 0);
            return (true, uint256(answer), t);
        } catch {
            return (false, 0, 0);
        }
    }

    function _fresh(uint256 updatedAt, uint256 maxAge) private view returns (bool) {
        return block.timestamp - updatedAt <= maxAge; // updatedAt <= block.timestamp (checked in _read)
    }

    /// @dev |a - b| / min(a, b), in bps. Both prices are positive.
    function _deviationBps(uint256 a, uint256 b) private pure returns (uint256) {
        uint256 diff = a > b ? a - b : b - a;
        return (diff * 10_000) / (a < b ? a : b);
    }
}
