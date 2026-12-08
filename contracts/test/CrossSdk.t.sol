// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {OnceAccount} from "../src/OnceAccount.sol";
import {OnceFactory} from "../src/OnceFactory.sol";
import {OnceKeys, MockERC20} from "./Helpers.sol";

/// Cross-test: keys, Merkle roots, digests, signatures, calldata and the CREATE2 address come from the TypeScript SDK
/// (sdk/bin/ffi.mjs via vm.ffi, full 1,024-key trees); the Solidity contracts verify and execute them.
contract CrossSdkTest is Test {
    bytes32 constant SEED = 0x7e3f0c55a1d2b4e6f8091a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f;
    uint256 constant DEADLINE = 1_900_000_000;
    uint256 constant GAS = 200_000;

    OnceFactory factory;
    OnceAccount acct;
    bytes32 root;
    bytes32 pubSeed;
    address alice = address(0xA11CE);

    function ffi(string[] memory args) internal returns (bytes memory) {
        string[] memory c = new string[](2 + args.length);
        c[0] = "node";
        c[1] = "../sdk/bin/ffi.mjs";
        for (uint256 i; i < args.length; ++i) c[2 + i] = args[i];
        return vm.ffi(c);
    }

    function a3(string memory x, string memory y, string memory z) internal pure returns (string[] memory r) {
        r = new string[](3);
        (r[0], r[1], r[2]) = (x, y, z);
    }

    function treeOf(uint256 generation) internal returns (bytes32 ps, bytes32 r) {
        (ps, r) = abi.decode(ffi(a3("tree", vm.toString(SEED), vm.toString(generation))), (bytes32, bytes32));
    }

    function setUp() public {
        vm.warp(1_800_000_000);
        factory = new OnceFactory();
        (pubSeed, root) = treeOf(0);
        acct = OnceAccount(payable(factory.createAccount(root, pubSeed)));
        vm.deal(address(acct), 10 ether);
    }

    // ---- request JSON, as the SDK reads it
    function req(bytes32 root_, uint256 nonce_, string memory actionJson) internal view returns (string memory) {
        return string.concat(
            '{"v":1,"chainId":',
            vm.toString(block.chainid),
            ',"account":"',
            vm.toString(address(acct)),
            '","root":"',
            vm.toString(root_),
            '","nonce":',
            vm.toString(nonce_),
            ',"nextLeaf":0,"deadline":',
            vm.toString(DEADLINE),
            ',"action":',
            actionJson,
            "}"
        );
    }

    function signWithSdk(uint256 generation, string memory reqJson, uint256 leaf)
        internal
        returns (bytes32 digest, bytes32[67] memory sig, bytes32[10] memory path, bytes memory callData)
    {
        string[] memory a = new string[](5);
        (a[0], a[1], a[2], a[3], a[4]) = ("sign", vm.toString(SEED), vm.toString(generation), reqJson, vm.toString(leaf));
        (digest, sig, path, callData) = abi.decode(ffi(a), (bytes32, bytes32[67], bytes32[10], bytes));
    }

    function relayFromSdk(uint256 generation, bytes32 root_, string memory actionJson, uint256 leaf) internal returns (bytes32 digest) {
        bytes memory callData;
        (digest,,, callData) = signWithSdk(generation, req(root_, acct.nonce(), actionJson), leaf);
        (bool ok, bytes memory ret) = address(acct).call(callData);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
    }

    function exec(address target, uint256 value, bytes memory data) internal pure returns (string memory) {
        return string.concat(
            '{"kind":"execute","target":"',
            vm.toString(target),
            '","value":"',
            vm.toString(value),
            '","data":"',
            vm.toString(data),
            '","gasLimit":"200000"}'
        );
    }

    // ---- tests

    function test_sdkPredictsTheCreate2AddressAndTheRootIsTheContractsRoot() public {
        string[] memory a = new string[](5);
        (a[0], a[1], a[2], a[3], a[4]) = ("predict", vm.toString(address(factory)), vm.toString(factory.implementation()), vm.toString(root), vm.toString(pubSeed));
        assertEq(abi.decode(ffi(a), (address)), address(acct));
        assertEq(factory.predict(root, pubSeed), address(acct));
        assertEq(acct.root(), root);
    }

    function test_solidityReferenceSignerEqualsTheSdkByteForByte() public {
        bytes32 digest = keccak256("a message");
        uint256[6] memory ls = [uint256(0), 1, 255, 256, 513, 1023]; // leaf numbers above 255 need the third mask byte
        for (uint256 k; k < ls.length; ++k) {
            uint256 leaf = ls[k];
            string[] memory a = new string[](5);
            (a[0], a[1], a[2], a[3], a[4]) = ("wots", vm.toString(SEED), "0", vm.toString(leaf), vm.toString(digest));
            (bytes32 sdkLeaf, bytes32[67] memory sdkSig) = abi.decode(ffi(a), (bytes32, bytes32[67]));
            assertEq(sdkLeaf, OnceKeys.leafHash(SEED, 0, leaf), "leaf hash");
            bytes32[67] memory mine = OnceKeys.sign(SEED, 0, leaf, digest);
            for (uint256 i; i < 67; ++i) assertEq(sdkSig[i], mine[i], "sig element");
        }
    }

    function test_sdkSignedEthSendFirstMiddleAndLastLeaf() public {
        uint256[3] memory leaves = [uint256(0), 513, 1023]; // first, one in the middle, the very last leaf of the tree
        for (uint256 k; k < 3; ++k) {
            uint256 n = acct.nonce();
            bytes32 digest = relayFromSdk(0, root, exec(alice, 1 ether, ""), leaves[k]);
            assertEq(digest, acct.executeDigest(alice, 1 ether, "", GAS, n, DEADLINE, leaves[k]), "SDK digest equals the contract's");
            assertTrue(acct.isLeafUsed(leaves[k]));
        }
        assertEq(alice.balance, 3 ether);
        assertEq(acct.nonce(), 3);
    }

    function test_sdkSignedTokenTransferAndBatch() public {
        MockERC20 t = new MockERC20("TSLA");
        t.mint(address(acct), 100e18);
        relayFromSdk(0, root, exec(address(t), 0, abi.encodeCall(MockERC20.transfer, (alice, 7e18))), 1);
        assertEq(t.balanceOf(alice), 7e18);

        string memory calls = string.concat(
            '[{"target":"',
            vm.toString(alice),
            '","value":"1000000000000000000","data":"0x"},{"target":"',
            vm.toString(address(t)),
            '","value":"0","data":"',
            vm.toString(abi.encodeCall(MockERC20.transfer, (alice, 3e18))),
            '"},{"target":"',
            vm.toString(address(0xB0B)),
            '","value":"500000000000000000","data":"0x"}]'
        );
        relayFromSdk(0, root, string.concat('{"kind":"batch","gasLimit":"200000","calls":', calls, "}"), 2);
        assertEq(alice.balance, 1 ether);
        assertEq(address(0xB0B).balance, 0.5 ether);
        assertEq(t.balanceOf(alice), 10e18);
    }

    function test_sdkRotateThenTheSecondTreeSigns() public {
        (bytes32 ps1, bytes32 root1) = treeOf(1);
        relayFromSdk(0, root, string.concat('{"kind":"rotate","newRoot":"', vm.toString(root1), '","newPubSeed":"', vm.toString(ps1), '"}'), 0);
        assertEq(acct.root(), root1);
        assertEq(acct.pubSeed(), ps1);
        relayFromSdk(1, root1, exec(alice, 2 ether, ""), 0);
        assertEq(alice.balance, 2 ether);
        // the first tree is dead: a fresh SDK signature from generation 0 under the old root no longer verifies
        bytes memory cd;
        (,,, cd) = signWithSdk(0, req(root, acct.nonce(), exec(alice, 1 ether, "")), 5);
        (bool ok,) = address(acct).call(cd);
        assertFalse(ok);
    }

    function test_sdkGrantAgentPaysThenRevoke() public {
        MockERC20 usdg = new MockERC20("USDG");
        usdg.mint(address(acct), 500e18);
        address agent = address(0xA6E47);
        string memory grant = string.concat(
            '{"kind":"grant","agent":"',
            vm.toString(agent),
            '","token":"',
            vm.toString(address(usdg)),
            '","dailyCap":"100000000000000000000","endTime":"',
            vm.toString(block.timestamp + 30 days),
            '","payees":["',
            vm.toString(alice),
            '"]}'
        );
        relayFromSdk(0, root, grant, 0);
        vm.startPrank(agent);
        acct.agentPay(address(usdg), alice, 60e18);
        acct.agentPay(address(usdg), alice, 40e18);
        vm.expectRevert(OnceAccount.OverDailyCap.selector);
        acct.agentPay(address(usdg), alice, 1);
        vm.stopPrank();
        relayFromSdk(0, root, string.concat('{"kind":"revoke","agent":"', vm.toString(agent), '","token":"', vm.toString(address(usdg)), '"}'), 1);
        vm.prank(agent);
        vm.expectRevert(OnceAccount.AllowanceInactive.selector);
        acct.agentPay(address(usdg), alice, 1);
    }

    function test_sdkGuardiansAndOwnerCancel() public {
        address g0 = address(0x6001);
        address g1 = address(0x6002);
        address g2 = address(0x6003);
        relayFromSdk(0, root, string.concat('{"kind":"guardians","guardians":["', vm.toString(g0), '","', vm.toString(g1), '","', vm.toString(g2), '"]}'), 0);
        assertEq(acct.guardians(1), g1);
        (, bytes32 otherRoot) = treeOf(1);
        bytes32 otherPs = OnceKeys.pubSeedOf(SEED, 0, 1);
        vm.prank(g0);
        acct.approveRecovery(otherRoot, otherPs);
        vm.prank(g2);
        acct.approveRecovery(otherRoot, otherPs);
        assertGt(acct.recoveryReadyAt(), 0);
        relayFromSdk(0, root, '{"kind":"cancel"}', 1);
        assertEq(acct.recoveryReadyAt(), 0);
        assertEq(acct.recoveryEpoch(), 1);
    }
}
