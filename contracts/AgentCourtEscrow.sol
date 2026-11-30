// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice Fixed-verifier, single-token escrow. Unreviewed development contract.
contract AgentCourtEscrow is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;
    enum State { None, Funded, Assigned, Submitted, Passed, Failed, DeliveryTimeout, VerifierTimeout, Cancelled }
    struct Job {
        address buyer; address provider; bytes32 specHash; bytes32 deliveryHash;
        uint256 budget; uint256 price; uint256 bond; uint256 penalty;
        uint64 assignmentDeadline; uint64 deliveryDeadline; uint64 verificationDeadline;
        State state;
    }
    bytes32 public constant QUOTE_TYPEHASH = keccak256("Quote(bytes32 jobId,bytes32 specHash,address provider,uint256 price,uint256 bond,uint256 penalty,uint64 deliveryDeadline,uint64 verificationDeadline,uint64 expiresAt)");
    bytes32 public constant VERDICT_TYPEHASH = keccak256("Verdict(bytes32 jobId,bytes32 specHash,bytes32 deliveryHash,bytes32 reportHash,bool passed,uint64 expiresAt)");
    IERC20 public immutable token;
    address public immutable verifier;
    mapping(bytes32 => Job) public jobs;
    mapping(address => uint256) public credits;
    event Funded(bytes32 indexed jobId, address indexed buyer, bytes32 specHash, uint256 budget);
    event Assigned(bytes32 indexed jobId, address indexed provider, uint256 price);
    event Submitted(bytes32 indexed jobId, bytes32 deliveryHash);
    event Finalized(bytes32 indexed jobId, State state, bytes32 reportHash);
    event Withdrawn(address indexed account, uint256 amount);

    constructor(IERC20 token_, address verifier_) EIP712("AgentCourt", "1") {
        require(address(token_) != address(0) && verifier_ != address(0), "Zero address");
        token = token_; verifier = verifier_;
    }

    function fund(bytes32 id, bytes32 specHash, uint256 budget, uint64 assignmentDeadline) external nonReentrant {
        require(jobs[id].state == State.None && budget > 0 && specHash != bytes32(0), "Invalid job");
        require(assignmentDeadline > block.timestamp, "Expired assignment");
        Job storage j = jobs[id];
        j.buyer = msg.sender; j.specHash = specHash; j.budget = budget;
        j.assignmentDeadline = assignmentDeadline; j.state = State.Funded;
        token.safeTransferFrom(msg.sender, address(this), budget);
        emit Funded(id, msg.sender, specHash, budget);
    }

    function assign(bytes32 id, address provider, uint256 price, uint256 bond, uint256 penalty,
        uint64 deliveryDeadline, uint64 verificationDeadline, uint64 expiresAt, bytes calldata signature) external nonReentrant {
        Job storage j = jobs[id];
        require(j.state == State.Funded && msg.sender == j.buyer, "Not assignable");
        require(block.timestamp < j.assignmentDeadline && block.timestamp < expiresAt, "Quote expired");
        require(provider != address(0) && provider != j.buyer && price > 0 && price <= j.budget && bond > 0 && penalty <= bond, "Invalid terms");
        require(deliveryDeadline > block.timestamp && verificationDeadline > deliveryDeadline, "Invalid deadlines");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(QUOTE_TYPEHASH, id, j.specHash, provider, price, bond, penalty, deliveryDeadline, verificationDeadline, expiresAt)));
        require(ECDSA.recover(digest, signature) == provider, "Invalid provider signature");
        j.provider = provider; j.price = price; j.bond = bond; j.penalty = penalty;
        j.deliveryDeadline = deliveryDeadline; j.verificationDeadline = verificationDeadline; j.state = State.Assigned;
        credits[j.buyer] += j.budget - price;
        token.safeTransferFrom(provider, address(this), bond);
        emit Assigned(id, provider, price);
    }

    function submit(bytes32 id, bytes32 deliveryHash) external {
        Job storage j = jobs[id];
        require(j.state == State.Assigned && msg.sender == j.provider, "Not provider");
        require(block.timestamp < j.deliveryDeadline && deliveryHash != bytes32(0), "Invalid submission");
        j.deliveryHash = deliveryHash; j.state = State.Submitted;
        emit Submitted(id, deliveryHash);
    }

    function settle(bytes32 id, bytes32 reportHash, bool passed, uint64 expiresAt, bytes calldata signature) external {
        Job storage j = jobs[id];
        require(j.state == State.Submitted && block.timestamp < j.verificationDeadline && block.timestamp < expiresAt, "Not settleable");
        require(reportHash != bytes32(0), "Empty report");
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(VERDICT_TYPEHASH, id, j.specHash, j.deliveryHash, reportHash, passed, expiresAt)));
        require(ECDSA.recover(digest, signature) == verifier, "Invalid verifier signature");
        if (passed) { j.state = State.Passed; credits[j.provider] += j.price + j.bond; }
        else { j.state = State.Failed; credits[j.buyer] += j.price; credits[j.provider] += j.bond; }
        emit Finalized(id, j.state, reportHash);
    }

    function recover(bytes32 id) external {
        Job storage j = jobs[id];
        if (j.state == State.Assigned && block.timestamp >= j.deliveryDeadline) {
            j.state = State.DeliveryTimeout; credits[j.buyer] += j.price + j.penalty; credits[j.provider] += j.bond - j.penalty;
        } else if (j.state == State.Submitted && block.timestamp >= j.verificationDeadline) {
            j.state = State.VerifierTimeout; credits[j.buyer] += j.price; credits[j.provider] += j.bond;
        } else { revert("Recovery not due"); }
        emit Finalized(id, j.state, bytes32(0));
    }

    function cancel(bytes32 id) external {
        Job storage j = jobs[id];
        require(j.state == State.Funded && (msg.sender == j.buyer || block.timestamp >= j.assignmentDeadline), "Not cancellable");
        j.state = State.Cancelled; credits[j.buyer] += j.budget;
        emit Finalized(id, j.state, bytes32(0));
    }

    function withdraw() external nonReentrant {
        uint256 amount = credits[msg.sender]; require(amount > 0, "No credit");
        credits[msg.sender] = 0; token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }
}
