// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {OnceAccount} from "../src/OnceAccount.sol";
import {OnceFactory} from "../src/OnceFactory.sol";
import {OnceBase, OnceKeys, MockERC20, NoReturnToken, Reenterer, Reverter, ETHRefuser} from "./Helpers.sol";

/// Core behaviour: factory, execute, batch, tamper resistance, key reuse, wrong chain / account / path, deadlines,
/// reentrancy, gas binding, root rotation and tree exhaustion.
contract OnceAccountTest is OnceBase {
    // ------------------------------------------------------------------ factory

    function test_factoryAddressIsPredictableBeforeDeploy() public {
        bytes32 root = keccak256("some root");
        bytes32 ps = keccak256("some seed");
        address predicted = factory.predict(root, ps);
        vm.deal(predicted, 2 ether); // funds arrive before the account exists
        address made = factory.createAccount(root, ps);
        assertEq(made, predicted);
        assertEq(made.balance, 2 ether);
        assertTrue(factory.isAccount(made));
        assertEq(OnceAccount(payable(made)).root(), root);
        assertEq(OnceAccount(payable(made)).pubSeed(), ps);
    }

    function test_factoryRefusesTheSameAccountTwiceAndCloneCannotBeReinitialised() public {
        vm.expectRevert(OnceFactory.CreateFailed.selector);
        factory.createAccount(tree.root, tree.pubSeed);
        vm.expectRevert(OnceAccount.AlreadyInitialized.selector);
        acct.initialize(bytes32(uint256(1)), bytes32(uint256(2)));
        OnceAccount impl = OnceAccount(payable(factory.implementation()));
        vm.expectRevert(OnceAccount.AlreadyInitialized.selector);
        impl.initialize(bytes32(uint256(1)), bytes32(uint256(2)));
    }

    function test_frontRunnerCanOnlyCreateTheSameAccount() public {
        bytes32 root = keccak256("r2");
        bytes32 ps = keccak256("p2");
        address want = factory.predict(root, ps);
        vm.prank(address(0xBAD));
        address got = factory.createAccount(root, ps);
        assertEq(got, want);
        assertEq(OnceAccount(payable(got)).root(), root);
        assertEq(factory.accountCount(), 2);
    }

    function test_publicDigestViewsMatchTheIndependentComputation() public view {
        bytes32 payload = execPayload(alice, 1 ether, "", GAS);
        bytes32 mine = digestFor(acct, T_EXECUTE, payload, 0, DEADLINE, 3);
        assertEq(acct.actionDigest(T_EXECUTE, payload, 0, DEADLINE, 3), mine);
        assertEq(acct.executeDigest(alice, 1 ether, "", GAS, 0, DEADLINE, 3), mine);
    }

    // ------------------------------------------------------------------ execute

    function test_executeSendsEthAndRetiresTheLeaf() public {
        assertEq(acct.leavesLeft(), 1024);
        assertEq(acct.nextFreeLeaf(), 0);
        vm.expectEmit(true, true, false, true);
        emit OnceAccount.Executed(0, 0, alice, 1 ether, bytes4(0));
        doExecute(0, alice, 1 ether, "");
        assertEq(alice.balance, 1 ether);
        assertEq(acct.nonce(), 1);
        assertTrue(acct.isLeafUsed(0));
        assertFalse(acct.isLeafUsed(1));
        assertEq(acct.leavesLeft(), 1023);
        assertEq(acct.nextFreeLeaf(), 1);
    }

    function test_executeErc20TransferBothTokenStyles() public {
        MockERC20 t = new MockERC20("TSLA");
        NoReturnToken u = new NoReturnToken();
        t.mint(address(acct), 100e18);
        u.mint(address(acct), 100e6);
        doExecute(0, address(t), 0, abi.encodeCall(MockERC20.transfer, (alice, 5e18)));
        doExecute(1, address(u), 0, abi.encodeCall(NoReturnToken.transfer, (alice, 7e6)));
        assertEq(t.balanceOf(alice), 5e18);
        assertEq(u.balanceOf(alice), 7e6);
        assertEq(acct.nonce(), 2);
    }

    function test_anyoneCanRelayAndTheRelayerGetsNothing() public {
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        address stranger = address(0x5712A);
        vm.prank(stranger);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        assertEq(stranger.balance, 0);
        assertEq(alice.balance, 1 ether);
    }

    function test_failedCallRevertsAndDoesNotBurnTheLeaf() public {
        Reverter r = new Reverter();
        bytes memory data = abi.encodeCall(Reverter.boom, ());
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(address(r), 0, data, GAS), 0, DEADLINE);
        vm.expectRevert(abi.encodeWithSelector(OnceAccount.CallFailed.selector, abi.encodeWithSelector(Reverter.Nope.selector)));
        acct.execute(address(r), 0, data, GAS, DEADLINE, au);
        assertFalse(acct.isLeafUsed(0));
        assertEq(acct.nonce(), 0);
    }

    function test_gasLimitIsBoundBySignatureAndEnforced() public {
        Reverter r = new Reverter();
        bytes memory data = abi.encodeCall(Reverter.burn, ());
        // callee runs out of the signed gas
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(address(r), 0, data, 50_000), 0, DEADLINE);
        vm.expectRevert(abi.encodeWithSelector(OnceAccount.CallFailed.selector, bytes("")));
        acct.execute(address(r), 0, data, 50_000, DEADLINE, au);
        // a signed limit the transaction cannot cover is refused instead of silently giving the callee less
        uint256 huge = 1e30; // far more gas than any transaction can carry
        au = sigFor(T_EXECUTE, execPayload(alice, 1 wei, "", huge), 0, DEADLINE);
        vm.expectRevert(OnceAccount.NotEnoughGas.selector);
        acct.execute(alice, 1 wei, "", huge, DEADLINE, au);
        // changing the limit after signing breaks the signature
        au = sigFor(T_EXECUTE, execPayload(alice, 1 wei, "", GAS), 0, DEADLINE);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 wei, "", GAS + 1, DEADLINE, au);
    }

    // ------------------------------------------------------------------ tamper resistance (bit-flip fuzz)

    function testFuzz_flipAnyBitOfTheSignatureIsRejected(uint256 elem, uint256 bit) public {
        elem = bound(elem, 0, 66);
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        au.sig[elem] = flipBit(au.sig[elem], bit);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        assertEq(alice.balance, 0);
        assertFalse(acct.isLeafUsed(0));
    }

    function testFuzz_flipAnyBitOfTheMerklePathIsRejected(uint256 level, uint256 bit) public {
        level = bound(level, 0, 9);
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        au.path[level] = flipBit(au.path[level], bit);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
    }

    function testFuzz_flipAnyBitOfTheSignedMessageIsRejected(uint8 which, uint256 bit) public {
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        address target = alice;
        uint256 value = 1 ether;
        bytes memory data = "";
        uint256 gasLimit = GAS;
        uint256 dl = DEADLINE;
        which = which % 5;
        if (which == 0) target = address(uint160(uint160(alice) ^ uint160(1 << (bit % 160))));
        else if (which == 1) value = value ^ (1 << (bit % 60));
        else if (which == 2) data = abi.encodePacked(bytes1(uint8(1) << uint8(bit % 8)));
        else if (which == 3) gasLimit = gasLimit ^ (1 << (bit % 17));
        else dl = dl ^ (1 << (bit % 20));
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(target, value, data, gasLimit, dl, au);
    }

    function testFuzz_flipAnyBitOfTheSignedDigestIsRejected(uint256 bit) public {
        bytes32 digest = digestFor(acct, T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE, 0);
        OnceAccount.Auth memory au = authFor(tree, 0, 0, flipBit(digest, bit)); // a valid signature, but of a different message
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
    }

    function testFuzz_flipAnyBitOfTheKeyMaterialIsRejected(uint256 bit) public {
        bytes32 digest = digestFor(acct, T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE, 0);
        OnceAccount.Auth memory au;
        au.leaf = 0;
        au.sig = OnceKeys.sign(flipBit(SEED, bit), 0, 0, digest); // key derived from a seed one bit away
        au.path = OnceKeys.path(tree, 0);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
    }

    function testFuzz_aSignatureOfAnotherLeafDoesNotWorkAtThisLeaf(uint256 a, uint256 b) public {
        a = bound(a, 0, REAL - 1);
        b = bound(b, 0, REAL - 1);
        vm.assume(a != b);
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), a, DEADLINE);
        au.leaf = b; // claim another leaf: digest, masks and path all disagree
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
    }

    function test_wrongPathAndOutOfRangeLeaf() public {
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        au.path = OnceKeys.path(tree, 2); // a real path, but for another leaf
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        au.leaf = 1024;
        vm.expectRevert(OnceAccount.LeafOutOfRange.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
    }

    // ------------------------------------------------------------------ one-time: reuse is refused

    function test_aLeafNeverSignsTwiceEvenWithAFreshValidSignature() public {
        doExecute(0, alice, 1 ether, "");
        // an honest-looking second signature by the same key over a new message (nonce 1): valid WOTS+, but the leaf is spent
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        vm.expectRevert(OnceAccount.LeafUsed.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        assertEq(alice.balance, 1 ether);
        assertEq(acct.nonce(), 1);
    }

    function test_replayOfAnOldBundleIsRefused() public {
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        vm.expectRevert(OnceAccount.BadSignature.selector); // nonce moved on, so the digest no longer matches
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
    }

    function test_wrongNonceIsRefused() public {
        OnceAccount.Auth memory au = authFor(tree, 0, 0, digestFor(acct, T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 1, DEADLINE, 0));
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
    }

    // ------------------------------------------------------------------ domain binding

    function test_wrongChainIsRefused() public {
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        vm.chainId(1);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        vm.chainId(31337);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au); // back on the chain it was signed for, the same bundle is valid
    }

    function test_wrongAccountIsRefused() public {
        // a second factory makes a different account with the very same root and public seed
        OnceFactory other = new OnceFactory();
        OnceAccount twin = OnceAccount(payable(other.createAccount(tree.root, tree.pubSeed)));
        assertTrue(address(twin) != address(acct));
        vm.deal(address(twin), 5 ether);
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        twin.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au); // and it still works on the account it was made for
    }

    function test_deadline() public {
        OnceAccount.Auth memory au = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0, DEADLINE);
        vm.warp(DEADLINE + 1);
        vm.expectRevert(OnceAccount.Expired.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        vm.warp(DEADLINE); // the last second still counts
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, au);
        assertEq(alice.balance, 1 ether);
    }

    // ------------------------------------------------------------------ batch

    function _threeCalls(address third) internal returns (OnceAccount.Call[] memory calls, MockERC20 t) {
        t = new MockERC20("NVDA");
        t.mint(address(acct), 50e18);
        calls = new OnceAccount.Call[](3);
        calls[0] = OnceAccount.Call(alice, 1 ether, "");
        calls[1] = OnceAccount.Call(address(t), 0, abi.encodeCall(MockERC20.transfer, (alice, 3e18)));
        calls[2] = OnceAccount.Call(third, 0.5 ether, "");
    }

    function test_batchOfThreeRunsInOneSignature() public {
        address bob = address(0xB0B);
        (OnceAccount.Call[] memory calls, MockERC20 t) = _threeCalls(bob);
        OnceAccount.Auth memory au = sigFor(T_BATCH, batchPayload(calls, GAS), 0, DEADLINE);
        vm.expectEmit(true, true, false, true);
        emit OnceAccount.BatchExecuted(0, 0, 3);
        acct.executeBatch(calls, GAS, DEADLINE, au);
        assertEq(alice.balance, 1 ether);
        assertEq(bob.balance, 0.5 ether);
        assertEq(t.balanceOf(alice), 3e18);
        assertEq(acct.nonce(), 1);
        assertEq(acct.leavesLeft(), 1023); // one signature, one leaf
    }

    function test_batchIsAtomic() public {
        ETHRefuser bad = new ETHRefuser();
        (OnceAccount.Call[] memory calls, MockERC20 t) = _threeCalls(address(bad));
        OnceAccount.Auth memory au = sigFor(T_BATCH, batchPayload(calls, GAS), 0, DEADLINE);
        vm.expectRevert(); // CallFailed(Error("no"))
        acct.executeBatch(calls, GAS, DEADLINE, au);
        assertEq(alice.balance, 0, "first call rolled back");
        assertEq(t.balanceOf(alice), 0, "second call rolled back");
        assertEq(address(acct).balance, 10 ether);
        assertFalse(acct.isLeafUsed(0));
        assertEq(acct.nonce(), 0);
    }

    function test_batchCannotBeReorderedOrTrimmed() public {
        (OnceAccount.Call[] memory calls,) = _threeCalls(address(0xB0B));
        OnceAccount.Auth memory au = sigFor(T_BATCH, batchPayload(calls, GAS), 0, DEADLINE);
        OnceAccount.Call[] memory swapped = new OnceAccount.Call[](3);
        swapped[0] = calls[1];
        swapped[1] = calls[0];
        swapped[2] = calls[2];
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.executeBatch(swapped, GAS, DEADLINE, au);
        OnceAccount.Call[] memory trimmed = new OnceAccount.Call[](2);
        trimmed[0] = calls[0];
        trimmed[1] = calls[1];
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.executeBatch(trimmed, GAS, DEADLINE, au);
        OnceAccount.Call[] memory none = new OnceAccount.Call[](0);
        vm.expectRevert(OnceAccount.EmptyBatch.selector);
        acct.executeBatch(none, GAS, DEADLINE, au);
    }

    // ------------------------------------------------------------------ reentrancy

    function test_reentrancyThroughExecuteIsBlocked() public {
        Reenterer r = new Reenterer();
        // the second bundle is perfectly valid for nonce 1 / leaf 1: only the lock stops it
        OnceAccount.Auth memory inner = authFor(tree, 0, 1, digestFor(acct, T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 1, DEADLINE, 1));
        r.set(abi.encodeCall(OnceAccount.execute, (alice, 1 ether, "", GAS, DEADLINE, inner)));
        uint256 big = 3_000_000; // the callee reads a 2.7 KB bundle out of storage, so give it room
        OnceAccount.Auth memory outer = sigFor(T_EXECUTE, execPayload(address(r), 0, hex"01", big), 0, DEADLINE);
        acct.execute(address(r), 0, hex"01", big, DEADLINE, outer);
        assertTrue(r.tried());
        assertTrue(r.blocked());
        assertEq(alice.balance, 0);
        assertEq(acct.nonce(), 1);
        assertFalse(acct.isLeafUsed(1));
    }

    // ------------------------------------------------------------------ rotate root

    function _rotate(uint256 leaf, OnceKeys.Tree memory next) internal {
        OnceAccount.Auth memory au = sigFor(T_ROTATE, keccak256(abi.encode(T_ROTATE, next.root, next.pubSeed)), leaf, DEADLINE);
        vm.prank(relayer);
        acct.rotateRoot(next.root, next.pubSeed, DEADLINE, au);
    }

    function test_rotateRootMovesToAFreshTree() public {
        OnceKeys.Tree memory next = OnceKeys.build(SEED, 1, OnceKeys.range(4));
        OnceAccount.Auth memory stale = sigFor(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 5, DEADLINE); // made against the old tree
        _rotate(0, next);
        assertEq(acct.root(), next.root);
        assertEq(acct.pubSeed(), next.pubSeed);
        assertEq(acct.leavesLeft(), 1024);
        assertEq(acct.nonce(), 1);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, stale); // the old tree can no longer sign anything
        OnceAccount.Auth memory fresh = authFor(next, 1, 0, digestFor(acct, T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 1, DEADLINE, 0));
        acct.execute(alice, 1 ether, "", GAS, DEADLINE, fresh);
        assertEq(alice.balance, 1 ether);
        assertTrue(acct.isLeafUsed(0));
    }

    function test_rotatingBackToAnOldTreeDoesNotRevivePastLeaves() public {
        OnceKeys.Tree memory next = OnceKeys.build(SEED, 1, OnceKeys.range(2));
        doExecute(0, alice, 1 wei, ""); // leaf 0 of tree 0 spent
        _rotate(1, next); // leaf 1 of tree 0 spent
        // rotate back to tree 0 with leaf 0 of tree 1
        OnceAccount.Auth memory au = authFor(next, 1, 0, digestFor(acct, T_ROTATE, keccak256(abi.encode(T_ROTATE, tree.root, tree.pubSeed)), 2, DEADLINE, 0));
        acct.rotateRoot(tree.root, tree.pubSeed, DEADLINE, au);
        assertEq(acct.root(), tree.root);
        assertTrue(acct.isLeafUsed(0));
        assertTrue(acct.isLeafUsed(1));
        assertEq(acct.nextFreeLeaf(), 2);
    }

    function test_rotateRejectsZeroRoot() public {
        OnceAccount.Auth memory au = sigFor(T_ROTATE, keccak256(abi.encode(T_ROTATE, bytes32(0), bytes32(0))), 0, DEADLINE);
        vm.expectRevert(OnceAccount.ZeroValue.selector);
        acct.rotateRoot(bytes32(0), bytes32(0), DEADLINE, au);
    }

    // ------------------------------------------------------------------ running out of keys

    function _slotUsed(bytes32 root, uint256 word) internal pure returns (bytes32) {
        return keccak256(abi.encode(word, keccak256(abi.encode(root, uint256(4)))));
    }

    function _accountWithRealLeaf(uint256 leaf) internal returns (OnceAccount a, OnceKeys.Tree memory t) {
        uint256[] memory real = new uint256[](1);
        real[0] = leaf;
        t = OnceKeys.build(keccak256("exhaust"), 0, real);
        a = OnceAccount(payable(factory.createAccount(t.root, t.pubSeed)));
        for (uint256 w; w < 4; ++w) vm.store(address(a), _slotUsed(t.root, w), bytes32(type(uint256).max)); // 1,024 of 1,024 used
        vm.store(address(a), _slotUsed(t.root, leaf >> 8), bytes32(type(uint256).max ^ (uint256(1) << (leaf & 255)))); // free exactly `leaf`
    }

    function test_lastKeyOfATreeStillWorksAndRotateOpensANewTree() public {
        (OnceAccount a, OnceKeys.Tree memory t) = _accountWithRealLeaf(1000);
        assertEq(a.leavesLeft(), 1);
        assertEq(a.nextFreeLeaf(), 1000);
        OnceKeys.Tree memory next = OnceKeys.build(keccak256("exhaust"), 1, OnceKeys.range(2));
        bytes32 dom = keccak256(abi.encode(T_DOMAIN, block.chainid, address(a), t.root));
        bytes32 payload = keccak256(abi.encode(T_ROTATE, next.root, next.pubSeed));
        bytes32 digest = keccak256(abi.encode(T_ACTION, T_ROTATE, dom, uint256(0), DEADLINE, uint256(1000), payload));
        a.rotateRoot(next.root, next.pubSeed, DEADLINE, authFor(t, 0, 1000, digest));
        assertEq(a.nextFreeLeaf(), 0);
        assertEq(a.leavesLeft(), 1024);
    }

    function test_aFullTreeRefusesEverythingSoGuardiansAreTheOnlyWayOut() public {
        (OnceAccount a, OnceKeys.Tree memory t) = _accountWithRealLeaf(1000);
        vm.store(address(a), _slotUsed(t.root, 3), bytes32(type(uint256).max)); // now every leaf is used
        assertEq(a.leavesLeft(), 0);
        assertEq(a.nextFreeLeaf(), 1024);
        bytes32 dom = keccak256(abi.encode(T_DOMAIN, block.chainid, address(a), t.root));
        bytes32 digest = keccak256(abi.encode(T_ACTION, T_EXECUTE, dom, uint256(0), DEADLINE, uint256(1000), execPayload(alice, 0, "", GAS)));
        vm.expectRevert(OnceAccount.LeafUsed.selector);
        a.execute(alice, 0, "", GAS, DEADLINE, authFor(t, 0, 1000, digest));
    }
}
