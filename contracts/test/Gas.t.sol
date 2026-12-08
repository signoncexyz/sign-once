// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {OnceAccount} from "../src/OnceAccount.sol";
import {OnceKeys, OnceBase, MockERC20} from "./Helpers.sol";

/// Gas per action, measured on the contract with a COLD account and cold storage: every action is its own test, any
/// preparation happens in setUp (a separate call), and the test never touches the account before the measured call.
/// Numbers go to data/gas/<name>.json; scripts/gas-doc.mjs merges them (plus the fork run's receipts) into docs/gas.md.
/// Foundry charges a top-level call the transaction intrinsic cost (21,000 + calldata), so "gasUsed" here is what a
/// transaction doing this would use on a cold account; the fork run's receipts and traces confirm it (docs/gas.md).
abstract contract GasBase is OnceBase {
    MockERC20 internal token;
    uint256 internal n; // account nonce, tracked here so the test never reads the account

    function setUp() public virtual override {
        super.setUp();
        token = new MockERC20("USDG");
        token.mint(address(acct), 1_000e18);
        prep();
        n = acct.nonce();
    }

    function prep() internal virtual {}

    function _auth(bytes32 typehash, bytes32 payload, uint256 leaf) internal view returns (OnceAccount.Auth memory) {
        return authFor(tree, 0, leaf, digestRaw(address(acct), tree.root, typehash, payload, n, DEADLINE, leaf));
    }

    function _record(string memory name, address from, address to, bytes memory cd) internal {
        vm.prank(from);
        uint256 before = gasleft();
        (bool ok, bytes memory ret) = to.call(cd);
        uint256 used = before - gasleft();
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(ret, 32), mload(ret))
            }
        }
        string memory o = vm.serializeUint(name, "gasUsed", used);
        o = vm.serializeUint(name, "calldataBytes", cd.length);
        o = vm.serializeString(name, "note", "forge test, cold account, cold storage, includes the 21,000 base and calldata cost");
        vm.writeJson(o, string.concat("../data/gas/", name, ".json"));
        emit log_named_uint(name, used);
        assertLt(used, 600_000);
    }
}

contract GasExecuteEth is GasBase {
    function test_gas() public {
        OnceAccount.Auth memory au = _auth(T_EXECUTE, execPayload(alice, 1 ether, "", GAS), 0);
        _record("execute_eth", relayer, address(acct), abi.encodeCall(OnceAccount.execute, (alice, 1 ether, "", GAS, DEADLINE, au)));
    }
}

contract GasExecuteErc20 is GasBase {
    function test_gas() public {
        bytes memory d = abi.encodeCall(MockERC20.transfer, (alice, 5e18));
        OnceAccount.Auth memory au = _auth(T_EXECUTE, execPayload(address(token), 0, d, GAS), 0);
        _record("execute_erc20", relayer, address(acct), abi.encodeCall(OnceAccount.execute, (address(token), 0, d, GAS, DEADLINE, au)));
    }
}

contract GasBatch3 is GasBase {
    function test_gas() public {
        bytes memory d = abi.encodeCall(MockERC20.transfer, (alice, 5e18));
        OnceAccount.Call[] memory calls = new OnceAccount.Call[](3);
        calls[0] = OnceAccount.Call(alice, 1 ether, "");
        calls[1] = OnceAccount.Call(address(token), 0, d);
        calls[2] = OnceAccount.Call(address(0xB0B), 0.5 ether, "");
        OnceAccount.Auth memory au = _auth(T_BATCH, batchPayload(calls, GAS), 0);
        _record("batch_of_3", relayer, address(acct), abi.encodeCall(OnceAccount.executeBatch, (calls, GAS, DEADLINE, au)));
    }
}

contract GasRotate is GasBase {
    function test_gas() public {
        OnceKeys.Tree memory next = OnceKeys.build(SEED, 1, OnceKeys.range(1));
        OnceAccount.Auth memory au = _auth(T_ROTATE, keccak256(abi.encode(T_ROTATE, next.root, next.pubSeed)), 0);
        _record("rotate_root", relayer, address(acct), abi.encodeCall(OnceAccount.rotateRoot, (next.root, next.pubSeed, DEADLINE, au)));
    }
}

contract GasGuardians is GasBase {
    function test_gas() public {
        address[3] memory g = [address(0x6001), address(0x6002), address(0x6003)];
        OnceAccount.Auth memory au = _auth(T_GUARDIANS, keccak256(abi.encode(T_GUARDIANS, g[0], g[1], g[2])), 0);
        _record("set_guardians", relayer, address(acct), abi.encodeCall(OnceAccount.setGuardians, (g, DEADLINE, au)));
    }
}

contract GasGrant is GasBase {
    function test_gas() public {
        uint256 end = block.timestamp + 30 days;
        address[] memory p = one(alice);
        OnceAccount.Auth memory au = _auth(T_GRANT, grantPayload(agent, address(token), 100e18, end, p), 0);
        _record("grant_allowance", relayer, address(acct), abi.encodeCall(OnceAccount.grantAllowance, (agent, address(token), 100e18, end, p, DEADLINE, au)));
    }
}

contract GasRevoke is GasBase {
    function prep() internal override {
        doGrant(0, agent, address(token), 100e18, block.timestamp + 30 days, one(alice));
    }

    function test_gas() public {
        OnceAccount.Auth memory au = _auth(T_REVOKE, keccak256(abi.encode(T_REVOKE, agent, address(token))), 1);
        _record("revoke_allowance", relayer, address(acct), abi.encodeCall(OnceAccount.revokeAllowance, (agent, address(token), DEADLINE, au)));
    }
}

contract GasAgentPay is GasBase {
    function prep() internal override {
        doGrant(0, agent, address(token), 100e18, block.timestamp + 30 days, one(alice));
    }

    function test_gas() public {
        _record("agent_pay", agent, address(acct), abi.encodeCall(OnceAccount.agentPay, (address(token), alice, 10e18)));
    }
}

contract GasCancel is GasBase {
    function test_gas() public {
        OnceAccount.Auth memory au = _auth(T_CANCEL, keccak256(abi.encode(T_CANCEL)), 0);
        _record("cancel_recovery", relayer, address(acct), abi.encodeCall(OnceAccount.cancelRecovery, (DEADLINE, au)));
    }
}

contract GasCreate is GasBase {
    function test_gas() public {
        _record("create_account", relayer, address(factory), abi.encodeCall(factory.createAccount, (keccak256("gas root"), keccak256("gas seed"))));
    }
}
