// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Test-only mock of the QoreChain PQC precompiles.
///  Foundry cannot run the native precompiles, so tests etch this contract
///  at 0x...0a01 (pqcVerify) and 0x...0a02 (pqcKeyStatus).
///  SECURITY PROPERTY: pqcVerify returns true ONLY for exact
///  (pubkey, signature, message) triples registered via allow() — triples
///  that come from real ML-DSA-87 fixtures generated with the
///  qorechain pqc package.
///  This mock NEVER accepts an arbitrary signature.
contract MockPQC {
    struct KeyStatus {
        bool registered;
        uint8 algorithmId;
        bytes pubkey;
        bool possessionProven;
    }

    mapping(address => KeyStatus) public keyStatus;
    mapping(bytes32 => bool) public validSigs;

    // Raw-return overrides (attack tests): when set, the mock answers the
    // precompile call with these exact bytes instead of an ABI tuple —
    // e.g. empty (inactive precompile) or 128 bytes (too short for the
    // 4-tuple, whose minimum valid encoding is 160 bytes).
    bytes public rawKeyStatusReturn;
    bool public useRawKeyStatusReturn;
    bytes public rawVerifyReturn;
    bool public useRawVerifyReturn;

    function setRawKeyStatusReturn(bytes calldata raw) external {
        rawKeyStatusReturn = raw;
        useRawKeyStatusReturn = true;
    }

    function clearRawKeyStatusReturn() external {
        useRawKeyStatusReturn = false;
    }

    function setRawVerifyReturn(bytes calldata raw) external {
        rawVerifyReturn = raw;
        useRawVerifyReturn = true;
    }

    function clearRawVerifyReturn() external {
        useRawVerifyReturn = false;
    }

    function setKeyStatus(
        address account,
        bool registered,
        uint8 algorithmId,
        bytes calldata pubkey,
        bool possessionProven
    ) external {
        keyStatus[account] = KeyStatus(
            registered,
            algorithmId,
            pubkey,
            possessionProven
        );
    }

    /// @notice Register ONE exact (pk, sig, msg) triple as valid.
    function allow(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external {
        validSigs[
            keccak256(abi.encodePacked(pubkey, signature, message))
        ] = true;
    }

    function pqcKeyStatus(
        address account
    )
        external
        view
        returns (bool, uint8, bytes memory, bool)
    {
        if (useRawKeyStatusReturn) {
            bytes memory raw = rawKeyStatusReturn;
            assembly {
                return(add(raw, 32), mload(raw))
            }
        }
        KeyStatus memory k = keyStatus[account];
        return (k.registered, k.algorithmId, k.pubkey, k.possessionProven);
    }

    function pqcVerify(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external view returns (bool) {
        if (useRawVerifyReturn) {
            bytes memory raw = rawVerifyReturn;
            assembly {
                return(add(raw, 32), mload(raw))
            }
        }
        return
            validSigs[
                keccak256(abi.encodePacked(pubkey, signature, message))
            ];
    }
}
