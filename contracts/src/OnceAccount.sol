// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20, SafeTransfer} from "./Interfaces.sol";
import {WotsVerifier, MerkleTree} from "./WotsVerifier.sol";

/// @title OnceAccount
/// @notice A smart account owned by a Merkle root of 1,024 WOTS+ one-time public keys (XMSS-style). Every owner action
/// carries a leaf index, a WOTS+ signature and the Merkle path of that leaf. The contract checks the signature against
/// the leaf, the leaf against the root, marks the leaf used and never accepts it again. Anyone may relay.
/// @dev No admin, no upgrade. Clones are made by OnceFactory (EIP-1167) and initialised once.
contract OnceAccount {
    using SafeTransfer for IERC20;

    // ------------------------------------------------------------------ types
    struct Auth {
        uint256 leaf; // 0 .. 1023
        bytes32[67] sig; // WOTS+ signature
        bytes32[10] path; // Merkle path, leaf level first
    }

    struct Call {
        address target;
        uint256 value;
        bytes data;
    }

    struct Allowance {
        uint128 dailyCap;
        uint128 spentToday;
        uint64 endTime;
        uint64 day; // block.timestamp / 1 days of the last spend
        uint32 version; // bumps on every grant, so an old payee list can never apply to a new grant
        bool active;
        uint32 epoch; // allowanceEpoch at grant time: a finished guardian recovery voids every earlier allowance
    }

    // ------------------------------------------------------------------ constants
    uint256 public constant LEAVES = 1024;
    uint256 public constant GUARDIAN_THRESHOLD = 2;
    uint256 public constant RECOVERY_DELAY = 7 days;
    /// @dev Gas kept back besides the 63/64 rule when a call is made: cold account (2,600), value transfer (9,000), new
    /// account (25,000) and the bookkeeping around the call. A relayer cannot under-provision a signed call below this.
    uint256 internal constant CALL_OVERHEAD = 45_000;

    bytes32 internal constant DOMAIN_TYPEHASH = keccak256("Once.Account(uint256 chainId,address account,bytes32 root)");
    bytes32 internal constant EXECUTE_TYPEHASH = keccak256("Once.Execute(address target,uint256 value,bytes32 dataHash,uint256 gasLimit)");
    bytes32 internal constant BATCH_TYPEHASH = keccak256("Once.Batch(bytes32 callsHash,uint256 gasLimit)");
    bytes32 internal constant ROTATE_TYPEHASH = keccak256("Once.RotateRoot(bytes32 newRoot,bytes32 newPubSeed)");
    bytes32 internal constant GUARDIANS_TYPEHASH = keccak256("Once.SetGuardians(address g0,address g1,address g2)");
    bytes32 internal constant GRANT_TYPEHASH =
        keccak256("Once.GrantAllowance(address agent,address token,uint256 dailyCap,uint256 endTime,bytes32 payeesHash)");
    bytes32 internal constant REVOKE_TYPEHASH = keccak256("Once.RevokeAllowance(address agent,address token)");
    bytes32 internal constant CANCEL_TYPEHASH = keccak256("Once.CancelRecovery()");
    bytes32 internal constant ACTION_TYPEHASH =
        keccak256("Once.Action(bytes32 typehash,bytes32 domain,uint256 nonce,uint256 deadline,uint256 leaf,bytes32 payload)");

    // ------------------------------------------------------------------ state
    address public factory; // set once on initialize; address(0) = not initialised
    bytes32 public root; // Merkle root of the current key tree
    bytes32 public pubSeed; // public seed of the current key tree
    uint256 public nonce; // number of owner actions so far (all trees)
    mapping(bytes32 => mapping(uint256 => uint256)) private _used; // root => word => bitmap of used leaves
    address[3] public guardians;
    uint64 public recoveryReadyAt; // 0 = no recovery pending
    bool public recoveryCollecting; // true while guardian approvals are being collected (threshold not reached yet)
    bytes32 public recoveryProposal; // keccak256(newRoot, newPubSeed) of the pending recovery
    uint256 public recoveryEpoch; // bumps whenever a pending or collecting recovery is cancelled or finished
    uint32 public allowanceEpoch; // bumps when a recovery finishes: agent allowances granted before it stop working
    mapping(bytes32 => bool) private _approved; // keccak256(epoch, proposal, guardian) => approved
    mapping(bytes32 => uint256) private _approvals; // keccak256(epoch, proposal) => number of approvals
    mapping(address => mapping(address => Allowance)) public allowanceOf; // agent => token (0 = ETH) => allowance
    mapping(bytes32 => bool) private _payee; // keccak256(agent, token, version, payee)
    uint256 private _lock = 1;

    // ------------------------------------------------------------------ events and errors
    event Initialized(bytes32 root, bytes32 pubSeed);
    event Executed(uint256 indexed nonce, uint256 indexed leaf, address target, uint256 value, bytes4 selector);
    event BatchExecuted(uint256 indexed nonce, uint256 indexed leaf, uint256 calls);
    event RootRotated(uint256 indexed nonce, uint256 indexed leaf, bytes32 newRoot, bytes32 newPubSeed);
    event GuardiansSet(uint256 indexed nonce, address g0, address g1, address g2);
    event RecoveryApproved(address indexed guardian, bytes32 indexed proposal, uint256 approvals);
    event RecoveryStarted(bytes32 indexed proposal, uint256 readyAt);
    event RecoveryCancelled(uint256 epoch);
    event RecoveryFinished(bytes32 newRoot, bytes32 newPubSeed);
    event AllowanceGranted(address indexed agent, address indexed token, uint256 dailyCap, uint256 endTime, address[] payees);
    event AllowanceRevoked(address indexed agent, address indexed token);
    event AgentPaid(address indexed agent, address indexed token, address indexed to, uint256 amount, uint256 spentToday);
    event Received(address indexed from, uint256 amount);

    error AlreadyInitialized();
    error BadSignature();
    error LeafOutOfRange();
    error LeafUsed();
    error Expired();
    error CallFailed(bytes returndata);
    error NotEnoughGas();
    error EmptyBatch();
    error Reentrancy();
    error BadGuardians();
    error NotGuardian();
    error RecoveryPending();
    error NoRecoveryPending();
    error RecoveryNotReady();
    error ProposalMismatch();
    error AlreadyApproved();
    error ZeroValue();
    error NoPayees();
    error NotAgent();
    error AllowanceInactive();
    error AllowanceEnded();
    error PayeeNotListed();
    error OverDailyCap();
    error EthTransferFailed();

    modifier nonReentrant() {
        if (_lock == 2) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    /// @dev Locks the implementation itself; clones start with empty storage and are initialised by the factory.
    constructor() {
        factory = address(1);
    }

    /// @notice Called once by the factory in the same transaction that creates the clone.
    function initialize(bytes32 root_, bytes32 pubSeed_) external {
        if (factory != address(0)) revert AlreadyInitialized();
        factory = msg.sender;
        root = root_;
        pubSeed = pubSeed_;
        _lock = 1;
        emit Initialized(root_, pubSeed_);
    }

    receive() external payable {
        emit Received(msg.sender, msg.value);
    }

    // ------------------------------------------------------------------ digests (public so tools can cross-check)

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, block.chainid, address(this), root));
    }

    function actionDigest(bytes32 typehash, bytes32 payload, uint256 nonce_, uint256 deadline, uint256 leaf)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(ACTION_TYPEHASH, typehash, domainSeparator(), nonce_, deadline, leaf, payload));
    }

    function executeDigest(
        address target,
        uint256 value,
        bytes calldata data,
        uint256 gasLimit,
        uint256 nonce_,
        uint256 deadline,
        uint256 leaf
    ) external view returns (bytes32) {
        return actionDigest(EXECUTE_TYPEHASH, keccak256(abi.encode(EXECUTE_TYPEHASH, target, value, keccak256(data), gasLimit)), nonce_, deadline, leaf);
    }

    /// @dev callsHash chains the calls: h0 = 0, h(n+1) = keccak256(abi.encode(h(n), target, value, keccak256(data))).
    function callsHashOf(Call[] calldata calls) public pure returns (bytes32 h) {
        for (uint256 i; i < calls.length; ++i) {
            h = keccak256(abi.encode(h, calls[i].target, calls[i].value, keccak256(calls[i].data)));
        }
    }

    function payeesHashOf(address[] calldata payees) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(payees));
    }

    // ------------------------------------------------------------------ leaf bookkeeping (views)

    function isLeafUsed(uint256 leaf) public view returns (bool) {
        return (_used[root][leaf >> 8] >> (leaf & 255)) & 1 == 1;
    }

    /// @notice Lowest unused leaf of the current tree, or LEAVES if the tree is full.
    function nextFreeLeaf() external view returns (uint256) {
        bytes32 r = root;
        for (uint256 w; w < 4; ++w) {
            uint256 bits = _used[r][w];
            if (bits == type(uint256).max) continue;
            for (uint256 b; b < 256; ++b) {
                if ((bits >> b) & 1 == 0) return (w << 8) | b;
            }
        }
        return LEAVES;
    }

    function leavesLeft() external view returns (uint256 left) {
        bytes32 r = root;
        left = LEAVES;
        for (uint256 w; w < 4; ++w) {
            uint256 bits = _used[r][w];
            while (bits != 0) {
                bits &= bits - 1;
                --left;
            }
        }
    }

    // ------------------------------------------------------------------ owner actions (one-time signatures)

    /// @notice Call `target` with `value` and `data`. The call gets exactly `gasLimit` gas (bound by the signature).
    function execute(
        address target,
        uint256 value,
        bytes calldata data,
        uint256 gasLimit,
        uint256 deadline,
        Auth calldata a
    ) external nonReentrant returns (bytes memory ret) {
        bytes32 payload = keccak256(abi.encode(EXECUTE_TYPEHASH, target, value, keccak256(data), gasLimit));
        uint256 n = _consume(EXECUTE_TYPEHASH, payload, deadline, a);
        ret = _call(target, value, data, gasLimit);
        emit Executed(n, a.leaf, target, value, data.length >= 4 ? bytes4(data[:4]) : bytes4(0));
    }

    /// @notice Several calls in one signature. All succeed or the whole batch reverts. `gasLimit` is per call.
    function executeBatch(Call[] calldata calls, uint256 gasLimit, uint256 deadline, Auth calldata a) external nonReentrant {
        if (calls.length == 0) revert EmptyBatch();
        bytes32 payload = keccak256(abi.encode(BATCH_TYPEHASH, callsHashOf(calls), gasLimit));
        uint256 n = _consume(BATCH_TYPEHASH, payload, deadline, a);
        for (uint256 i; i < calls.length; ++i) {
            _call(calls[i].target, calls[i].value, calls[i].data, gasLimit);
        }
        emit BatchExecuted(n, a.leaf, calls.length);
    }

    /// @notice Move to a fresh key tree (needed before the 1,024 keys run out, or if a tree may be exposed).
    function rotateRoot(bytes32 newRoot, bytes32 newPubSeed, uint256 deadline, Auth calldata a) external nonReentrant {
        if (newRoot == bytes32(0)) revert ZeroValue();
        bytes32 payload = keccak256(abi.encode(ROTATE_TYPEHASH, newRoot, newPubSeed));
        uint256 n = _consume(ROTATE_TYPEHASH, payload, deadline, a);
        root = newRoot;
        pubSeed = newPubSeed;
        emit RootRotated(n, a.leaf, newRoot, newPubSeed);
    }

    /// @notice Set the three recovery guardians (2 of 3 must agree, then a 7-day timelock). address(0) in all three = off.
    function setGuardians(address[3] calldata g, uint256 deadline, Auth calldata a) external nonReentrant {
        bool off = g[0] == address(0) && g[1] == address(0) && g[2] == address(0);
        if (!off) {
            if (g[0] == address(0) || g[1] == address(0) || g[2] == address(0)) revert BadGuardians();
            if (g[0] == g[1] || g[0] == g[2] || g[1] == g[2]) revert BadGuardians();
        }
        bytes32 payload = keccak256(abi.encode(GUARDIANS_TYPEHASH, g[0], g[1], g[2]));
        uint256 n = _consume(GUARDIANS_TYPEHASH, payload, deadline, a);
        guardians = g;
        emit GuardiansSet(n, g[0], g[1], g[2]);
    }

    /// @notice Let `agent` (a normal secp256k1 address) spend `token` (address(0) = ETH) from this account, up to
    /// `dailyCap` per UTC day, until `endTime`, only to `payees`. Replaces any earlier grant for the same agent and token.
    function grantAllowance(
        address agent,
        address token,
        uint256 dailyCap,
        uint256 endTime,
        address[] calldata payees,
        uint256 deadline,
        Auth calldata a
    ) external nonReentrant {
        if (agent == address(0) || dailyCap == 0 || dailyCap > type(uint128).max) revert ZeroValue();
        if (endTime <= block.timestamp || endTime > type(uint64).max) revert ZeroValue();
        if (payees.length == 0) revert NoPayees();
        bytes32 payload = keccak256(abi.encode(GRANT_TYPEHASH, agent, token, dailyCap, endTime, payeesHashOf(payees)));
        _consume(GRANT_TYPEHASH, payload, deadline, a);
        Allowance storage al = allowanceOf[agent][token];
        uint32 v = al.version + 1;
        allowanceOf[agent][token] = Allowance({
            dailyCap: uint128(dailyCap),
            spentToday: 0,
            endTime: uint64(endTime),
            day: 0,
            version: v,
            active: true,
            epoch: allowanceEpoch
        });
        for (uint256 i; i < payees.length; ++i) _payee[keccak256(abi.encode(agent, token, v, payees[i]))] = true;
        emit AllowanceGranted(agent, token, dailyCap, endTime, payees);
    }

    /// @notice Stop an agent for good. One one-time signature.
    function revokeAllowance(address agent, address token, uint256 deadline, Auth calldata a) external nonReentrant {
        bytes32 payload = keccak256(abi.encode(REVOKE_TYPEHASH, agent, token));
        _consume(REVOKE_TYPEHASH, payload, deadline, a);
        allowanceOf[agent][token].active = false;
        emit AllowanceRevoked(agent, token);
    }

    /// @notice Cancel a pending or collecting guardian recovery with any valid one-time signature.
    /// (Every other owner action also cancels it: a valid signature proves the owner is alive.)
    function cancelRecovery(uint256 deadline, Auth calldata a) external nonReentrant {
        _consume(CANCEL_TYPEHASH, keccak256(abi.encode(CANCEL_TYPEHASH)), deadline, a);
    }

    // ------------------------------------------------------------------ agents

    /// @notice An agent spends from its allowance with its normal key. Anyone else is refused.
    function agentPay(address token, address to, uint256 amount) external nonReentrant {
        Allowance storage al = allowanceOf[msg.sender][token];
        if (!al.active || al.epoch != allowanceEpoch) revert AllowanceInactive();
        if (block.timestamp >= al.endTime) revert AllowanceEnded();
        if (!_payee[keccak256(abi.encode(msg.sender, token, al.version, to))]) revert PayeeNotListed();
        if (amount == 0) revert ZeroValue();
        uint64 today = uint64(block.timestamp / 1 days);
        uint256 spent = al.day == today ? al.spentToday : 0;
        if (spent + amount > al.dailyCap) revert OverDailyCap();
        al.day = today;
        al.spentToday = uint128(spent + amount);
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert EthTransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
        emit AgentPaid(msg.sender, token, to, amount, spent + amount);
    }

    function isPayee(address agent, address token, address who) external view returns (bool) {
        return _payee[keccak256(abi.encode(agent, token, allowanceOf[agent][token].version, who))];
    }

    // ------------------------------------------------------------------ guardian recovery (2 of 3, 7 days)

    /// @notice A guardian backs a new key tree. When two different guardians back the same tree, the 7-day timelock starts.
    function approveRecovery(bytes32 newRoot, bytes32 newPubSeed) external {
        if (guardians[0] != msg.sender && guardians[1] != msg.sender && guardians[2] != msg.sender) revert NotGuardian();
        if (guardians[0] == address(0)) revert NotGuardian();
        if (newRoot == bytes32(0)) revert ZeroValue();
        if (recoveryReadyAt != 0) revert RecoveryPending();
        bytes32 proposal = keccak256(abi.encode(newRoot, newPubSeed));
        bytes32 byGuardian = keccak256(abi.encode(recoveryEpoch, proposal, msg.sender));
        if (_approved[byGuardian]) revert AlreadyApproved();
        _approved[byGuardian] = true;
        bytes32 tally = keccak256(abi.encode(recoveryEpoch, proposal));
        uint256 count = ++_approvals[tally];
        emit RecoveryApproved(msg.sender, proposal, count);
        if (count >= GUARDIAN_THRESHOLD) {
            recoveryProposal = proposal;
            recoveryReadyAt = uint64(block.timestamp + RECOVERY_DELAY);
            recoveryCollecting = false;
            emit RecoveryStarted(proposal, block.timestamp + RECOVERY_DELAY);
        } else {
            recoveryCollecting = true;
        }
    }

    /// @notice After the timelock anyone can finish: the guardians' tree becomes the owner tree.
    function finishRecovery(bytes32 newRoot, bytes32 newPubSeed) external nonReentrant {
        uint64 ready = recoveryReadyAt;
        if (ready == 0) revert NoRecoveryPending();
        if (block.timestamp < ready) revert RecoveryNotReady();
        if (keccak256(abi.encode(newRoot, newPubSeed)) != recoveryProposal) revert ProposalMismatch();
        root = newRoot;
        pubSeed = newPubSeed;
        recoveryReadyAt = 0;
        recoveryProposal = 0;
        ++recoveryEpoch;
        ++allowanceEpoch; // whoever held the old keys can no longer use an agent allowance they granted
        ++nonce; // a bundle signed for the old tree can never become valid again if that tree returns
        emit RecoveryFinished(newRoot, newPubSeed);
    }

    // ------------------------------------------------------------------ internal

    /// @dev Checks the one-time signature, marks the leaf used, bumps the nonce, clears any recovery. Returns the nonce used.
    function _consume(bytes32 typehash, bytes32 payload, uint256 deadline, Auth calldata a) private returns (uint256 n) {
        if (block.timestamp > deadline) revert Expired();
        uint256 leaf = a.leaf;
        if (leaf >= LEAVES) revert LeafOutOfRange();
        bytes32 r = root;
        n = nonce;
        bytes32 digest = keccak256(
            abi.encode(
                ACTION_TYPEHASH,
                typehash,
                keccak256(abi.encode(DOMAIN_TYPEHASH, block.chainid, address(this), r)),
                n,
                deadline,
                leaf,
                payload
            )
        );
        bytes32 leafHash = WotsVerifier.leafFromSig(digest, a.sig, pubSeed, leaf);
        if (MerkleTree.rootFrom(leafHash, leaf, a.path) != r) revert BadSignature();
        uint256 word = leaf >> 8;
        uint256 bit = 1 << (leaf & 255);
        uint256 bits = _used[r][word];
        if (bits & bit != 0) revert LeafUsed();
        _used[r][word] = bits | bit;
        nonce = n + 1;
        if (recoveryReadyAt != 0 || recoveryCollecting) {
            recoveryReadyAt = 0;
            recoveryCollecting = false;
            recoveryProposal = 0;
            ++recoveryEpoch;
            emit RecoveryCancelled(recoveryEpoch - 1);
        }
    }

    function _call(address target, uint256 value, bytes calldata data, uint256 gasLimit) private returns (bytes memory ret) {
        // EIP-150 forwards at most 63/64 of the remaining gas; refuse instead of silently giving the callee less.
        if (gasleft() < gasLimit + gasLimit / 63 + CALL_OVERHEAD) revert NotEnoughGas();
        bool ok;
        (ok, ret) = target.call{value: value, gas: gasLimit}(data);
        if (!ok) revert CallFailed(ret);
    }
}
