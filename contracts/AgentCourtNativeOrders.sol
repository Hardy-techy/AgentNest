// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

contract AgentCourtNativeOrders is EIP712, ReentrancyGuard {
    enum State { None, Funded, Paid, Refunded }
    struct Job { address buyer; address provider; bytes32 specHash; uint64 deadline; State state; uint256 amount; }
    bytes32 public constant VERDICT_TYPEHASH = keccak256("Verdict(bytes32 jobId,bytes32 specHash,bytes32 deliveryHash,bytes32 reportHash,bool passed,uint64 expiresAt)");
    address public immutable verifier;
    mapping(bytes32 => Job) public jobs;
    mapping(address => uint256) public credits;
    event Funded(bytes32 indexed id, address indexed buyer, address indexed provider, bytes32 specHash, uint256 amount);
    event Finalized(bytes32 indexed id, State state, bytes32 deliveryHash, bytes32 reportHash);
    event Withdrawn(address indexed account, uint256 amount);

    constructor(address verifier_) EIP712("AgentCourt", "1") {
        require(verifier_ != address(0), "Invalid verifier");
        verifier = verifier_;
    }

    function fund(bytes32 id, bytes32 specHash, address provider, uint32 duration) external payable {
        require(msg.value > 0 && id != bytes32(0) && specHash != bytes32(0) && jobs[id].state == State.None, "Invalid order");
        require(provider != address(0) && provider != msg.sender && provider != verifier && msg.sender != verifier, "Invalid parties");
        require(duration >= 5 minutes && duration <= 12 hours, "Invalid duration");
        jobs[id] = Job(msg.sender, provider, specHash, uint64(block.timestamp + duration), State.Funded, msg.value);
        emit Funded(id, msg.sender, provider, specHash, msg.value);
    }

    function deliver(bytes32 id, bytes32 deliveryHash, bytes32 reportHash, bool passed, uint64 expiresAt, bytes calldata signature) external {
        Job storage job = jobs[id];
        require(canDeliver(job) && job.state == State.Funded && block.timestamp < job.deadline && block.timestamp < expiresAt, "Cannot deliver");
        require(deliveryHash != bytes32(0) && reportHash != bytes32(0), "Missing evidence");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(VERDICT_TYPEHASH, id, job.specHash, deliveryHash, reportHash, passed, expiresAt)));
        require(ECDSA.recover(digest, signature) == verifier, "Invalid verifier signature");
        job.state = passed ? State.Paid : State.Refunded;
        credits[passed ? job.provider : job.buyer] += job.amount;
        emit Finalized(id, job.state, deliveryHash, reportHash);
    }

    function canDeliver(Job storage job) internal view virtual returns (bool) {
        return msg.sender == job.provider;
    }

    function recover(bytes32 id) external {
        Job storage job = jobs[id];
        require(job.state == State.Funded && block.timestamp >= job.deadline, "Recovery not due");
        job.state = State.Refunded;
        credits[job.buyer] += job.amount;
        emit Finalized(id, job.state, bytes32(0), bytes32(0));
    }

    function withdraw() external nonReentrant {
        uint256 amount = credits[msg.sender];
        require(amount > 0, "No credit");
        credits[msg.sender] = 0;
        (bool success,) = msg.sender.call{value: amount}("");
        require(success, "Transfer failed");
        emit Withdrawn(msg.sender, amount);
    }
}
