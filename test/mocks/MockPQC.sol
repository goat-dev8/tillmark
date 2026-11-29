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
        KeyStatus memory k = keyStatus[account];
        return (k.registered, k.algorithmId, k.pubkey, k.possessionProven);
    }

    function pqcVerify(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external view returns (bool) {
        return
            validSigs[
                keccak256(abi.encodePacked(pubkey, signature, message))
            ];
    }
}
