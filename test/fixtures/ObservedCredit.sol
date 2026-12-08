// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

interface IChargePoolView {
    function claimable(address recipient) external view returns (uint256);
}

contract ObservedCredit is ERC20("Observed Test Credit", "OBS") {
    address public observedPool;
    bool public checkedClearedClaim;

    function mint(address recipient, uint256 amount) external {
        _mint(recipient, amount);
    }

    function observe(address pool) external {
        observedPool = pool;
    }

    function _update(address from, address to, uint256 amount) internal override {
        if (observedPool != address(0) && from == observedPool) {
            require(IChargePoolView(from).claimable(to) == 0, "Claim not cleared before token transfer");
            checkedClearedClaim = true;
        }
        super._update(from, to, amount);
    }
}
