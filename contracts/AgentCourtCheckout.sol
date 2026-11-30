// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice Shared native-currency checkout for AgentCourt's managed testnet services.
contract AgentCourtCheckout is EIP712, ReentrancyGuard {
    enum State { None, Funded, Paid, Refunded }
    struct Job { address buyer; bytes32 specHash; uint64 deadline; State state; }
    bytes32 public constant VERDICT_TYPEHASH = keccak256("Verdict(bytes32 jobId,bytes32 specHash,bytes32 deliveryHash,bytes32 reportHash,bool passed,uint64 expiresAt)");
    address public immutable provider;
    address public immutable verifier;
    uint256 public constant PRICE = 0.001 ether;
    mapping(bytes32 => Job) public jobs;
    mapping(address => uint256) public credits;

    event Funded(bytes32 indexed jobId, address indexed buyer, bytes32 specHash, uint256 budget);
    event Finalized(bytes32 indexed jobId, State state, bytes32 deliveryHash, bytes32 reportHash);
    event Withdrawn(address indexed account, uint256 amount);

    constructor(address provider_, address verifier_) EIP712("AgentCourt", "1") {
        require(provider_ != address(0) && verifier_ != address(0) && provider_ != verifier_, "Invalid parties");
        provider = provider_;
        verifier = verifier_;
    }

    function fund(bytes32 id, bytes32 specHash) external payable {
        require(msg.value == PRICE && id != bytes32(0) && specHash != bytes32(0) && jobs[id].state == State.None && msg.sender != provider, "Invalid order");
        jobs[id] = Job(msg.sender, specHash, uint64(block.timestamp + 1 hours), State.Funded);
        emit Funded(id, msg.sender, specHash, msg.value);
    }

    function deliver(bytes32 id, bytes32 deliveryHash, bytes32 reportHash, bool passed, uint64 expiresAt, bytes calldata signature) external {
        Job storage job = jobs[id];
        require(msg.sender == provider && job.state == State.Funded && block.timestamp < job.deadline && block.timestamp < expiresAt, "Cannot deliver");
        require(deliveryHash != bytes32(0) && reportHash != bytes32(0), "Missing evidence");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(VERDICT_TYPEHASH, id, job.specHash, deliveryHash, reportHash, passed, expiresAt)));
        require(ECDSA.recover(digest, signature) == verifier, "Invalid verifier signature");
        job.state = passed ? State.Paid : State.Refunded;
        credits[passed ? provider : job.buyer] += PRICE;
        emit Finalized(id, job.state, deliveryHash, reportHash);
    }

    function recover(bytes32 id) external {
        Job storage job = jobs[id];
        require(job.state == State.Funded && block.timestamp >= job.deadline, "Recovery not due");
        job.state = State.Refunded;
        credits[job.buyer] += PRICE;
        emit Finalized(id, job.state, bytes32(0), bytes32(0));
    }

    function withdraw() external nonReentrant {
        uint256 amount = credits[msg.sender];
        require(amount > 0, "No credit");
        credits[msg.sender] = 0;
        (bool paid, ) = msg.sender.call{value: amount}("");
        require(paid, "Transfer failed");
        emit Withdrawn(msg.sender, amount);
    }
}
