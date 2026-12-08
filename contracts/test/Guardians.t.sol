// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {OnceAccount} from "../src/OnceAccount.sol";
import {OnceBase, OnceKeys, MockERC20} from "./Helpers.sol";

/// Guardian recovery: 2 of 3, 7-day timelock, the owner cancels with any valid one-time signature.
contract GuardiansTest is OnceBase {
    address internal g0 = address(0x6001);
    address internal g1 = address(0x6002);
    address internal g2 = address(0x6003);
    OnceKeys.Tree internal fresh; // the tree the guardians propose
    bytes32 internal newRoot;
    bytes32 internal newPs;

    function setUp() public override {
        super.setUp();
        fresh = OnceKeys.build(keccak256("guardians new seed"), 0, OnceKeys.range(3));
        newRoot = fresh.root;
        newPs = fresh.pubSeed;
        doGuardians(0, [g0, g1, g2]);
    }

    function _approve(address g, bytes32 r, bytes32 p) internal {
        vm.prank(g);
        acct.approveRecovery(r, p);
    }

    function _startRecovery() internal {
        _approve(g0, newRoot, newPs);
        _approve(g1, newRoot, newPs);
    }

    function test_setGuardiansStoresThemAndValidatesInput() public {
        assertEq(acct.guardians(0), g0);
        assertEq(acct.guardians(2), g2);
        OnceAccount.Auth memory au = sigFor(T_GUARDIANS, keccak256(abi.encode(T_GUARDIANS, g0, g0, g2)), 1, DEADLINE);
        vm.expectRevert(OnceAccount.BadGuardians.selector);
        acct.setGuardians([g0, g0, g2], DEADLINE, au); // duplicate
        au = sigFor(T_GUARDIANS, keccak256(abi.encode(T_GUARDIANS, g0, address(0), g2)), 1, DEADLINE);
        vm.expectRevert(OnceAccount.BadGuardians.selector);
        acct.setGuardians([g0, address(0), g2], DEADLINE, au); // partial zero
    }

    function test_setGuardiansNeedsTheOwnersSignature() public {
        OnceAccount.Auth memory au = sigFor(T_GUARDIANS, keccak256(abi.encode(T_GUARDIANS, g0, g1, g2)), 1, DEADLINE);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.setGuardians([g2, g1, g0], DEADLINE, au); // signed for a different order
    }

    function test_oneGuardianAloneCannotStartRecovery() public {
        _approve(g0, newRoot, newPs);
        assertEq(acct.recoveryReadyAt(), 0);
        assertTrue(acct.recoveryCollecting());
        vm.expectRevert(OnceAccount.AlreadyApproved.selector);
        _approve(g0, newRoot, newPs);
        vm.expectRevert(OnceAccount.NoRecoveryPending.selector);
        acct.finishRecovery(newRoot, newPs);
    }

    function test_onlyGuardiansCanApprove() public {
        vm.expectRevert(OnceAccount.NotGuardian.selector);
        _approve(alice, newRoot, newPs);
        vm.expectRevert(OnceAccount.ZeroValue.selector);
        _approve(g0, bytes32(0), newPs);
    }

    function test_twoGuardiansStartTheTimelockAndItCannotFinishEarly() public {
        _startRecovery();
        assertEq(acct.recoveryReadyAt(), block.timestamp + 7 days);
        assertFalse(acct.recoveryCollecting());
        vm.warp(block.timestamp + 7 days - 1);
        vm.expectRevert(OnceAccount.RecoveryNotReady.selector);
        acct.finishRecovery(newRoot, newPs);
        assertTrue(acct.root() != newRoot);
    }

    function test_finishAfterSevenDaysHandsControlToTheGuardiansTree() public {
        _startRecovery();
        vm.warp(block.timestamp + 7 days);
        vm.prank(alice); // anyone can finish
        acct.finishRecovery(newRoot, newPs);
        assertEq(acct.root(), newRoot);
        assertEq(acct.pubSeed(), newPs);
        assertEq(acct.recoveryReadyAt(), 0);
        // the old owner tree is dead, the new one signs
        OnceAccount.Auth memory old = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 4, DEADLINE);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, old);
        OnceAccount.Auth memory au =
            authFor(fresh, 0, 0, digestFor(acct, T_EXECUTE, execPayload(alice, 1 ether, "", GAS), acct.nonce(), DEADLINE, 0));
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        assertEq(alice.balance, 1 ether);
    }

    function test_recoveryVoidsAllowancesTheOldKeyHolderGranted() public {
        MockERC20 usdg = new MockERC20("USDG");
        usdg.mint(address(acct), 100e18);
        doGrant(1, agent, address(usdg), 10e18, block.timestamp + 365 days, one(alice)); // e.g. granted by a thief with the old seed
        vm.prank(agent);
        acct.agentPay(address(usdg), alice, 1e18);
        _startRecovery();
        vm.warp(block.timestamp + 7 days);
        uint256 nonceBefore = acct.nonce();
        acct.finishRecovery(newRoot, newPs);
        assertEq(acct.nonce(), nonceBefore + 1, "nonce moves on so old bundles can never return");
        assertEq(acct.allowanceEpoch(), 1);
        vm.prank(agent);
        vm.expectRevert(OnceAccount.AllowanceInactive.selector);
        acct.agentPay(address(usdg), alice, 1e18);
        // the recovered owner can grant again, and it works
        OnceAccount.Auth memory au = authFor(
            fresh, 0, 0, digestFor(acct, T_GRANT, grantPayload(agent, address(usdg), 5e18, block.timestamp + 1 days, one(alice)), acct.nonce(), DEADLINE, 0)
        );
        acct.grantAllowance(agent, address(usdg), 5e18, block.timestamp + 1 days, one(alice), DEADLINE, au);
        vm.prank(agent);
        acct.agentPay(address(usdg), alice, 1e18);
    }

    function test_finishWithTheWrongProposalIsRefused() public {
        _startRecovery();
        vm.warp(block.timestamp + 7 days);
        vm.expectRevert(OnceAccount.ProposalMismatch.selector);
        acct.finishRecovery(keccak256("other"), newPs);
    }

    function test_guardiansBackingDifferentTreesDoNotStartAnything() public {
        _approve(g0, newRoot, newPs);
        _approve(g1, keccak256("another root"), newPs);
        assertEq(acct.recoveryReadyAt(), 0);
        _approve(g2, newRoot, newPs); // now two agree on the first one
        assertGt(acct.recoveryReadyAt(), 0);
    }

    function test_ownerCancelsAPendingRecoveryWithAnyValidSignature() public {
        _startRecovery();
        vm.warp(block.timestamp + 3 days);
        vm.expectEmit(false, false, false, true);
        emit OnceAccount.RecoveryCancelled(0);
        doCancel(1);
        assertEq(acct.recoveryReadyAt(), 0);
        assertEq(acct.recoveryEpoch(), 1);
        vm.warp(block.timestamp + 10 days);
        vm.expectRevert(OnceAccount.NoRecoveryPending.selector);
        acct.finishRecovery(newRoot, newPs);
        // earlier approvals are void: the guardians must start over
        _approve(g0, newRoot, newPs);
        assertEq(acct.recoveryReadyAt(), 0);
    }

    function test_anyOtherOwnerActionAlsoCancelsRecovery() public {
        _startRecovery();
        doExecute(1, alice, 1 wei, ""); // a plain send proves the owner is alive
        assertEq(acct.recoveryReadyAt(), 0);
        assertEq(acct.recoveryEpoch(), 1);
    }

    function test_ownerCanCancelWhileApprovalsAreStillBeingCollected() public {
        _approve(g0, newRoot, newPs);
        assertTrue(acct.recoveryCollecting());
        doCancel(1);
        assertFalse(acct.recoveryCollecting());
        _approve(g1, newRoot, newPs); // g0's old approval no longer counts
        assertEq(acct.recoveryReadyAt(), 0);
    }

    function test_cannotApproveWhileARecoveryIsPending() public {
        _startRecovery();
        vm.expectRevert(OnceAccount.RecoveryPending.selector);
        _approve(g2, newRoot, newPs);
    }

    function test_guardiansCanBeTurnedOff() public {
        doGuardians(1, [address(0), address(0), address(0)]);
        vm.expectRevert(OnceAccount.NotGuardian.selector);
        _approve(g0, newRoot, newPs);
    }

    function test_noGuardiansMeansNobodyCanApprove() public {
        OnceKeys.Tree memory t2 = OnceKeys.build(keccak256("x"), 0, OnceKeys.range(1));
        OnceAccount bare = OnceAccount(payable(factory.createAccount(t2.root, t2.pubSeed)));
        vm.prank(g0);
        vm.expectRevert(OnceAccount.NotGuardian.selector);
        bare.approveRecovery(newRoot, newPs);
    }
}
