// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./AgentCourtNativeOrders.sol";

contract AgentNestRelayedOrders is AgentCourtNativeOrders {
    address public immutable relayer;

    constructor(address verifier_, address relayer_) AgentCourtNativeOrders(verifier_) {
        require(relayer_ != address(0) && relayer_ != verifier_, "Invalid relayer");
        relayer = relayer_;
    }

    function canDeliver(Job storage) internal view override returns (bool) {
        return msg.sender == relayer;
    }
}
