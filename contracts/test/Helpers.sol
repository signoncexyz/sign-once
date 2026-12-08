// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {OnceAccount} from "../src/OnceAccount.sol";
import {OnceFactory} from "../src/OnceFactory.sol";

/// Reference WOTS+ signer and key tree written plainly in Solidity (tests only). Mirrors docs/SPEC.md and sdk/src/*.ts.
/// Trees built here hold REAL one-time keys only for the leaves a test asks for; every other leaf is a filler hash.
/// The contract cannot tell the difference (it only checks leaf -> root), so tests stay fast. CrossSdk.t.sol uses the
/// SDK's full 1,024-key trees.
library OnceKeys {
    struct Tree {
        bytes32 seed;
        bytes32 pubSeed;
        bytes32 root;
        bytes32[] nodes; // 2047 nodes, level 0 first (1024 leaves), root last
    }

    function pubSeedOf(bytes32 seed, uint32 account, uint32 generation) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("ONCE-PUB", seed, uint64(4663), account, generation));
    }

    function sk(bytes32 seed, uint32 account, uint32 generation, uint32 leaf, uint256 i) internal pure returns (bytes32) {
        bytes32 keySeed = keccak256(abi.encodePacked("ONCE-KEY", seed, uint64(4663), account, generation, leaf));
        return keccak256(abi.encodePacked(keySeed, uint8(i)));
    }

    function chain(bytes32 x, uint256 leaf, uint256 i, uint256 from, uint256 to, bytes32 pubSeed) internal pure returns (bytes32) {
        for (uint256 j = from; j < to; ++j) {
            bytes32 m = keccak256(abi.encode(pubSeed, (leaf << 16) | (i << 8) | j));
            x = keccak256(abi.encode(pubSeed, x ^ m));
        }
        return x;
    }

    function digits(bytes32 h) internal pure returns (uint8[67] memory d) {
        uint256 csum;
        for (uint256 i; i < 64; ++i) {
            d[i] = uint8((uint256(h) >> (252 - 4 * i)) & 0xf);
            csum += 15 - d[i];
        }
        d[64] = uint8((csum >> 8) & 0xf);
        d[65] = uint8((csum >> 4) & 0xf);
        d[66] = uint8(csum & 0xf);
    }

    function leafHash(bytes32 seed, uint32 generation, uint256 leaf) internal pure returns (bytes32) {
        bytes32 ps = pubSeedOf(seed, 0, generation);
        bytes32[67] memory pk;
        for (uint256 i; i < 67; ++i) pk[i] = chain(sk(seed, 0, generation, uint32(leaf), i), leaf, i, 0, 15, ps);
        return keccak256(abi.encodePacked(ps, pk));
    }

    function sign(bytes32 seed, uint32 generation, uint256 leaf, bytes32 msgHash) internal pure returns (bytes32[67] memory sig) {
        bytes32 ps = pubSeedOf(seed, 0, generation);
        uint8[67] memory d = digits(msgHash);
        for (uint256 i; i < 67; ++i) sig[i] = chain(sk(seed, 0, generation, uint32(leaf), i), leaf, i, 0, d[i], ps);
    }

    function levelStart(uint256 h) internal pure returns (uint256) {
        return 2048 - (2048 >> h);
    }

    /// Tree with real keys at `real` and filler leaves elsewhere.
    function build(bytes32 seed, uint32 generation, uint256[] memory real) internal pure returns (Tree memory t) {
        t.seed = seed;
        t.pubSeed = pubSeedOf(seed, 0, generation);
        t.nodes = new bytes32[](2047);
        for (uint256 l; l < 1024; ++l) t.nodes[l] = keccak256(abi.encode("filler", seed, generation, l));
        for (uint256 r; r < real.length; ++r) t.nodes[real[r]] = leafHash(seed, generation, real[r]);
        for (uint256 h; h < 10; ++h) {
            uint256 s = levelStart(h);
            uint256 n = 1024 >> h;
            uint256 up = levelStart(h + 1);
            for (uint256 i; i < n; i += 2) t.nodes[up + i / 2] = keccak256(abi.encodePacked(t.nodes[s + i], t.nodes[s + i + 1]));
        }
        t.root = t.nodes[2046];
    }

    function path(Tree memory t, uint256 leaf) internal pure returns (bytes32[10] memory p) {
        uint256 i = leaf;
        for (uint256 h; h < 10; ++h) {
            p[h] = t.nodes[levelStart(h) + (i ^ 1)];
            i >>= 1;
        }
    }

    function range(uint256 n) internal pure returns (uint256[] memory r) {
        r = new uint256[](n);
        for (uint256 i; i < n; ++i) r[i] = i;
    }
}

contract MockERC20 {
    string public symbol;
    uint8 public decimals = 18;
    mapping(address => uint256) public balanceOf;

    constructor(string memory s) {
        symbol = s;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }
}

/// USDT-style token: transfer returns nothing.
contract NoReturnToken {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function transfer(address to, uint256 a) external {
        require(balanceOf[msg.sender] >= a, "bal");
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
    }
}

/// A token whose transfer calls back into the account (hook style) to try to reenter agentPay.
contract HookToken {
    mapping(address => uint256) public balanceOf;
    OnceAccount public target;
    bool public reentryBlocked;
    bool public armed;

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function arm(OnceAccount a) external {
        target = a;
        armed = true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        if (armed) {
            armed = false;
            try target.agentPay(address(this), to, 1) {
                reentryBlocked = false;
            } catch (bytes memory err) {
                reentryBlocked = err.length >= 4 && bytes4(err) == OnceAccount.Reentrancy.selector;
            }
        }
        return true;
    }
}

/// Target that tries to call back into the account with a replayed or fresh bundle while execute runs.
contract Reenterer {
    receive() external payable {}

    bytes public callback;
    bool public tried;
    bool public blocked;

    function set(bytes calldata cb) external {
        callback = cb;
    }

    fallback() external payable {
        tried = true;
        (bool ok, bytes memory ret) = msg.sender.call(callback);
        blocked = !ok && ret.length >= 4 && bytes4(ret) == OnceAccount.Reentrancy.selector;
    }
}

contract Reverter {
    error Nope();

    function boom() external pure {
        revert Nope();
    }

    function burn() external pure returns (uint256 x) {
        for (uint256 i; i < 1e6; ++i) x += i;
    }
}

contract ETHRefuser {
    receive() external payable {
        revert("no");
    }
}

/// Shared fixtures: factory, one account, a Solidity key tree, signing helpers for every action.
abstract contract OnceBase is Test {
    using OnceKeys for OnceKeys.Tree;

    bytes32 internal constant SEED = keccak256("sign once test seed");
    uint256 internal constant DEADLINE = 1_900_000_000;
    uint256 internal constant GAS = 200_000;

    bytes32 internal constant T_DOMAIN = keccak256("Once.Account(uint256 chainId,address account,bytes32 root)");
    bytes32 internal constant T_ACTION =
        keccak256("Once.Action(bytes32 typehash,bytes32 domain,uint256 nonce,uint256 deadline,uint256 leaf,bytes32 payload)");
    bytes32 internal constant T_EXECUTE = keccak256("Once.Execute(address target,uint256 value,bytes32 dataHash,uint256 gasLimit)");
    bytes32 internal constant T_BATCH = keccak256("Once.Batch(bytes32 callsHash,uint256 gasLimit)");
    bytes32 internal constant T_ROTATE = keccak256("Once.RotateRoot(bytes32 newRoot,bytes32 newPubSeed)");
    bytes32 internal constant T_GUARDIANS = keccak256("Once.SetGuardians(address g0,address g1,address g2)");
    bytes32 internal constant T_GRANT =
        keccak256("Once.GrantAllowance(address agent,address token,uint256 dailyCap,uint256 endTime,bytes32 payeesHash)");
    bytes32 internal constant T_REVOKE = keccak256("Once.RevokeAllowance(address agent,address token)");
    bytes32 internal constant T_CANCEL = keccak256("Once.CancelRecovery()");

    OnceFactory internal factory;
    OnceAccount internal acct;
    OnceKeys.Tree internal tree; // generation 0, real keys 0..REAL-1
    uint256 internal constant REAL = 12;

    address internal alice = address(0xA11CE);
    address internal agent = address(0xA6E47);
    address internal relayer = address(0xBEEF);

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        factory = new OnceFactory();
        tree = OnceKeys.build(SEED, 0, OnceKeys.range(REAL));
        acct = OnceAccount(payable(factory.createAccount(tree.root, tree.pubSeed)));
        vm.deal(address(acct), 10 ether);
    }

    // ---- digest, computed independently of the contract's own view functions
    function digestFor(OnceAccount a, bytes32 typehash, bytes32 payload, uint256 nonce_, uint256 deadline, uint256 leaf)
        internal
        view
        returns (bytes32)
    {
        bytes32 dom = keccak256(abi.encode(T_DOMAIN, block.chainid, address(a), a.root()));
        return keccak256(abi.encode(T_ACTION, typehash, dom, nonce_, deadline, leaf, payload));
    }

    /// Same digest without touching the account (so a gas test can keep it cold).
    function digestRaw(address a, bytes32 root_, bytes32 typehash, bytes32 payload, uint256 nonce_, uint256 deadline, uint256 leaf)
        internal
        view
        returns (bytes32)
    {
        bytes32 dom = keccak256(abi.encode(T_DOMAIN, block.chainid, a, root_));
        return keccak256(abi.encode(T_ACTION, typehash, dom, nonce_, deadline, leaf, payload));
    }

    function authFor(OnceKeys.Tree memory t, uint32 gen, uint256 leaf, bytes32 digest) internal pure returns (OnceAccount.Auth memory au) {
        au.leaf = leaf;
        au.sig = OnceKeys.sign(t.seed, gen, leaf, digest);
        au.path = OnceKeys.path(t, leaf);
    }

    function sigFor(bytes32 typehash, bytes32 payload, uint256 leaf, uint256 deadline) internal view returns (OnceAccount.Auth memory) {
        return authFor(tree, 0, leaf, digestFor(acct, typehash, payload, acct.nonce(), deadline, leaf));
    }

    // ---- payload hashes (same layout as the contract)
    function execPayload(address target, uint256 value, bytes memory data, uint256 gasLimit) internal pure returns (bytes32) {
        return keccak256(abi.encode(T_EXECUTE, target, value, keccak256(data), gasLimit));
    }

    function callsHash(OnceAccount.Call[] memory calls) internal pure returns (bytes32 h) {
        for (uint256 i; i < calls.length; ++i) h = keccak256(abi.encode(h, calls[i].target, calls[i].value, keccak256(calls[i].data)));
    }

    function batchPayload(OnceAccount.Call[] memory calls, uint256 gasLimit) internal pure returns (bytes32) {
        return keccak256(abi.encode(T_BATCH, callsHash(calls), gasLimit));
    }

    function grantPayload(address ag, address token, uint256 cap, uint256 end, address[] memory payees) internal pure returns (bytes32) {
        return keccak256(abi.encode(T_GRANT, ag, token, cap, end, keccak256(abi.encodePacked(payees))));
    }

    // ---- one-call helpers that sign with the current nonce and the given leaf, then relay from `relayer`
    function doExecute(uint256 leaf, address target, uint256 value, bytes memory data) internal returns (bytes memory) {
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(target, value, data, GAS), leaf, DEADLINE);
        vm.prank(relayer);
        return acct.execute(target, value, data, GAS, DEADLINE, au);
    }

    function doGrant(uint256 leaf, address ag, address token, uint256 cap, uint256 end, address[] memory payees) internal {
        OnceAccount.Auth memory au = sigFor(T_GRANT, grantPayload(ag, token, cap, end, payees), leaf, DEADLINE);
        vm.prank(relayer);
        acct.grantAllowance(ag, token, cap, end, payees, DEADLINE, au);
    }

    function doRevoke(uint256 leaf, address ag, address token) internal {
        OnceAccount.Auth memory au = sigFor(T_REVOKE, keccak256(abi.encode(T_REVOKE, ag, token)), leaf, DEADLINE);
        vm.prank(relayer);
        acct.revokeAllowance(ag, token, DEADLINE, au);
    }

    function doCancel(uint256 leaf) internal {
        OnceAccount.Auth memory au = sigFor(T_CANCEL, keccak256(abi.encode(T_CANCEL)), leaf, DEADLINE);
        vm.prank(relayer);
        acct.cancelRecovery(DEADLINE, au);
    }

    function doGuardians(uint256 leaf, address[3] memory g) internal {
        OnceAccount.Auth memory au = sigFor(T_GUARDIANS, keccak256(abi.encode(T_GUARDIANS, g[0], g[1], g[2])), leaf, DEADLINE);
        vm.prank(relayer);
        acct.setGuardians(g, DEADLINE, au);
    }

    function one(address a) internal pure returns (address[] memory r) {
        r = new address[](1);
        r[0] = a;
    }

    function two(address a, address b) internal pure returns (address[] memory r) {
        r = new address[](2);
        r[0] = a;
        r[1] = b;
    }

    function flipBit(bytes32 x, uint256 bit) internal pure returns (bytes32) {
        return x ^ bytes32(uint256(1) << (bit % 256));
    }
}
