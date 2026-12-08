// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {OnceAccount} from "../src/OnceAccount.sol";
import {OnceBase, MockERC20, NoReturnToken, HookToken} from "./Helpers.sol";

/// Agent allowances: an agent with a normal secp256k1 key spends inside a daily cap, to listed payees, until an end time.
contract AllowanceTest is OnceBase {
    MockERC20 internal usdg;
    address internal shop = address(0x5409);
    address internal other = address(0x07EA);
    uint256 internal end;

    function setUp() public override {
        super.setUp();
        usdg = new MockERC20("USDG");
        usdg.mint(address(acct), 1_000e18);
        end = block.timestamp + 30 days;
    }

    function _pay(address token, address to, uint256 amount) internal {
        vm.prank(agent);
        acct.agentPay(token, to, amount);
    }

    function test_agentSpendsInsideTheCapAndIsRefusedPastIt() public {
        doGrant(0, agent, address(usdg), 100e18, end, one(shop));
        _pay(address(usdg), shop, 60e18);
        _pay(address(usdg), shop, 40e18); // exactly the cap
        assertEq(usdg.balanceOf(shop), 100e18);
        vm.expectRevert(OnceAccount.OverDailyCap.selector);
        _pay(address(usdg), shop, 1);
        (, uint128 spent,,,,,) = acct.allowanceOf(agent, address(usdg));
        assertEq(spent, 100e18);
    }

    function test_theCapResetsEachUtcDay() public {
        doGrant(0, agent, address(usdg), 100e18, end, one(shop));
        _pay(address(usdg), shop, 100e18);
        vm.expectRevert(OnceAccount.OverDailyCap.selector);
        _pay(address(usdg), shop, 1);
        vm.warp((block.timestamp / 1 days + 1) * 1 days); // next UTC midnight
        _pay(address(usdg), shop, 100e18);
        assertEq(usdg.balanceOf(shop), 200e18);
    }

    function test_refusedAfterTheEndTime() public {
        doGrant(0, agent, address(usdg), 100e18, end, one(shop));
        vm.warp(end - 1);
        _pay(address(usdg), shop, 1e18);
        vm.warp(end);
        vm.expectRevert(OnceAccount.AllowanceEnded.selector);
        _pay(address(usdg), shop, 1e18);
    }

    function test_refusedForAPayeeThatIsNotListed() public {
        doGrant(0, agent, address(usdg), 100e18, end, two(shop, alice));
        _pay(address(usdg), alice, 1e18);
        vm.expectRevert(OnceAccount.PayeeNotListed.selector);
        _pay(address(usdg), other, 1e18);
        assertTrue(acct.isPayee(agent, address(usdg), shop));
        assertFalse(acct.isPayee(agent, address(usdg), other));
    }

    function test_refusedForAnyoneElseAndForOtherTokens() public {
        doGrant(0, agent, address(usdg), 100e18, end, one(shop));
        vm.prank(other);
        vm.expectRevert(OnceAccount.AllowanceInactive.selector);
        acct.agentPay(address(usdg), shop, 1e18);
        vm.expectRevert(OnceAccount.AllowanceInactive.selector);
        _pay(address(0), shop, 1 wei); // the grant is for USDG, not ETH
    }

    function test_revokeStopsTheAgentForGood() public {
        doGrant(0, agent, address(usdg), 100e18, end, one(shop));
        _pay(address(usdg), shop, 10e18);
        doRevoke(1, agent, address(usdg));
        vm.expectRevert(OnceAccount.AllowanceInactive.selector);
        _pay(address(usdg), shop, 1e18);
        assertEq(usdg.balanceOf(shop), 10e18);
    }

    function test_regrantReplacesTheOldTermsAndPayeeList() public {
        doGrant(0, agent, address(usdg), 100e18, end, one(shop));
        doGrant(1, agent, address(usdg), 5e18, end, one(other)); // new cap, new payee, old payee gone
        vm.expectRevert(OnceAccount.PayeeNotListed.selector);
        _pay(address(usdg), shop, 1e18);
        vm.expectRevert(OnceAccount.OverDailyCap.selector);
        _pay(address(usdg), other, 6e18);
        _pay(address(usdg), other, 5e18);
        // a revoked grant that is granted again comes back with only its new terms
        doRevoke(2, agent, address(usdg));
        doGrant(3, agent, address(usdg), 1e18, end, one(shop));
        vm.expectRevert(OnceAccount.PayeeNotListed.selector);
        _pay(address(usdg), other, 1);
        _pay(address(usdg), shop, 1e18);
    }

    function test_ethAllowance() public {
        doGrant(0, agent, address(0), 1 ether, end, one(shop));
        _pay(address(0), shop, 0.6 ether);
        vm.expectRevert(OnceAccount.OverDailyCap.selector);
        _pay(address(0), shop, 0.5 ether);
        assertEq(shop.balance, 0.6 ether);
    }

    function test_noReturnTokenAllowance() public {
        NoReturnToken u = new NoReturnToken();
        u.mint(address(acct), 50e6);
        doGrant(0, agent, address(u), 20e6, end, one(shop));
        _pay(address(u), shop, 20e6);
        assertEq(u.balanceOf(shop), 20e6);
    }

    function test_grantNeedsAValidSignatureAndSaneTerms() public {
        OnceAccount.Auth memory au = sigFor(T_GRANT, grantPayload(agent, address(usdg), 100e18, end, one(shop)), 0, DEADLINE);
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.grantAllowance(agent, address(usdg), 101e18, end, one(shop), DEADLINE, au); // cap raised after signing
        vm.expectRevert(OnceAccount.BadSignature.selector);
        acct.grantAllowance(agent, address(usdg), 100e18, end, two(shop, other), DEADLINE, au); // payee added after signing
        vm.expectRevert(OnceAccount.ZeroValue.selector);
        acct.grantAllowance(address(0), address(usdg), 100e18, end, one(shop), DEADLINE, au);
        vm.expectRevert(OnceAccount.ZeroValue.selector);
        acct.grantAllowance(agent, address(usdg), 0, end, one(shop), DEADLINE, au);
        vm.expectRevert(OnceAccount.ZeroValue.selector);
        acct.grantAllowance(agent, address(usdg), 100e18, block.timestamp, one(shop), DEADLINE, au);
        vm.expectRevert(OnceAccount.NoPayees.selector);
        acct.grantAllowance(agent, address(usdg), 100e18, end, new address[](0), DEADLINE, au);
        acct.grantAllowance(agent, address(usdg), 100e18, end, one(shop), DEADLINE, au); // the real thing works
    }

    function test_agentCannotMoveMoreThanAccountOwnsAndZeroIsRefused() public {
        doGrant(0, agent, address(usdg), 5_000e18, end, one(shop));
        vm.expectRevert(); // token transfer underflow
        _pay(address(usdg), shop, 2_000e18);
        vm.expectRevert(OnceAccount.ZeroValue.selector);
        _pay(address(usdg), shop, 0);
    }

    function test_agentPayCannotReenter() public {
        HookToken h = new HookToken();
        h.mint(address(acct), 100e18);
        h.arm(acct);
        doGrant(0, agent, address(h), 50e18, end, one(shop));
        _pay(address(h), shop, 10e18);
        assertTrue(h.reentryBlocked());
        assertEq(h.balanceOf(shop), 10e18);
    }

    function test_agentKeyCannotDoOwnerThings() public {
        doGrant(0, agent, address(usdg), 100e18, end, one(shop));
        OnceAccount.Auth memory bogus;
        vm.prank(agent);
        vm.expectRevert(); // no valid one-time signature: cannot execute, rotate, grant, revoke or touch guardians
        acct.execute(agent, 1 ether, "", GAS, DEADLINE, bogus);
    }
}
