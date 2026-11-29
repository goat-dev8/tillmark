// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title TillmarkCheckout — pay only the signed invoice.
/// @notice A merchant with a PoP-proven ML-DSA-87 key signs every invoice.
///  pay() verifies the signature on chain (pqcKeyStatus + pqcVerify) before
///  moving any funds. A swapped payee, amount, order id, or an expired or
///  replayed invoice reverts.
/// @dev Testnet only: qorechain-diana, EVM chain id 9800. Testnet QOR is
///  not money.
///
///  Invoice body: canonical JSON, fixed key order (see the shared invoice
///  library):
///    {"version":"tillmark-invoice-v1","chainId":9800,
///     "contract":"0x...","merchant":"0x...","payee":"0x...",
///     "amount":"<decimal wei>","denom":"uqor","orderId":"...",
///     "orderIdHash":"0x<64 hex>","expiryBlock":<number>,"nonce":"<decimal>"}
///  The signed message is rebuilt byte-exactly as:
///    tillmark-invoice-v1|qorechain-diana|<chainId>|<contract>|<merchant>|
///    <payee>|<amount>|<denom>|<orderIdHash>|<expiryBlock>|<nonce>
///  (all addresses lowercase hex, amount/nonce/expiryBlock decimal).
///  invoiceHash = keccak256(message bytes).
contract TillmarkCheckout {
    // Precompile addresses MUST be lowercase literals (mixed case breaks
    // the byte match / is rejected).
    address internal constant PQC_VERIFY =
        0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS =
        0x0000000000000000000000000000000000000a02;

    uint8 internal constant ALGORITHM_ML_DSA_87 = 1;
    uint256 internal constant ML_DSA_87_PUBLIC_KEY_LENGTH = 2592;
    uint256 internal constant ML_DSA_87_SIGNATURE_LENGTH = 4627;

    /// @notice True once an invoiceHash has been paid (single use).
    mapping(bytes32 => bool) public paid;

    /// @notice Emitted on every successful payment.
    /// @param invoiceHash keccak256 of the canonical invoice message.
    event Paid(
        bytes32 indexed invoiceHash,
        address indexed merchant,
        address indexed payer,
        uint256 amount
    );

    // Minimal reentrancy guard (no external dependency).
    uint256 private _locked = 1;
    modifier nonReentrant() {
        require(_locked == 1, "reentrancy");
        _locked = 2;
        _;
        _locked = 1;
    }

    struct Invoice {
        uint256 chainId;
        address checkout;
        address merchant;
        address payee;
        uint256 amount;
        uint256 expiryBlock;
        uint256 nonce;
        bytes32 orderIdHash;
        bytes message;
        bytes32 invoiceHash;
    }

    /// @notice Pay a merchant-signed invoice.
    /// @param invoice Canonical JSON invoice body (see contract docs).
    /// @param signature The merchant's 4627-byte ML-DSA-87 signature over
    ///  the rebuilt canonical message.
    function pay(
        bytes calldata invoice,
        bytes calldata signature
    ) external payable nonReentrant {
        require(
            signature.length == ML_DSA_87_SIGNATURE_LENGTH,
            "bad signature length"
        );

        Invoice memory inv = _parseInvoice(invoice);
        require(inv.chainId == block.chainid, "wrong chain");
        require(inv.checkout == address(this), "wrong contract");
        require(block.number < inv.expiryBlock, "invoice expired");
        require(!paid[inv.invoiceHash], "invoice already paid");
        require(msg.value == inv.amount, "value must equal invoice amount");

        // --- merchant key: registered, ML-DSA-87, 2592 bytes, PoP proven ---
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(
            abi.encodeWithSignature("pqcKeyStatus(address)", inv.merchant)
        );
        // An inactive precompile returns success with empty data; never
        // decode without a length check. Minimum valid 4-tuple encoding is
        // 160 bytes (4 head words + 1 length word for an empty pubkey); a
        // shorter return cannot be a 4-tuple and must revert here, not in
        // abi.decode.
        require(ok && ret.length >= 160, "pqcKeyStatus precompile not active");
        (
            bool registered,
            uint8 algorithmId,
            bytes memory pubkey,
            bool possessionProven
        ) = abi.decode(ret, (bool, uint8, bytes, bool));
        require(registered, "merchant has no registered PQ key");
        require(algorithmId == ALGORITHM_ML_DSA_87, "merchant key is not ML-DSA-87");
        require(
            pubkey.length == ML_DSA_87_PUBLIC_KEY_LENGTH,
            "merchant key length is not 2592"
        );
        require(
            possessionProven,
            "merchant key has no proof of possession"
        );

        // --- signature: pqcVerify(pubkey, signature, message) ---
        (ok, ret) = PQC_VERIFY.staticcall(
            abi.encodeWithSignature(
                "pqcVerify(bytes,bytes,bytes)",
                pubkey,
                signature,
                inv.message
            )
        );
        require(ok && ret.length >= 32, "pqcVerify precompile not active");
        require(abi.decode(ret, (bool)), "invoice signature does not match");

        // Checks-effects-interactions: mark paid BEFORE the transfer.
        paid[inv.invoiceHash] = true;
        (bool sent, ) = inv.payee.call{value: inv.amount}("");
        require(sent, "transfer to payee failed");

        emit Paid(inv.invoiceHash, inv.merchant, msg.sender, inv.amount);
    }

    // ------------------------------------------------------------------
    // Invoice parsing: strict sequential parse of the canonical JSON.
    // Keys must appear in the canonical fixed order; values are validated
    // (lowercase hex addresses/hashes, decimal numbers). The orderId string
    // is JSON-unescaped and BOUND to orderIdHash: the merchant signs
    // keccak256(utf8(orderId)), so an invoice whose displayed orderId does
    // not hash to the signed orderIdHash reverts. Without this check a
    // tampered link could show the payer one order while paying for
    // another (the payee/amount are signed, the order label was not).
    // ------------------------------------------------------------------

    function _parseInvoice(
        bytes calldata invoice
    ) internal pure returns (Invoice memory inv) {
        uint256 pos = 0;
        pos = _expectChar(invoice, pos, 0x7b); // {
        pos = _expectKey(invoice, pos, "version");
        bytes memory version = _parseStringRaw(invoice, pos);
        pos = _afterString(invoice, pos);
        require(
            _bytesEqual(version, bytes("tillmark-invoice-v1")),
            "bad invoice version"
        );
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "chainId");
        inv.chainId = _parseNumber(invoice, pos);
        pos = _afterNumber(invoice, pos);
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "contract");
        inv.checkout = _parseAddress(invoice, pos);
        pos = _afterString(invoice, pos);
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "merchant");
        inv.merchant = _parseAddress(invoice, pos);
        pos = _afterString(invoice, pos);
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "payee");
        inv.payee = _parseAddress(invoice, pos);
        pos = _afterString(invoice, pos);
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "amount");
        inv.amount = _parseDecimalString(invoice, pos);
        pos = _afterString(invoice, pos);
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "denom");
        bytes memory denom = _parseStringRaw(invoice, pos);
        pos = _afterString(invoice, pos);
        require(_bytesEqual(denom, bytes("uqor")), "bad denom");
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "orderId");
        bytes memory orderId;
        (orderId, pos) = _parseStringUnescaped(invoice, pos);
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "orderIdHash");
        inv.orderIdHash = _parseHash(invoice, pos);
        pos = _afterString(invoice, pos);
        // Bind the human-readable order id to the signed hash. The
        // merchant's signature covers orderIdHash = keccak256(utf8(orderId)).
        require(
            keccak256(orderId) == inv.orderIdHash,
            "orderId hash does not match orderId"
        );
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "expiryBlock");
        inv.expiryBlock = _parseNumber(invoice, pos);
        pos = _afterNumber(invoice, pos);
        pos = _expectComma(invoice, pos);
        pos = _expectKey(invoice, pos, "nonce");
        inv.nonce = _parseDecimalString(invoice, pos);
        pos = _afterString(invoice, pos);
        pos = _skipWs(invoice, pos);
        pos = _expectChar(invoice, pos, 0x7d); // }
        pos = _skipWs(invoice, pos);
        require(pos == invoice.length, "trailing invoice data");

        inv.message = abi.encodePacked(
            "tillmark-invoice-v1|qorechain-diana|",
            _toString(inv.chainId),
            "|",
            _addressToHex(inv.checkout),
            "|",
            _addressToHex(inv.merchant),
            "|",
            _addressToHex(inv.payee),
            "|",
            _toString(inv.amount),
            "|uqor|",
            _bytes32ToHex(inv.orderIdHash),
            "|",
            _toString(inv.expiryBlock),
            "|",
            _toString(inv.nonce)
        );
        inv.invoiceHash = keccak256(inv.message);
    }

    function _skipWs(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (uint256) {
        while (pos < b.length) {
            bytes1 c = b[pos];
            if (c != 0x20 && c != 0x09 && c != 0x0a && c != 0x0d) break;
            pos++;
        }
        return pos;
    }

    function _expectChar(
        bytes calldata b,
        uint256 pos,
        bytes1 c
    ) internal pure returns (uint256) {
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == c, "malformed invoice");
        return pos + 1;
    }

    function _expectComma(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (uint256) {
        return _expectChar(b, pos, 0x2c); // ,
    }

    function _expectKey(
        bytes calldata b,
        uint256 pos,
        string memory key
    ) internal pure returns (uint256) {
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == 0x22, "malformed invoice"); // "
        pos++;
        bytes memory kb = bytes(key);
        require(pos + kb.length <= b.length, "malformed invoice");
        for (uint256 i = 0; i < kb.length; i++) {
            require(b[pos + i] == kb[i], "malformed invoice");
        }
        pos += kb.length;
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        pos++;
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == 0x3a, "malformed invoice"); // :
        return pos + 1;
    }

    /// @dev Returns the raw (still escaped) content of the string at pos.
    ///  Only used for values whose canonical form has no escapes
    ///  (version, denom); any escape there fails the equality check.
    function _parseStringRaw(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (bytes memory) {
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        uint256 start = pos + 1;
        uint256 end = _stringEnd(b, start);
        bytes memory out = new bytes(end - start);
        for (uint256 i = 0; i < out.length; i++) {
            out[i] = b[start + i];
        }
        return out;
    }

    /// @dev Index just past the closing quote of the string starting at pos.
    function _afterString(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (uint256) {
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        return _stringEnd(b, pos + 1) + 1;
    }

    /// @dev Index of the closing quote, honouring backslash escapes.
    function _stringEnd(
        bytes calldata b,
        uint256 start
    ) internal pure returns (uint256) {
        uint256 i = start;
        while (i < b.length) {
            bytes1 c = b[i];
            if (c == 0x5c) {
                // backslash: skip the escaped character too
                require(i + 1 < b.length, "malformed invoice");
                i += 2;
            } else if (c == 0x22) {
                return i;
            } else {
                i++;
            }
        }
        revert("malformed invoice");
    }

    /// @dev Parse a JSON string and return its UNESCAPED UTF-8 bytes plus
    ///  the position just past the closing quote. Handles \" \\ \/ \b \f
    ///  \n \r \t and \uXXXX (including surrogate pairs, re-encoded as
    ///  UTF-8). Raw bytes (including multi-byte UTF-8) pass through
    ///  unchanged, so keccak256 of the result equals keccak256 of the
    ///  plain orderId string the merchant hashed off chain.
    function _parseStringUnescaped(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (bytes memory value, uint256 next) {
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        uint256 start = pos + 1;
        uint256 end = _stringEnd(b, start);
        bool escaped = false;
        for (uint256 i = start; i < end; i++) {
            if (b[i] == 0x5c) {
                escaped = true;
                break;
            }
        }
        if (!escaped) {
            value = new bytes(end - start);
            for (uint256 i = 0; i < value.length; i++) {
                value[i] = b[start + i];
            }
            return (value, end + 1);
        }
        bytes memory tmp = new bytes(end - start); // upper bound on length
        uint256 len = 0;
        uint256 i = start;
        while (i < end) {
            bytes1 c = b[i];
            if (c != 0x5c) {
                tmp[len++] = c;
                i++;
                continue;
            }
            require(i + 1 < end, "malformed invoice");
            bytes1 e = b[i + 1];
            if (e == 0x22) {
                tmp[len++] = 0x22;
                i += 2;
            } else if (e == 0x5c) {
                tmp[len++] = 0x5c;
                i += 2;
            } else if (e == 0x2f) {
                tmp[len++] = 0x2f;
                i += 2;
            } else if (e == 0x62) {
                tmp[len++] = 0x08; // \b
                i += 2;
            } else if (e == 0x66) {
                tmp[len++] = 0x0c; // \f
                i += 2;
            } else if (e == 0x6e) {
                tmp[len++] = 0x0a; // \n
                i += 2;
            } else if (e == 0x72) {
                tmp[len++] = 0x0d; // \r
                i += 2;
            } else if (e == 0x74) {
                tmp[len++] = 0x09; // \t
                i += 2;
            } else if (e == 0x75) {
                // \uXXXX
                require(i + 5 < end, "malformed invoice");
                uint256 cp = (uint256(_hexDigit(b[i + 2])) << 12) |
                    (uint256(_hexDigit(b[i + 3])) << 8) |
                    (uint256(_hexDigit(b[i + 4])) << 4) |
                    uint256(_hexDigit(b[i + 5]));
                i += 6;
                if (cp >= 0xd800 && cp <= 0xdbff) {
                    // High surrogate: must be followed by \uDC00-\uDFFF.
                    require(
                        i + 5 < end && b[i] == 0x5c && b[i + 1] == 0x75,
                        "malformed invoice"
                    );
                    uint256 lo = (uint256(_hexDigit(b[i + 2])) << 12) |
                        (uint256(_hexDigit(b[i + 3])) << 8) |
                        (uint256(_hexDigit(b[i + 4])) << 4) |
                        uint256(_hexDigit(b[i + 5]));
                    require(
                        lo >= 0xdc00 && lo <= 0xdfff,
                        "malformed invoice"
                    );
                    cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
                    i += 6;
                } else {
                    // A lone low surrogate is malformed.
                    require(
                        cp < 0xd800 || cp > 0xdfff,
                        "malformed invoice"
                    );
                }
                len = _utf8Encode(tmp, len, cp);
            } else {
                revert("malformed invoice");
            }
        }
        value = new bytes(len);
        for (uint256 j = 0; j < len; j++) {
            value[j] = tmp[j];
        }
        return (value, end + 1);
    }

    /// @dev One hex digit (either case) to its value. JSON \u escapes may
    ///  use uppercase hex; _hexNibble (lowercase only) is not enough here.
    function _hexDigit(bytes1 c) internal pure returns (uint8) {
        uint8 v = uint8(c);
        if (v >= 48 && v <= 57) return v - 48; // 0-9
        if (v >= 97 && v <= 102) return v - 87; // a-f
        if (v >= 65 && v <= 70) return v - 55; // A-F
        revert("malformed invoice");
    }

    /// @dev Append one Unicode code point as UTF-8; returns the new length.
    function _utf8Encode(
        bytes memory out,
        uint256 len,
        uint256 cp
    ) internal pure returns (uint256) {
        if (cp < 0x80) {
            out[len++] = bytes1(uint8(cp));
        } else if (cp < 0x800) {
            out[len++] = bytes1(uint8(0xc0 | (cp >> 6)));
            out[len++] = bytes1(uint8(0x80 | (cp & 0x3f)));
        } else if (cp < 0x10000) {
            out[len++] = bytes1(uint8(0xe0 | (cp >> 12)));
            out[len++] = bytes1(uint8(0x80 | ((cp >> 6) & 0x3f)));
            out[len++] = bytes1(uint8(0x80 | (cp & 0x3f)));
        } else {
            out[len++] = bytes1(uint8(0xf0 | (cp >> 18)));
            out[len++] = bytes1(uint8(0x80 | ((cp >> 12) & 0x3f)));
            out[len++] = bytes1(uint8(0x80 | ((cp >> 6) & 0x3f)));
            out[len++] = bytes1(uint8(0x80 | (cp & 0x3f)));
        }
        return len;
    }

    function _parseNumber(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (uint256 value) {
        pos = _skipWs(b, pos);
        uint256 start = pos;
        while (pos < b.length && b[pos] >= 0x30 && b[pos] <= 0x39) {
            pos++;
        }
        require(pos > start, "malformed invoice");
        for (uint256 i = start; i < pos; i++) {
            value = value * 10 + (uint8(b[i]) - 48);
        }
    }

    function _afterNumber(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (uint256) {
        pos = _skipWs(b, pos);
        while (pos < b.length && b[pos] >= 0x30 && b[pos] <= 0x39) {
            pos++;
        }
        return pos;
    }

    function _parseDecimalString(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (uint256 value) {
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        pos++;
        uint256 start = pos;
        while (pos < b.length && b[pos] >= 0x30 && b[pos] <= 0x39) {
            pos++;
        }
        require(pos > start, "malformed invoice");
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        for (uint256 i = start; i < pos; i++) {
            value = value * 10 + (uint8(b[i]) - 48);
        }
    }

    function _hexNibble(bytes1 c) internal pure returns (uint256) {
        uint8 v = uint8(c);
        if (v >= 48 && v <= 57) return v - 48; // 0-9
        if (v >= 97 && v <= 102) return v - 87; // a-f (lowercase ONLY)
        revert("malformed invoice");
    }

    function _parseAddress(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (address addr) {
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        pos++;
        require(
            pos + 42 <= b.length && b[pos] == 0x30 && b[pos + 1] == 0x78,
            "malformed invoice"
        ); // 0x
        pos += 2;
        uint256 value;
        for (uint256 i = 0; i < 40; i++) {
            value = (value << 4) | _hexNibble(b[pos + i]);
        }
        pos += 40;
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        addr = address(uint160(value));
    }

    function _parseHash(
        bytes calldata b,
        uint256 pos
    ) internal pure returns (bytes32 h) {
        pos = _skipWs(b, pos);
        require(pos < b.length && b[pos] == 0x22, "malformed invoice");
        pos++;
        require(
            pos + 66 <= b.length && b[pos] == 0x30 && b[pos + 1] == 0x78,
            "malformed invoice"
        ); // 0x
        pos += 2;
        uint256 hi;
        uint256 lo;
        for (uint256 i = 0; i < 32; i++) {
            hi = (hi << 4) | _hexNibble(b[pos + i]);
        }
        for (uint256 i = 0; i < 32; i++) {
            lo = (lo << 4) | _hexNibble(b[pos + 32 + i]);
        }
        h = bytes32((hi << 128) | lo);
    }

    function _bytesEqual(
        bytes memory a,
        bytes memory b
    ) internal pure returns (bool) {
        if (a.length != b.length) return false;
        for (uint256 i = 0; i < a.length; i++) {
            if (a[i] != b[i]) return false;
        }
        return true;
    }

    function _toString(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 digits;
        uint256 v = value;
        while (v != 0) {
            digits++;
            v /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + (value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

    function _hexChar(uint256 nibble) internal pure returns (bytes1) {
        return bytes1(uint8(nibble < 10 ? nibble + 48 : nibble + 87));
    }

    function _addressToHex(
        address a
    ) internal pure returns (string memory) {
        bytes memory buffer = new bytes(42);
        buffer[0] = 0x30; // 0
        buffer[1] = 0x78; // x
        uint256 value = uint160(a);
        for (uint256 i = 0; i < 40; i++) {
            buffer[41 - i] = _hexChar(value & 0xf);
            value >>= 4;
        }
        return string(buffer);
    }

    function _bytes32ToHex(
        bytes32 h
    ) internal pure returns (string memory) {
        bytes memory buffer = new bytes(66);
        buffer[0] = 0x30;
        buffer[1] = 0x78;
        uint256 hi = uint128(bytes16(h));
        uint256 lo = uint128(bytes16(h << 128));
        for (uint256 i = 0; i < 32; i++) {
            buffer[33 - i] = _hexChar(hi & 0xf);
            hi >>= 4;
        }
        for (uint256 i = 0; i < 32; i++) {
            buffer[65 - i] = _hexChar(lo & 0xf);
            lo >>= 4;
        }
        return string(buffer);
    }
}
