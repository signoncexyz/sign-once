// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {OnceFactory} from "../src/OnceFactory.sol";

/// Deploys the OnceFactory (its constructor deploys the OnceAccount implementation). Nothing else, no owner, no admin.
/// Dry run (simulates, sends nothing):  forge script script/Deploy.s.sol --rpc-url $RPC
/// Real deploy (OWNER ONLY, see ../DEPLOY.md):  forge script script/Deploy.s.sol --rpc-url $RPC --broadcast --account <keystore>
contract Deploy is Script {
    uint256 constant ROBINHOOD_CHAIN_ID = 4663;
    uint256 constant ROBINHOOD_TESTNET_ID = 46630;

    function run() external returns (OnceFactory factory) {
        require(
            block.chainid == ROBINHOOD_CHAIN_ID || block.chainid == ROBINHOOD_TESTNET_ID,
            "wrong chain: expected Robinhood Chain (4663) or its testnet (46630)"
        );
        vm.startBroadcast();
        factory = new OnceFactory();
        vm.stopBroadcast();
        console2.log("OnceFactory      ", address(factory));
        console2.log("OnceAccount impl ", factory.implementation());
        console2.log("config/networks.json: set robinhood.factory and robinhood.implementation to the two addresses above, then rebuild.");
    }
}
