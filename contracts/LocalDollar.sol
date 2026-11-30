// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Local development token only. Not QUSDC, not redeemable.
contract LocalDollar is ERC20 {
    constructor() ERC20("AgentCourt Local Dollar", "TEST") { _mint(msg.sender, 1_000_000 * 1e6); }
    function decimals() public pure override returns (uint8) { return 6; }
}
