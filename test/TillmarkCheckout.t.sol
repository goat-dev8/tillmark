// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../contracts/TillmarkCheckout.sol";
import "./mocks/MockPQC.sol";

/// @notice Payee that tries to re-enter pay() from its receive().
contract AttackPayee {
    TillmarkCheckout public checkout;
    bytes public invoice;
    bytes public signature;
    bool public reentrySucceeded;

    constructor(TillmarkCheckout _checkout) {
        checkout = _checkout;
    }

    function arm(bytes calldata _invoice, bytes calldata _sig) external {
        invoice = _invoice;
        signature = _sig;
    }

    receive() external payable {
        (bool ok, ) = address(checkout).call(
            abi.encodeWithSignature(
                "pay(bytes,bytes)",
                invoice,
                signature
            )
        );
        // fund the re-entry with the value just received would need
        // msg.value; the inner call has none, but the guard trips first.
        reentrySucceeded = ok;
    }
}

contract TillmarkCheckoutTest is Test {
    TillmarkCheckout public checkout;
    MockPQC public mock;

    address public constant PQC_VERIFY =
        0x0000000000000000000000000000000000000a01;
    address public constant PQC_KEY_STATUS =
        0x0000000000000000000000000000000000000a02;

    // The real PoP-proven test merchant from the Diana probes.
    // Rotated 29 Nov 2026 (previous merchant key retired, see docs/DEPLOY.md).
    address public constant MERCHANT =
        0x205efa6971F1FcB6403a65EdC1f6CAFB9BCb826f;
    address public constant PAYEE =
        0x1111111111111111111111111111111111111111;

    uint256 public constant AMOUNT = 0.01 ether;

    function setUp() public {
        mock = new MockPQC();
        // Etch the mock at both precompile addresses.
        vm.etch(PQC_VERIFY, address(mock).code);
        vm.etch(PQC_KEY_STATUS, address(mock).code);
        checkout = new TillmarkCheckout();
        vm.deal(address(this), 100 ether);
    }

    // ---------- fixture builders ----------

    function _invoiceJson(
        address contractAddr,
        address merchant,
        address payee,
        uint256 amount,
        string memory orderId,
        bytes32 orderIdHash,
        uint256 expiryBlock,
        string memory nonce
    ) internal view returns (bytes memory) {
        return
            bytes(
                string.concat(
                    '{"version":"tillmark-invoice-v1","chainId":',
                    vm.toString(block.chainid),
                    ',',
                    '"contract":"',
                    _addrHex(contractAddr),
                    '","merchant":"',
                    _addrHex(merchant),
                    '","payee":"',
                    _addrHex(payee),
                    '","amount":"',
                    vm.toString(amount),
                    '","denom":"uqor","orderId":"',
                    orderId,
                    '","orderIdHash":"',
                    _hashHex(orderIdHash),
                    '","expiryBlock":',
                    vm.toString(expiryBlock),
                    ',"nonce":"',
                    nonce,
                    '"}'
                )
            );
    }

    function _message(
        address contractAddr,
        address merchant,
        address payee,
        uint256 amount,
        bytes32 orderIdHash,
        uint256 expiryBlock,
        string memory nonce
    ) internal view returns (bytes memory) {
        return
            bytes(
                string.concat(
                    "tillmark-invoice-v1|qorechain-diana|", vm.toString(block.chainid), "|",
                    _addrHex(contractAddr),
                    "|",
                    _addrHex(merchant),
                    "|",
                    _addrHex(payee),
                    "|",
                    vm.toString(amount),
                    "|uqor|",
                    _hashHex(orderIdHash),
                    "|",
                    vm.toString(expiryBlock),
                    "|",
                    nonce
                )
            );
    }

    function _addrHex(address a) internal pure returns (string memory) {
        bytes memory buffer = new bytes(42);
        buffer[0] = 0x30;
        buffer[1] = 0x78;
        uint256 value = uint160(a);
        for (uint256 i = 0; i < 40; i++) {
            uint256 nibble = value & 0xf;
            buffer[41 - i] = bytes1(
                uint8(nibble < 10 ? nibble + 48 : nibble + 87)
            );
            value >>= 4;
        }
        return string(buffer);
    }

    function _hashHex(bytes32 h) internal pure returns (string memory) {
        bytes memory buffer = new bytes(66);
        buffer[0] = 0x30;
        buffer[1] = 0x78;
        uint256 hi = uint128(bytes16(h));
        uint256 lo = uint128(bytes16(h << 128));
        for (uint256 i = 0; i < 32; i++) {
            uint256 nibble = hi & 0xf;
            buffer[33 - i] = bytes1(
                uint8(nibble < 10 ? nibble + 48 : nibble + 87)
            );
            hi >>= 4;
        }
        for (uint256 i = 0; i < 32; i++) {
            uint256 nibble = lo & 0xf;
            buffer[65 - i] = bytes1(
                uint8(nibble < 10 ? nibble + 48 : nibble + 87)
            );
            lo >>= 4;
        }
        return string(buffer);
    }

    /// @dev Real ML-DSA-87 signature over `message` via node + @qorechain/pqc.
    function _sign(
        bytes memory message
    ) internal returns (bytes memory pk, bytes memory sig) {
        string[] memory args = new string[](3);
        args[0] = "node";
        args[1] = "test/helpers/pqc.mjs";
        args[2] = "sign";
        // ffi takes the command + args; append message hex as 4th element
        string[] memory full = new string[](4);
        full[0] = args[0];
        full[1] = args[1];
        full[2] = args[2];
        full[3] = vm.toString(message);
        bytes memory out = vm.ffi(full);
        string memory json = string(out);
        pk = vm.parseBytes(vm.parseJsonString(json, ".pk"));
        sig = vm.parseBytes(vm.parseJsonString(json, ".sig"));
    }

    function _freshPk() internal returns (bytes memory pk) {
        string[] memory full = new string[](3);
        full[0] = "node";
        full[1] = "test/helpers/pqc.mjs";
        full[2] = "keygen";
        bytes memory out = vm.ffi(full);
        pk = vm.parseBytes(vm.parseJsonString(string(out), ".pk"));
    }

    struct Genuine {
        bytes invoice;
        bytes sig;
        bytes pk;
        bytes message;
        /// @dev PREFIX + canonical message: the bytes actually signed.
        bytes signedMessage;
        bytes32 invoiceHash;
        uint256 expiryBlock;
    }

    /// @dev QoreX signArbitrary signed bytes: PREFIX + data.
    function _prefixed(bytes memory data) internal pure returns (bytes memory) {
        return abi.encodePacked("qorechain-msg-v1|qorechain-diana|", data);
    }

    /// @dev Registration data: "tillmark:merchant|<name>|<payout>".
    function _registrationData(
        string memory name,
        address payout
    ) internal pure returns (bytes memory) {
        return abi.encodePacked("tillmark:merchant|", name, "|", _addrHex(payout));
    }

    /// @dev Build a genuine signed invoice and configure the mock to accept it.
    function _genuine() internal returns (Genuine memory g) {
        bytes32 orderIdHash = keccak256(bytes("coffee-001"));
        g.expiryBlock = block.number + 1000;
        g.invoice = _invoiceJson(
            address(checkout),
            MERCHANT,
            PAYEE,
            AMOUNT,
            "coffee-001",
            orderIdHash,
            g.expiryBlock,
            "1"
        );
        g.message = _message(
            address(checkout),
            MERCHANT,
            PAYEE,
            AMOUNT,
            orderIdHash,
            g.expiryBlock,
            "1"
        );
        g.invoiceHash = keccak256(g.message);
        // The merchant signs PREFIX + canonical message (what QoreX
        // signArbitrary produces); the contract verifies those bytes.
        g.signedMessage = _prefixed(g.message);
        (g.pk, g.sig) = _sign(g.signedMessage);
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            true,
            1,
            g.pk,
            true
        );
        MockPQC(PQC_VERIFY).allow(g.pk, g.sig, g.signedMessage);
    }

    function _pay(
        bytes memory invoice,
        bytes memory sig,
        uint256 value
    ) internal {
        checkout.pay{value: value}(invoice, sig);
    }

    // ---------- happy path ----------

    function test_paySucceeds() public {
        Genuine memory g = _genuine();
        uint256 payeeBefore = PAYEE.balance;
        vm.expectEmit(true, true, true, true);
        emit TillmarkCheckout.Paid(
            g.invoiceHash,
            MERCHANT,
            address(this),
            AMOUNT
        );
        _pay(g.invoice, g.sig, AMOUNT);
        assertTrue(checkout.paid(g.invoiceHash));
        assertEq(PAYEE.balance, payeeBefore + AMOUNT);
        assertEq(MERCHANT.balance, 0);
    }

    function test_mockRejectsNonRegisteredTriple() public {
        // The mock itself never accepts anything: a triple never passed to
        // allow() verifies false, even with a real-looking signature.
        // The accepted triple is (pk, sig, PREFIX + message): the same
        // signature over the RAW message must NOT verify (v1 format).
        Genuine memory g = _genuine();
        bytes memory otherMsg = bytes("tillmark-invoice-v1|tampered");
        assertFalse(
            MockPQC(PQC_VERIFY).pqcVerify(g.pk, g.sig, otherMsg)
        );
        assertTrue(MockPQC(PQC_VERIFY).pqcVerify(g.pk, g.sig, g.signedMessage));
        assertFalse(MockPQC(PQC_VERIFY).pqcVerify(g.pk, g.sig, g.message));
    }

    function test_rawMessageSignatureReverts() public {
        // Migration guard: a signature made over the RAW canonical message
        // (the v1 deployed contract's format) must NOT pay on this
        // contract — it verifies the PREFIXED bytes. Old fixtures and the
        // old CLI/server signers must be re-issued (see
        // docs/REDEPLOY_AND_RELAYER.md).
        Genuine memory g = _genuine();
        (bytes memory pk, bytes memory sig) = _sign(g.message);
        MockPQC(PQC_KEY_STATUS).setKeyStatus(MERCHANT, true, 1, pk, true);
        MockPQC(PQC_VERIFY).allow(pk, sig, g.message);
        vm.expectRevert(TillmarkCheckout.BadMerchantSignature.selector);
        _pay(g.invoice, sig, AMOUNT);
    }

    // ---------- attacks: all must revert ----------

    function test_swappedPayeeReverts() public {
        Genuine memory g = _genuine();
        address attacker = 0x2222222222222222222222222222222222222222;
        bytes memory tampered = _invoiceJson(
            address(checkout),
            MERCHANT,
            attacker,
            AMOUNT,
            "coffee-001",
            keccak256(bytes("coffee-001")),
            g.expiryBlock,
            "1"
        );
        vm.expectRevert(TillmarkCheckout.BadMerchantSignature.selector);
        _pay(tampered, g.sig, AMOUNT);
    }

    function test_swappedAmountReverts() public {
        Genuine memory g = _genuine();
        bytes memory tampered = _invoiceJson(
            address(checkout),
            MERCHANT,
            PAYEE,
            AMOUNT + 1,
            "coffee-001",
            keccak256(bytes("coffee-001")),
            g.expiryBlock,
            "1"
        );
        vm.expectRevert(TillmarkCheckout.BadMerchantSignature.selector);
        _pay(tampered, g.sig, AMOUNT + 1);
    }

    function test_swappedOrderIdReverts() public {
        Genuine memory g = _genuine();
        bytes memory tampered = _invoiceJson(
            address(checkout),
            MERCHANT,
            PAYEE,
            AMOUNT,
            "coffee-002",
            keccak256(bytes("coffee-002")),
            g.expiryBlock,
            "1"
        );
        vm.expectRevert(TillmarkCheckout.BadMerchantSignature.selector);
        _pay(tampered, g.sig, AMOUNT);
    }

    function test_expiredInvoiceReverts() public {
        Genuine memory g = _genuine();
        vm.roll(g.expiryBlock); // block.number == expiryBlock is expired
        vm.expectRevert("invoice expired");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_replayedInvoiceReverts() public {
        Genuine memory g = _genuine();
        _pay(g.invoice, g.sig, AMOUNT);
        vm.expectRevert("invoice already paid");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_unregisteredMerchantReverts() public {
        Genuine memory g = _genuine();
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            false,
            0,
            bytes(""),
            false
        );
        vm.expectRevert("merchant has no registered PQ key");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_legacyPoplessMerchantReverts() public {
        Genuine memory g = _genuine();
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            true,
            1,
            g.pk,
            false
        );
        vm.expectRevert("merchant key has no proof of possession");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_wrongKeyReverts() public {
        Genuine memory g = _genuine();
        bytes memory otherPk = _freshPk();
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            true,
            1,
            otherPk,
            true
        );
        // The genuine sig was made by g.pk, not otherPk: verify fails.
        vm.expectRevert(TillmarkCheckout.BadMerchantSignature.selector);
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_wrongAlgorithmReverts() public {
        Genuine memory g = _genuine();
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            true,
            2,
            g.pk,
            true
        );
        vm.expectRevert("merchant key is not ML-DSA-87");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_shortPubkeyReverts() public {
        Genuine memory g = _genuine();
        bytes memory shortPk = new bytes(2591);
        for (uint256 i = 0; i < 2591; i++) shortPk[i] = g.pk[i];
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            true,
            1,
            shortPk,
            true
        );
        vm.expectRevert("merchant key length is not 2592");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_shortSignatureReverts() public {
        Genuine memory g = _genuine();
        bytes memory shortSig = new bytes(4626);
        for (uint256 i = 0; i < 4626; i++) shortSig[i] = g.sig[i];
        vm.expectRevert("bad signature length");
        _pay(g.invoice, shortSig, AMOUNT);
    }

    function test_signatureLengthOffByOneReverts() public {
        Genuine memory g = _genuine();
        bytes memory longSig = new bytes(4628);
        for (uint256 i = 0; i < 4627; i++) longSig[i] = g.sig[i];
        longSig[4627] = 0x00;
        vm.expectRevert("bad signature length");
        _pay(g.invoice, longSig, AMOUNT);
    }

    function test_wrongValueReverts() public {
        Genuine memory g = _genuine();
        vm.expectRevert("value must equal invoice amount");
        _pay(g.invoice, g.sig, AMOUNT - 1);
    }

    function test_wrongContractReverts() public {
        Genuine memory g = _genuine();
        bytes memory tampered = _invoiceJson(
            address(0x9999999999999999999999999999999999999999),
            MERCHANT,
            PAYEE,
            AMOUNT,
            "coffee-001",
            keccak256(bytes("coffee-001")),
            g.expiryBlock,
            "1"
        );
        vm.expectRevert("wrong contract");
        _pay(tampered, g.sig, AMOUNT);
    }

    function test_malformedInvoiceReverts() public {
        Genuine memory g = _genuine();
        bytes memory garbage = bytes("not json at all");
        vm.expectRevert();
        _pay(garbage, g.sig, AMOUNT);
    }

    function test_orderIdQuoteInjectionCannotRedirectPayee() public {
        // orderId containing an escaped quote + a fake payee field must not
        // confuse the parser into paying the attacker's address — and since
        // the fix, the displayed orderId must hash to the signed
        // orderIdHash. Here the hash is for "coffee-001" but the orderId
        // text is different, so the invoice must REVERT instead of paying.
        Genuine memory g = _genuine();
        // JSON text for the orderId value: x\",\"payee\":\"0x2222...\" with
        // the inner quotes backslash-escaped (as JSON.stringify emits).
        string memory evilEscaped = 'x\\",\\"payee\\":\\"0x2222222222222222222222222222222222222222';
        bytes memory tampered = bytes(
            string.concat(
                '{"version":"tillmark-invoice-v1","chainId":', vm.toString(block.chainid), ',',
                '"contract":"',
                _addrHex(address(checkout)),
                '","merchant":"',
                _addrHex(MERCHANT),
                '","payee":"',
                _addrHex(PAYEE),
                '","amount":"',
                vm.toString(AMOUNT),
                '","denom":"uqor","orderId":"',
                evilEscaped,
                '","orderIdHash":"',
                _hashHex(keccak256(bytes("coffee-001"))),
                '","expiryBlock":',
                vm.toString(g.expiryBlock),
                ',"nonce":"1"}'
            )
        );
        vm.expectRevert("orderId hash does not match orderId");
        _pay(tampered, g.sig, AMOUNT);
        assertEq(
            address(0x2222222222222222222222222222222222222222).balance,
            0
        );
        assertEq(PAYEE.balance, 0);
    }

    function test_orderIdWithQuoteAndMatchingHashPays() public {
        // The same escaped-quote orderId, but with orderIdHash computed
        // over the UNESCAPED orderId text (as the merchant signer does):
        // the contract unescapes, the hash matches, and the genuine
        // signature verifies — funds go to the real payee only.
        string memory evilEscaped = 'x\\",\\"payee\\":\\"0x2222222222222222222222222222222222222222';
        string memory evilPlain = 'x","payee":"0x2222222222222222222222222222222222222222';
        bytes32 orderIdHash = keccak256(bytes(evilPlain));
        uint256 expiryBlock = block.number + 1000;
        bytes memory invoice = _invoiceJson(
            address(checkout),
            MERCHANT,
            PAYEE,
            AMOUNT,
            evilEscaped,
            orderIdHash,
            expiryBlock,
            "1"
        );
        bytes memory message = _message(
            address(checkout),
            MERCHANT,
            PAYEE,
            AMOUNT,
            orderIdHash,
            expiryBlock,
            "1"
        );
        (bytes memory pk, bytes memory sig) = _sign(_prefixed(message));
        MockPQC(PQC_KEY_STATUS).setKeyStatus(MERCHANT, true, 1, pk, true);
        MockPQC(PQC_VERIFY).allow(pk, sig, _prefixed(message));
        uint256 payeeBefore = PAYEE.balance;
        _pay(invoice, sig, AMOUNT);
        assertEq(PAYEE.balance, payeeBefore + AMOUNT);
        assertEq(
            address(0x2222222222222222222222222222222222222222).balance,
            0
        );
    }

    function test_orderIdHashMismatchReverts() public {
        // orderId "coffee-001" but orderIdHash of "coffee-002": the label
        // does not match the signed hash, so the invoice must revert even
        // though the merchant signature over the hash itself is genuine.
        Genuine memory g = _genuine();
        bytes memory tampered = _invoiceJson(
            address(checkout),
            MERCHANT,
            PAYEE,
            AMOUNT,
            "coffee-001",
            keccak256(bytes("coffee-002")),
            g.expiryBlock,
            "1"
        );
        // The message the contract rebuilds uses the tampered hash, so the
        // genuine signature fails AND the orderId binding fails — the
        // binding check fires first.
        vm.expectRevert("orderId hash does not match orderId");
        _pay(tampered, g.sig, AMOUNT);
    }

    function test_reentrancyAttemptFails() public {
        Genuine memory g = _genuine();
        AttackPayee attacker = new AttackPayee(checkout);
        // Invoice paying the attacker contract as payee.
        bytes32 orderIdHash = keccak256(bytes("coffee-001"));
        bytes memory invoice = _invoiceJson(
            address(checkout),
            MERCHANT,
            address(attacker),
            AMOUNT,
            "coffee-001",
            orderIdHash,
            g.expiryBlock,
            "1"
        );
        bytes memory message = _message(
            address(checkout),
            MERCHANT,
            address(attacker),
            AMOUNT,
            orderIdHash,
            g.expiryBlock,
            "1"
        );
        (bytes memory pk, bytes memory sig) = _sign(_prefixed(message));
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            true,
            1,
            pk,
            true
        );
        MockPQC(PQC_VERIFY).allow(pk, sig, _prefixed(message));
        attacker.arm(invoice, sig);
        _pay(invoice, sig, AMOUNT);
        // Attacker's re-entry reverted; it was paid exactly once.
        assertFalse(attacker.reentrySucceeded());
        assertEq(address(attacker).balance, AMOUNT);
        assertTrue(checkout.paid(keccak256(message)));
    }

    // ---------- cross-chain / cross-contract replay ----------

    function test_wrongChainIdReverts() public {
        // Same invoice, same genuine signature, but the JSON claims
        // chainId 1: the contract binds every invoice to block.chainid,
        // so a replay on another chain reverts before any verification.
        Genuine memory g = _genuine();
        bytes memory tampered = bytes(
            string.concat(
                '{"version":"tillmark-invoice-v1","chainId":1,',
                '"contract":"',
                _addrHex(address(checkout)),
                '","merchant":"',
                _addrHex(MERCHANT),
                '","payee":"',
                _addrHex(PAYEE),
                '","amount":"',
                vm.toString(AMOUNT),
                '","denom":"uqor","orderId":"coffee-001","orderIdHash":"',
                _hashHex(keccak256(bytes("coffee-001"))),
                '","expiryBlock":',
                vm.toString(g.expiryBlock),
                ',"nonce":"1"}'
            )
        );
        vm.expectRevert("wrong chain");
        _pay(tampered, g.sig, AMOUNT);
    }

    // ---------- signature integrity ----------

    function test_flippedSignatureBitReverts() public {
        // One flipped bit in an otherwise genuine 4627-byte signature:
        // the exact-triple check must reject it (ML-DSA has no malleable
        // variant the contract could mistake for the genuine signature).
        Genuine memory g = _genuine();
        bytes memory badSig = new bytes(4627);
        for (uint256 i = 0; i < 4627; i++) badSig[i] = g.sig[i];
        badSig[0] = bytes1(uint8(badSig[0]) ^ 0x01);
        vm.expectRevert(TillmarkCheckout.BadMerchantSignature.selector);
        _pay(g.invoice, badSig, AMOUNT);
    }

    // ---------- precompile failure modes ----------

    function test_truncatedKeyStatusReturnReverts() public {
        // 128 bytes: long enough for the old 3-value head, too short for
        // the 4-tuple (minimum valid encoding is 160 bytes). Must revert
        // with the precompile message, not an abi.decode panic.
        Genuine memory g = _genuine();
        MockPQC(PQC_KEY_STATUS).setRawKeyStatusReturn(new bytes(128));
        vm.expectRevert("pqcKeyStatus precompile not active");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_emptyKeyStatusReturnReverts() public {
        // Inactive precompile: success with empty data.
        Genuine memory g = _genuine();
        MockPQC(PQC_KEY_STATUS).setRawKeyStatusReturn(new bytes(0));
        vm.expectRevert("pqcKeyStatus precompile not active");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    function test_emptyVerifyReturnReverts() public {
        // Inactive pqcVerify precompile: success with empty data.
        Genuine memory g = _genuine();
        MockPQC(PQC_VERIFY).setRawVerifyReturn(new bytes(0));
        vm.expectRevert("pqcVerify precompile not active");
        _pay(g.invoice, g.sig, AMOUNT);
    }

    // ---------- verify() view: live eth_call signature check ----------

    function test_verifyViewAcceptsGenuine() public {
        Genuine memory g = _genuine();
        (
            address merchant,
            bool registered,
            bool possessionProven,
            bool valid,
            bytes32 invoiceHash
        ) = checkout.verify(g.invoice, g.sig);
        assertEq(merchant, MERCHANT);
        assertTrue(registered);
        assertTrue(possessionProven);
        assertTrue(valid);
        assertEq(invoiceHash, g.invoiceHash);
        assertTrue(checkout.paid(invoiceHash) == false);
    }

    function test_verifyViewRejectsTamperedPayee() public {
        Genuine memory g = _genuine();
        address attacker = 0x2222222222222222222222222222222222222222;
        bytes memory tampered = _invoiceJson(
            address(checkout),
            MERCHANT,
            attacker,
            AMOUNT,
            "coffee-001",
            keccak256(bytes("coffee-001")),
            g.expiryBlock,
            "1"
        );
        (
            ,
            bool registered,
            bool possessionProven,
            bool valid,
            bytes32 invoiceHash
        ) = checkout.verify(tampered, g.sig);
        // The key is fine — the signature is not for this invoice.
        assertTrue(registered);
        assertTrue(possessionProven);
        assertFalse(valid);
        assertTrue(invoiceHash != g.invoiceHash);
    }

    function test_verifyViewShortSignatureReturnsInvalid() public {
        Genuine memory g = _genuine();
        bytes memory shortSig = new bytes(4626);
        for (uint256 i = 0; i < 4626; i++) shortSig[i] = g.sig[i];
        (
            ,
            bool registered,
            bool possessionProven,
            bool valid,
            bytes32 invoiceHash
        ) = checkout.verify(g.invoice, shortSig);
        assertTrue(registered);
        assertTrue(possessionProven);
        assertFalse(valid);
        assertEq(invoiceHash, g.invoiceHash);
    }

    function test_verifyViewRawSignatureIsInvalid() public {
        // A v1 (raw-message) signature does not verify on the new contract,
        // in the view exactly as in pay().
        Genuine memory g = _genuine();
        (bytes memory pk, bytes memory sig) = _sign(g.message);
        MockPQC(PQC_KEY_STATUS).setKeyStatus(MERCHANT, true, 1, pk, true);
        MockPQC(PQC_VERIFY).allow(pk, sig, g.message);
        (, , , bool valid, ) = checkout.verify(g.invoice, sig);
        assertFalse(valid);
    }

    function test_verifyViewUnregisteredMerchant() public {
        Genuine memory g = _genuine();
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            false,
            0,
            bytes(""),
            false
        );
        (, bool registered, bool possessionProven, bool valid, ) = checkout
            .verify(g.invoice, g.sig);
        assertFalse(registered);
        assertFalse(possessionProven);
        assertFalse(valid);
    }

    function test_verifyViewMalformedInvoiceReverts() public {
        Genuine memory g = _genuine();
        vm.expectRevert();
        checkout.verify(bytes("not json at all"), g.sig);
    }

    // ---------- registerMerchant: Pattern A shop registry ----------

    function _registerFixture(
        string memory name,
        address payout
    ) internal returns (bytes memory sig) {
        bytes memory data = _registrationData(name, payout);
        bytes memory signed = _prefixed(data);
        bytes memory pk;
        (pk, sig) = _sign(signed);
        MockPQC(PQC_KEY_STATUS).setKeyStatus(MERCHANT, true, 1, pk, true);
        MockPQC(PQC_VERIFY).allow(pk, sig, signed);
    }

    function test_registerMerchantSucceeds() public {
        bytes memory sig = _registerFixture("My Shop", PAYEE);
        // MerchantRegistered has one indexed field (merchant): check
        // topic1 + data only; topic2/topic3 do not exist.
        vm.expectEmit(true, false, false, true);
        emit TillmarkCheckout.MerchantRegistered(MERCHANT, "My Shop", PAYEE);
        checkout.registerMerchant(MERCHANT, "My Shop", PAYEE, sig);
        (string memory name, address payout, uint64 registeredAt) = checkout
            .merchants(MERCHANT);
        assertEq(name, "My Shop");
        assertEq(payout, PAYEE);
        assertGt(registeredAt, 0);
    }

    function test_registerMerchantBadSignatureReverts() public {
        // Signed for PAYEE, submitted for an attacker's payout: the signed
        // data differs, so pqcVerify fails.
        bytes memory sig = _registerFixture("My Shop", PAYEE);
        address attacker = 0x2222222222222222222222222222222222222222;
        vm.expectRevert(TillmarkCheckout.BadMerchantSignature.selector);
        checkout.registerMerchant(MERCHANT, "My Shop", attacker, sig);
        (string memory name, , ) = checkout.merchants(MERCHANT);
        assertEq(bytes(name).length, 0);
    }

    function test_registerMerchantRawSignatureReverts() public {
        // Signed over the raw registration data (no prefix): the contract
        // verifies the prefixed bytes, so this must fail.
        bytes memory data = _registrationData("My Shop", PAYEE);
        (bytes memory pk, bytes memory sig) = _sign(data);
        MockPQC(PQC_KEY_STATUS).setKeyStatus(MERCHANT, true, 1, pk, true);
        MockPQC(PQC_VERIFY).allow(pk, sig, data);
        vm.expectRevert(TillmarkCheckout.BadMerchantSignature.selector);
        checkout.registerMerchant(MERCHANT, "My Shop", PAYEE, sig);
    }

    function test_registerMerchantRejectsPipeInName() public {
        bytes memory sig = _registerFixture("A|B", PAYEE);
        vm.expectRevert(
            "merchant name must not contain | or control characters"
        );
        checkout.registerMerchant(MERCHANT, "A|B", PAYEE, sig);
    }

    function test_registerMerchantRejectsEmptyName() public {
        bytes memory sig = _registerFixture("", PAYEE);
        vm.expectRevert("merchant name must be 1-64 bytes");
        checkout.registerMerchant(MERCHANT, "", PAYEE, sig);
    }

    function test_registerMerchantRejectsZeroPayout() public {
        bytes memory sig = _registerFixture("My Shop", address(0));
        vm.expectRevert("payout is the zero address");
        checkout.registerMerchant(MERCHANT, "My Shop", address(0), sig);
    }

    function test_registerMerchantUnregisteredReverts() public {
        bytes memory sig = _registerFixture("My Shop", PAYEE);
        MockPQC(PQC_KEY_STATUS).setKeyStatus(
            MERCHANT,
            false,
            0,
            bytes(""),
            false
        );
        vm.expectRevert("merchant has no registered PQ key");
        checkout.registerMerchant(MERCHANT, "My Shop", PAYEE, sig);
    }

    function test_registerMerchantPoplessReverts() public {
        bytes memory data = _registrationData("My Shop", PAYEE);
        bytes memory signed = _prefixed(data);
        (bytes memory pk, bytes memory sig) = _sign(signed);
        MockPQC(PQC_KEY_STATUS).setKeyStatus(MERCHANT, true, 1, pk, false);
        MockPQC(PQC_VERIFY).allow(pk, sig, signed);
        vm.expectRevert("merchant key has no proof of possession");
        checkout.registerMerchant(MERCHANT, "My Shop", PAYEE, sig);
    }

    function test_registerMerchantReregistrationUpdates() public {
        bytes memory sig1 = _registerFixture("My Shop", PAYEE);
        checkout.registerMerchant(MERCHANT, "My Shop", PAYEE, sig1);
        address payout2 = 0x3333333333333333333333333333333333333333;
        bytes memory sig2 = _registerFixture("My New Shop", payout2);
        checkout.registerMerchant(MERCHANT, "My New Shop", payout2, sig2);
        (string memory name, address payout, ) = checkout.merchants(MERCHANT);
        assertEq(name, "My New Shop");
        assertEq(payout, payout2);
    }

    function test_verifyMerchantRegistrationView() public {
        bytes memory sig = _registerFixture("My Shop", PAYEE);
        (
            bool registered,
            bool possessionProven,
            bool valid
        ) = checkout.verifyMerchantRegistration(
                MERCHANT,
                "My Shop",
                PAYEE,
                sig
            );
        assertTrue(registered);
        assertTrue(possessionProven);
        assertTrue(valid);
        // Same signature, different payout: would not register.
        (, , bool valid2) = checkout.verifyMerchantRegistration(
            MERCHANT,
            "My Shop",
            0x2222222222222222222222222222222222222222,
            sig
        );
        assertFalse(valid2);
        // Short signature: clean false, no revert.
        bytes memory shortSig = new bytes(4626);
        (, , bool valid3) = checkout.verifyMerchantRegistration(
            MERCHANT,
            "My Shop",
            PAYEE,
            shortSig
        );
        assertFalse(valid3);
    }

    function test_minimumValidKeyStatusReturnDecodes() public {
        // Boundary: exactly 160 bytes is the minimum valid 4-tuple
        // (empty pubkey). It must decode — and then fail on the merchant
        // having no registered key, not on the length check.
        Genuine memory g = _genuine();
        bytes memory ret = abi.encode(
            false,
            uint8(0),
            bytes(""),
            false
        );
        assertEq(ret.length, 160);
        MockPQC(PQC_KEY_STATUS).setRawKeyStatusReturn(ret);
        vm.expectRevert("merchant has no registered PQ key");
        _pay(g.invoice, g.sig, AMOUNT);
    }
}
