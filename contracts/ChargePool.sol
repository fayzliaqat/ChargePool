// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

contract ChargePool is Ownable, ReentrancyGuard, EIP712 {
    using SafeERC20 for IERC20;

    uint256 private constant BPS = 10_000;
    uint256 public constant REVIEW_PERIOD = 1 days;
    uint256 public constant SESSION_TIMEOUT = 1 days;
    uint256 public constant DISPUTE_TIMEOUT = 2 days;
    bytes32 public constant AGREEMENT_TYPEHASH = keccak256(
        "SessionAgreement(bytes32 sessionId,address driver,uint32 tariffVersion,uint256 deposit,uint64 deadline)"
    );

    enum Status { None, Open, Review, Disputed, Settled, Refunded }

    struct Tariff {
        uint96 energyRate;
        uint96 serviceRatePerMinute;
        uint16 commissionBps;
        uint16 reserveBps;
        address energyRecipient;
        address platformRecipient;
    }

    struct Session {
        address driver;
        uint32 tariffVersion;
        uint64 openedAt;
        uint64 reviewEndsAt;
        uint64 disputeEndsAt;
        uint64 energyWh;
        uint32 elapsedMinutes;
        uint64 acceptedWh;
        uint32 acceptedMinutes;
        Status status;
        uint256 deposit;
        uint256 proposedBill;
        uint256 finalBill;
        bytes32 receiptHash;
        bytes32 finalReceiptHash;
    }

    struct Maintenance {
        address proposer;
        address recipient;
        uint256 amount;
        bytes32 evidenceHash;
        uint8 approvals;
        bool executed;
    }

    IERC20 public immutable token;
    address public immutable simulator;
    address public immutable resolver;
    uint8 public immutable approvalThreshold;
    address[] public partners;
    uint16[] public sharesBps;
    mapping(address => bool) public isPartner;

    mapping(uint32 => Tariff) private tariffs;
    mapping(bytes32 => Session) private sessions;
    mapping(uint256 => Maintenance) private maintenance;
    mapping(uint256 => mapping(address => bool)) public maintenanceApproved;
    mapping(uint256 => bytes32) public receiptRoots;
    mapping(bytes32 => bool) private publishedRoots;

    mapping(address => uint256) public claimable;
    uint256 public totalEscrowed;
    uint256 public totalClaimable;
    uint256 public reserveBalance;
    uint32 public latestTariffVersion;
    uint256 public maintenanceCount;
    uint256 public receiptBatchCount;

    error Unauthorized();
    error InvalidConfiguration();
    error InvalidTariff();
    error InvalidSession();
    error SessionExists();
    error WrongStatus();
    error AgreementExpired();
    error InvalidSignature();
    error DeadlinePassed();
    error TooEarly();
    error InvalidReading();
    error OverBudget();
    error InvalidAmount();
    error InvalidMaintenance();
    error AlreadyApproved();
    error InsufficientApprovals();
    error InvalidRoot();

    event TariffCreated(uint32 indexed version, uint96 energyRate, uint96 serviceRatePerMinute);
    event SessionOpened(bytes32 indexed sessionId, address indexed driver, uint32 indexed tariffVersion, uint256 deposit);
    event ReadingSubmitted(bytes32 indexed sessionId, uint64 energyWh, uint32 elapsedMinutes, uint256 bill, bytes32 receiptHash);
    event SessionDisputed(bytes32 indexed sessionId, uint64 expiresAt, bool requiresReview);
    event SessionSettled(bytes32 indexed sessionId, uint256 bill, uint256 refund, bytes32 receiptHash);
    event SessionRefunded(bytes32 indexed sessionId, uint256 amount);
    event EntitlementClaimed(address indexed recipient, uint256 amount);
    event MaintenanceProposed(uint256 indexed id, address indexed recipient, uint256 amount, bytes32 evidenceHash);
    event MaintenanceApproved(uint256 indexed id, address indexed partner);
    event MaintenanceExecuted(uint256 indexed id, address indexed recipient, uint256 amount);
    event ReceiptRootPublished(uint256 indexed batchId, bytes32 indexed root);

    constructor(
        address tokenAddress,
        address simulatorAddress,
        address resolverAddress,
        address[] memory partnerAddresses,
        uint16[] memory partnerShares,
        uint8 threshold
    ) Ownable(msg.sender) EIP712("ChargePool", "1") {
        uint256 count = partnerAddresses.length;
        if (
            tokenAddress.code.length == 0 || simulatorAddress == address(0) ||
            resolverAddress == address(0) || count < 2 || count > 10 ||
            count != partnerShares.length || threshold < 2 || threshold > count
        ) revert InvalidConfiguration();

        uint256 shareTotal;
        for (uint256 i; i < count; ++i) {
            address partner = partnerAddresses[i];
            if (partner == address(0) || partner == address(this) || isPartner[partner] || partnerShares[i] == 0) {
                revert InvalidConfiguration();
            }
            isPartner[partner] = true;
            shareTotal += partnerShares[i];
        }
        if (shareTotal != BPS) revert InvalidConfiguration();

        token = IERC20(tokenAddress);
        simulator = simulatorAddress;
        resolver = resolverAddress;
        partners = partnerAddresses;
        sharesBps = partnerShares;
        approvalThreshold = threshold;
    }

    function partnerCount() external view returns (uint256) {
        return partners.length;
    }

    function getSession(bytes32 sessionId) external view returns (Session memory) {
        return sessions[sessionId];
    }

    function getTariff(uint32 version) external view returns (Tariff memory) {
        return tariffs[version];
    }

    function getMaintenance(uint256 id) external view returns (Maintenance memory) {
        return maintenance[id];
    }

    function createTariff(
        uint96 energyRate,
        uint96 serviceRatePerMinute,
        uint16 commissionBps,
        uint16 reserveBps,
        address energyRecipient,
        address platformRecipient
    ) external onlyOwner returns (uint32 version) {
        if (
            (energyRate == 0 && serviceRatePerMinute == 0) ||
            uint256(commissionBps) + reserveBps > BPS ||
            energyRecipient == address(0) || energyRecipient == address(this) ||
            platformRecipient == address(0) || platformRecipient == address(this)
        ) revert InvalidTariff();

        version = ++latestTariffVersion;
        tariffs[version] = Tariff(
            energyRate, serviceRatePerMinute, commissionBps, reserveBps, energyRecipient, platformRecipient
        );
        emit TariffCreated(version, energyRate, serviceRatePerMinute);
    }

    // Rate is per kWh in the token's smallest unit. Readings are in whole Wh.
    function quoteBreakdown(
        uint32 version, uint64 energyWh, uint32 elapsedMinutes
    ) public view returns (uint256 energyCost, uint256 serviceCost, uint256 total) {
        Tariff storage tariff = tariffs[version];
        if (tariff.energyRecipient == address(0)) revert InvalidTariff();
        energyCost = uint256(energyWh) * tariff.energyRate / 1_000;
        serviceCost = uint256(elapsedMinutes) * tariff.serviceRatePerMinute;
        total = energyCost + serviceCost;
    }

    function quote(uint32 version, uint64 energyWh, uint32 elapsedMinutes) external view returns (uint256 total) {
        (, , total) = quoteBreakdown(version, energyWh, elapsedMinutes);
    }

    function openSession(
        bytes32 sessionId, uint32 version, uint256 deposit, uint64 deadline, bytes calldata signature
    ) external nonReentrant {
        if (sessionId == bytes32(0)) revert InvalidSession();
        if (sessions[sessionId].status != Status.None) revert SessionExists();
        if (version == 0 || version != latestTariffVersion) revert InvalidTariff();
        if (deposit == 0) revert InvalidAmount();
        if (block.timestamp > deadline) revert AgreementExpired();

        bytes32 agreement = keccak256(abi.encode(AGREEMENT_TYPEHASH, sessionId, msg.sender, version, deposit, deadline));
        if (ECDSA.recover(_hashTypedDataV4(agreement), signature) != msg.sender) revert InvalidSignature();

        Session storage session = sessions[sessionId];
        session.driver = msg.sender;
        session.tariffVersion = version;
        session.openedAt = uint64(block.timestamp);
        session.status = Status.Open;
        session.deposit = deposit;
        totalEscrowed += deposit;

        uint256 priorBalance = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), deposit);
        if (token.balanceOf(address(this)) != priorBalance + deposit) revert InvalidAmount();

        emit SessionOpened(sessionId, msg.sender, version, deposit);
    }

    function submitReading(
        bytes32 sessionId, uint64 energyWh, uint32 elapsedMinutes, bytes32 receiptHash
    ) external {
        if (msg.sender != simulator) revert Unauthorized();
        Session storage session = sessions[sessionId];
        if (session.status != Status.Open) revert WrongStatus();
        if (block.timestamp >= uint256(session.openedAt) + SESSION_TIMEOUT) revert DeadlinePassed();
        if (receiptHash == bytes32(0)) revert InvalidReading();

        (, , uint256 bill) = quoteBreakdown(session.tariffVersion, energyWh, elapsedMinutes);
        session.energyWh = energyWh;
        session.elapsedMinutes = elapsedMinutes;
        session.receiptHash = receiptHash;
        session.proposedBill = bill;
        emit ReadingSubmitted(sessionId, energyWh, elapsedMinutes, bill, receiptHash);

        if (bill > session.deposit || (energyWh > 0 && elapsedMinutes == 0)) {
            _holdForResolution(sessionId, session, true);
            return;
        }
        session.status = Status.Review;
        session.reviewEndsAt = uint64(block.timestamp + REVIEW_PERIOD);
    }

    function dispute(bytes32 sessionId) external {
        Session storage session = sessions[sessionId];
        if (msg.sender != session.driver) revert Unauthorized();
        if (session.status != Status.Review) revert WrongStatus();
        if (block.timestamp >= session.reviewEndsAt) revert DeadlinePassed();
        _holdForResolution(sessionId, session, false);
    }

    function settle(bytes32 sessionId) external {
        Session storage session = sessions[sessionId];
        if (session.status != Status.Review) revert WrongStatus();
        if (block.timestamp < session.reviewEndsAt) revert TooEarly();
        _settle(sessionId, session, session.energyWh, session.elapsedMinutes, session.receiptHash);
    }

    function resolve(
        bytes32 sessionId, uint64 acceptedWh, uint32 acceptedMinutes, bytes32 receiptHash
    ) external {
        if (msg.sender != resolver) revert Unauthorized();
        Session storage session = sessions[sessionId];
        if (session.status != Status.Disputed) revert WrongStatus();
        if (block.timestamp >= session.disputeEndsAt) revert DeadlinePassed();
        if (
            receiptHash == bytes32(0) || acceptedWh > session.energyWh || acceptedMinutes > session.elapsedMinutes ||
            (acceptedWh > 0 && acceptedMinutes == 0)
        ) revert InvalidReading();
        _settle(sessionId, session, acceptedWh, acceptedMinutes, receiptHash);
    }

    function refundExpired(bytes32 sessionId) external {
        Session storage session = sessions[sessionId];
        uint256 expiresAt;
        if (session.status == Status.Open) {
            expiresAt = uint256(session.openedAt) + SESSION_TIMEOUT;
        } else if (session.status == Status.Disputed) {
            expiresAt = session.disputeEndsAt;
        } else {
            revert WrongStatus();
        }
        if (block.timestamp < expiresAt) revert TooEarly();

        session.status = Status.Refunded;
        totalEscrowed -= session.deposit;
        _credit(session.driver, session.deposit);
        emit SessionRefunded(sessionId, session.deposit);
    }

    function withdraw() external nonReentrant {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert InvalidAmount();

        claimable[msg.sender] = 0;
        totalClaimable -= amount;
        token.safeTransfer(msg.sender, amount);
        emit EntitlementClaimed(msg.sender, amount);
    }

    function proposeMaintenance(
        address recipient, uint256 amount, bytes32 evidenceHash
    ) external returns (uint256 id) {
        if (!isPartner[msg.sender]) revert Unauthorized();
        if (recipient == address(0) || recipient == address(this) || evidenceHash == bytes32(0)) {
            revert InvalidMaintenance();
        }
        if (amount == 0 || amount > reserveBalance) revert InvalidAmount();

        id = ++maintenanceCount;
        maintenance[id] = Maintenance(msg.sender, recipient, amount, evidenceHash, 1, false);
        maintenanceApproved[id][msg.sender] = true;
        emit MaintenanceProposed(id, recipient, amount, evidenceHash);
        emit MaintenanceApproved(id, msg.sender);
    }

    function approveMaintenance(uint256 id) external {
        if (!isPartner[msg.sender]) revert Unauthorized();
        Maintenance storage request = maintenance[id];
        if (request.proposer == address(0) || request.executed) revert InvalidMaintenance();
        if (maintenanceApproved[id][msg.sender]) revert AlreadyApproved();

        maintenanceApproved[id][msg.sender] = true;
        ++request.approvals;
        emit MaintenanceApproved(id, msg.sender);
    }

    function executeMaintenance(uint256 id) external {
        Maintenance storage request = maintenance[id];
        if (request.proposer == address(0) || request.executed) revert InvalidMaintenance();
        if (request.approvals < approvalThreshold) revert InsufficientApprovals();
        if (request.amount > reserveBalance) revert InvalidAmount();

        request.executed = true;
        reserveBalance -= request.amount;
        _credit(request.recipient, request.amount);
        emit MaintenanceExecuted(id, request.recipient, request.amount);
    }

    function publishReceiptRoot(bytes32 root) external returns (uint256 batchId) {
        if (msg.sender != simulator) revert Unauthorized();
        if (root == bytes32(0) || publishedRoots[root]) revert InvalidRoot();
        batchId = ++receiptBatchCount;
        publishedRoots[root] = true;
        receiptRoots[batchId] = root;
        emit ReceiptRootPublished(batchId, root);
    }

    function verifyReceipt(
        uint256 batchId, bytes32 leaf, bytes32[] calldata proof
    ) external view returns (bool) {
        bytes32 root = receiptRoots[batchId];
        return root != bytes32(0) && MerkleProof.verifyCalldata(proof, root, leaf);
    }

    function _holdForResolution(bytes32 sessionId, Session storage session, bool requiresReview) private {
        session.status = Status.Disputed;
        session.disputeEndsAt = uint64(block.timestamp + DISPUTE_TIMEOUT);
        emit SessionDisputed(sessionId, session.disputeEndsAt, requiresReview);
    }

    function _settle(
        bytes32 sessionId, Session storage session, uint64 energyWh, uint32 elapsedMinutes, bytes32 receiptHash
    ) private {
        (uint256 energyCost, uint256 serviceCost, uint256 bill) =
            quoteBreakdown(session.tariffVersion, energyWh, elapsedMinutes);
        if (bill > session.deposit) revert OverBudget();

        session.status = Status.Settled;
        session.acceptedWh = energyWh;
        session.acceptedMinutes = elapsedMinutes;
        session.finalBill = bill;
        session.finalReceiptHash = receiptHash;
        uint256 refund = session.deposit - bill;
        totalEscrowed -= session.deposit;
        _credit(session.driver, refund);
        _allocate(session.tariffVersion, energyCost, serviceCost);
        emit SessionSettled(sessionId, bill, refund, receiptHash);
    }

    function _allocate(uint32 version, uint256 energyCost, uint256 serviceCost) private {
        Tariff storage tariff = tariffs[version];
        uint256 commission = serviceCost * tariff.commissionBps / BPS;
        uint256 maintenanceAmount = serviceCost * tariff.reserveBps / BPS;
        uint256 partnerPool = serviceCost - commission - maintenanceAmount;
        _credit(tariff.energyRecipient, energyCost);
        _credit(tariff.platformRecipient, commission);
        reserveBalance += maintenanceAmount;

        uint256 remaining = partnerPool;
        uint256 last = partners.length - 1;
        for (uint256 i; i < last; ++i) {
            uint256 allocation = partnerPool * sharesBps[i] / BPS;
            _credit(partners[i], allocation);
            remaining -= allocation;
        }
        // The last partner receives the remainder so integer rounding conserves funds.
        _credit(partners[last], remaining);
    }

    function _credit(address recipient, uint256 amount) private {
        if (amount == 0) return;
        claimable[recipient] += amount;
        totalClaimable += amount;
    }
}
