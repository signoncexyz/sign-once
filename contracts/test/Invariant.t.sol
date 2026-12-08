// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Test} from "forge-std/Test.sol";
import {OnceAccount} from "../src/OnceAccount.sol";
import {OnceBase, OnceKeys} from "./Helpers.sol";

/// Fires random, valid-looking owner actions at one account: any of the 12 real leaves, fresh signatures every time,
/// replays of older bundles, rotations are excluded so the leaf set stays fixed. The handler keeps its own ledger of
/// which leaves it has seen succeed.
contract OnceHandler is OnceBase {
    bool public replayAccepted; // a bundle or a leaf was accepted a second time
    uint256 public successes;
    mapping(uint256 => bool) public spent; // ledger of leaves the handler saw succeed
    bytes[] internal accepted; // calldata of every accepted action, for replays
    uint256 public attempts;

    constructor() {
        setUp();
    }

    function account() external view returns (OnceAccount) {
        return acct;
    }

    function act(uint256 leafSeed, uint256 kind, uint256 amount) external {
        uint256 leaf = leafSeed % REAL;
        kind = kind % 4;
        amount = bound(amount, 1, 1000);
        ++attempts;
        bytes memory cd;
        if (kind == 0) {
            cd = abi.encodeCall(OnceAccount.execute, (alice, amount, "", GAS, DEADLINE, sigFor(T_EXECUTE, execPayload(alice, amount, "", GAS), leaf, DEADLINE)));
        } else if (kind == 1) {
            OnceAccount.Call[] memory calls = new OnceAccount.Call[](2);
            calls[0] = OnceAccount.Call(alice, amount, "");
            calls[1] = OnceAccount.Call(relayer, amount, "");
            cd = abi.encodeCall(OnceAccount.executeBatch, (calls, GAS, DEADLINE, sigFor(T_BATCH, batchPayload(calls, GAS), leaf, DEADLINE)));
        } else if (kind == 2) {
            address[] memory p = one(alice);
            cd = abi.encodeCall(
                OnceAccount.grantAllowance,
                (agent, address(0), amount, block.timestamp + 1 days, p, DEADLINE, sigFor(T_GRANT, grantPayload(agent, address(0), amount, block.timestamp + 1 days, p), leaf, DEADLINE))
            );
        } else {
            cd = abi.encodeCall(OnceAccount.cancelRecovery, (DEADLINE, sigFor(T_CANCEL, keccak256(abi.encode(T_CANCEL)), leaf, DEADLINE)));
        }
        _submit(cd, leaf);
    }

    function replay(uint256 which) external {
        if (accepted.length == 0) return;
        (bool ok,) = address(acct).call(accepted[which % accepted.length]);
        if (ok) replayAccepted = true;
    }

    function _submit(bytes memory cd, uint256 leaf) internal {
        bool wasSpent = spent[leaf];
        (bool ok,) = address(acct).call(cd);
        if (ok) {
            if (wasSpent) replayAccepted = true;
            spent[leaf] = true;
            ++successes;
            accepted.push(cd);
        }
    }
}

contract InvariantTest is StdInvariant, Test {
    OnceHandler internal h;
    OnceAccount internal acct;

    function setUp() public {
        h = new OnceHandler();
        acct = h.account();
        targetContract(address(h));
        bytes4[] memory sel = new bytes4[](2);
        sel[0] = OnceHandler.act.selector;
        sel[1] = OnceHandler.replay.selector;
        targetSelector(FuzzSelector({addr: address(h), selectors: sel}));
    }

    /// A leaf that signed once can never verify again, and no bundle is ever accepted twice.
    function invariant_usedLeafCanNeverVerifyAgain() public view {
        assertFalse(h.replayAccepted());
    }

    /// Exactly one leaf is retired per accepted action; the nonce counts the same thing.
    function invariant_oneLeafPerAcceptedAction() public view {
        assertEq(acct.nonce(), h.successes());
        assertEq(acct.leavesLeft(), 1024 - h.successes());
        assertLe(h.successes(), 12);
    }

    /// Every leaf the handler saw succeed is marked used on chain, and nothing else is.
    function invariant_ledgerMatchesTheContract() public view {
        uint256 marked;
        for (uint256 l; l < 12; ++l) {
            assertEq(acct.isLeafUsed(l), h.spent(l));
            if (acct.isLeafUsed(l)) ++marked;
        }
        assertEq(marked, h.successes());
    }
}
