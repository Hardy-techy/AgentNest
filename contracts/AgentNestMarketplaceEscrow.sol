// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import "@openzeppelin/contracts/interfaces/IERC1271.sol";

contract AgentNestMarketplaceEscrow is EIP712, ReentrancyGuard {
    enum State { None, Funded, Paid, Refunded, AwaitingBuyer }
    enum Settlement { Verified, BuyerApproval }

    struct Job {
        address buyer;
        address provider;
        bytes32 specHash;
        uint64 deadline;
        State state;
        uint256 amount;
        Settlement settlement;
        bytes32 deliveryHash;
        bytes32 reportHash;
        uint64 reviewDeadline;
    }

    uint64 public constant REVIEW_PERIOD = 30 minutes;
    bytes32 public constant VERDICT_TYPEHASH = keccak256(
        "Verdict(bytes32 jobId,bytes32 specHash,bytes32 deliveryHash,bytes32 reportHash,bool passed,uint64 expiresAt)"
    );
    address public immutable verifier;
    mapping(bytes32 => Job) public jobs;
    mapping(address => uint256) public credits;

    event Funded(bytes32 indexed id, address indexed buyer, address indexed provider, bytes32 specHash, uint256 amount, Settlement settlement);
    event AwaitingApproval(bytes32 indexed id, bytes32 deliveryHash, bytes32 reportHash, uint64 reviewDeadline);
    event Finalized(bytes32 indexed id, State state, bytes32 deliveryHash, bytes32 reportHash);
    event Withdrawn(address indexed account, address indexed recipient, uint256 amount);

    constructor(address verifier_) EIP712("AgentNest Marketplace", "1") {
        require(verifier_ != address(0), "Invalid verifier");
        verifier = verifier_;
    }

    function orderId(address buyer, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(buyer, salt));
    }

    function fund(bytes32 salt, bytes32 specHash, address provider, uint32 duration, Settlement settlement)
        external payable returns (bytes32 id)
    {
        id = orderId(msg.sender, salt);
        require(msg.value > 0 && salt != bytes32(0) && specHash != bytes32(0), "Invalid order");
        require(jobs[id].state == State.None, "Order exists");
        require(provider != address(0) && provider != msg.sender && provider != verifier && msg.sender != verifier, "Invalid parties");
        require(duration >= 5 minutes && duration <= 12 hours, "Invalid duration");

        jobs[id] = Job(msg.sender, provider, specHash, uint64(block.timestamp + duration), State.Funded, msg.value, settlement, bytes32(0), bytes32(0), 0);
        emit Funded(id, msg.sender, provider, specHash, msg.value, settlement);
    }

    function deliver(bytes32 id, bytes32 deliveryHash, bytes32 reportHash, bool passed, uint64 expiresAt, bytes calldata signature)
        external nonReentrant
    {
        Job storage job = jobs[id];
        require(job.state == State.Funded && block.timestamp < job.deadline && block.timestamp < expiresAt, "Cannot deliver");
        require(deliveryHash != bytes32(0) && reportHash != bytes32(0), "Missing evidence");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(
            VERDICT_TYPEHASH, id, job.specHash, deliveryHash, reportHash, passed, expiresAt
        )));
        require(_validVerifierSignature(digest, signature), "Invalid verifier signature");
        job.deliveryHash = deliveryHash;
        job.reportHash = reportHash;
        if (passed && job.settlement == Settlement.BuyerApproval) {
            job.state = State.AwaitingBuyer;
            job.reviewDeadline = uint64(block.timestamp + REVIEW_PERIOD);
            emit AwaitingApproval(id, deliveryHash, reportHash, job.reviewDeadline);
        } else {
            _finalize(id, job, passed);
        }
    }

    function _validVerifierSignature(bytes32 digest, bytes calldata signature) private view returns (bool) {
        if (verifier.code.length == 0) {
            return ECDSA.recover(digest, signature) == verifier;
        }
        try IERC1271(verifier).isValidSignature(digest, signature) returns (bytes4 result) {
            return result == IERC1271.isValidSignature.selector;
        } catch {
            return false;
        }
    }

    function accept(bytes32 id, bytes32 deliveryHash) external {
        Job storage job = jobs[id];
        require(msg.sender == job.buyer && job.state == State.AwaitingBuyer, "Buyer approval required");
        require(block.timestamp < job.reviewDeadline && deliveryHash == job.deliveryHash, "Delivery unavailable");
        _finalize(id, job, true);
    }

    function recover(bytes32 id) external {
        Job storage job = jobs[id];
        require(
            (job.state == State.Funded && block.timestamp >= job.deadline) ||
            (job.state == State.AwaitingBuyer && block.timestamp >= job.reviewDeadline),
            "Recovery not due"
        );
        _finalize(id, job, false);
    }

    function _finalize(bytes32 id, Job storage job, bool passed) private {
        job.state = passed ? State.Paid : State.Refunded;
        credits[passed ? job.provider : job.buyer] += job.amount;
        emit Finalized(id, job.state, job.deliveryHash, job.reportHash);
    }

    function withdraw() external {
        withdrawTo(payable(msg.sender));
    }

    function withdrawTo(address payable recipient) public nonReentrant {
        uint256 amount = credits[msg.sender];
        require(amount > 0 && recipient != address(0) && recipient != address(this), "Invalid withdrawal");
        credits[msg.sender] = 0;
        (bool success,) = recipient.call{value: amount}("");
        require(success, "Transfer failed");
        emit Withdrawn(msg.sender, recipient, amount);
    }
}
