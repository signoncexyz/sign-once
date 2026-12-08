// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {OnceAccount} from "./OnceAccount.sol";

/// @title OnceFactory
/// @notice Creates one OnceAccount per first key tree: an EIP-1167 clone at a CREATE2 address with
/// salt = keccak256(root, pubSeed). The address is known before deployment, so funds can be sent first and the account
/// created later. A front-runner can only create the exact same account (the salt commits to both root and pubSeed).
/// @dev No owner, no admin key, no fee, no upgrade. Holds no funds.
contract OnceFactory {
    address public immutable implementation;
    mapping(address => bool) public isAccount;
    uint256 public accountCount;

    event AccountCreated(address indexed account, bytes32 indexed root, bytes32 pubSeed, address indexed creator);

    error CreateFailed();

    constructor() {
        implementation = address(new OnceAccount());
    }

    function saltOf(bytes32 root, bytes32 pubSeed) public pure returns (bytes32) {
        return keccak256(abi.encode(root, pubSeed));
    }

    function createAccount(bytes32 root, bytes32 pubSeed) external returns (address account) {
        bytes32 salt = saltOf(root, pubSeed);
        address impl = implementation;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, 0x3d602d80600a3d3981f3363d3d373d3d3d363d73000000000000000000000000)
            mstore(add(ptr, 0x14), shl(0x60, impl))
            mstore(add(ptr, 0x28), 0x5af43d82803e903d91602b57fd5bf30000000000000000000000000000000000)
            account := create2(0, ptr, 0x37, salt)
        }
        if (account == address(0)) revert CreateFailed();
        OnceAccount(payable(account)).initialize(root, pubSeed);
        isAccount[account] = true;
        ++accountCount;
        emit AccountCreated(account, root, pubSeed, msg.sender);
    }

    /// @notice CREATE2 address of the account whose first tree is (root, pubSeed).
    function predict(bytes32 root, bytes32 pubSeed) public view returns (address) {
        bytes32 initHash = keccak256(
            abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", implementation, hex"5af43d82803e903d91602b57fd5bf3")
        );
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), saltOf(root, pubSeed), initHash)))));
    }
}
