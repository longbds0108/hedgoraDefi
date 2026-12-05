// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IStork, StorkStructs} from "../../src/oracles/IStork.sol";

/// @dev Test double with the same verification rules as Stork's contract (Stork.sol + StorkVerify.sol, Apache-2.0):
///      message = keccak256(abi.encodePacked(storkPubKey, id, uint256(timestampNs), int256(value), merkleRoot, algHash)),
///      signed as an Ethereum signed message, v in {27, 28}; only fresher values are stored; NoFreshUpdate when none
///      is; fee = 1 wei per stored update (the value read on Arc Testnet).
contract StorkHarness is IStork {
    error InsufficientFee();
    error NoFreshUpdate();
    error NotFound();
    error InvalidSignature();

    address public immutable storkPublicKey;
    uint256 public constant singleUpdateFeeInWei = 1;
    mapping(bytes32 => StorkStructs.TemporalNumericValue) internal _latest;

    constructor(address signer) {
        storkPublicKey = signer;
    }

    function messageHash(StorkStructs.TemporalNumericValueInput memory u) public view returns (bytes32) {
        return MessageHashUtils.toEthSignedMessageHash(
            keccak256(
                abi.encodePacked(
                    storkPublicKey,
                    u.id,
                    uint256(u.temporalNumericValue.timestampNs),
                    int256(u.temporalNumericValue.quantizedValue),
                    u.publisherMerkleRoot,
                    u.valueComputeAlgHash
                )
            )
        );
    }

    function updateTemporalNumericValuesV1(StorkStructs.TemporalNumericValueInput[] calldata d) external payable {
        uint256 n;
        for (uint256 i; i < d.length; ++i) {
            if (d[i].v != 27 && d[i].v != 28) revert InvalidSignature();
            (address rec, ECDSA.RecoverError err,) = ECDSA.tryRecover(messageHash(d[i]), d[i].v, d[i].r, d[i].s);
            if (err != ECDSA.RecoverError.NoError || rec != storkPublicKey) revert InvalidSignature();
            if (d[i].temporalNumericValue.timestampNs > _latest[d[i].id].timestampNs) {
                _latest[d[i].id] = d[i].temporalNumericValue;
                ++n;
            }
        }
        if (n == 0) revert NoFreshUpdate();
        if (msg.value < n * singleUpdateFeeInWei) revert InsufficientFee();
    }

    function getTemporalNumericValueUnsafeV1(bytes32 id) external view returns (StorkStructs.TemporalNumericValue memory v) {
        v = _latest[id];
        if (v.timestampNs == 0) revert NotFound();
    }

    function getUpdateFeeV1(StorkStructs.TemporalNumericValueInput[] calldata d) external pure returns (uint256) {
        return d.length * singleUpdateFeeInWei;
    }
}
