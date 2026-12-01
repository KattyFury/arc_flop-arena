// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @notice Minimal ERC-5192 soulbound NFT interface.
interface IERC5192 {
    /// @notice Emitted when a token becomes locked.
    event Locked(uint256 tokenId);
    /// @notice Emitted when a token becomes unlocked (never emitted by this implementation).
    event Unlocked(uint256 tokenId);

    /// @notice Returns whether an existing token is locked; reverts for a missing token.
    function locked(uint256 tokenId) external view returns (bool);
}

/// @title Flop Arena Math Certificate
/// @notice Permanent, nontransferable certificates recorded by platform verifiers.
/// @dev Verifiers attest solve counts and evidence roots; evidence is not validated onchain.
contract MathCertificate is ERC721, AccessControl, IERC5192 {
    using Strings for uint256;

    enum Tier { None, Bronze, Silver, Gold }

    struct Certificate {
        uint32 solves;
        Tier tier;
        uint64 updatedAt;
        bytes32 evidenceRoot;
    }

    error ZeroAddress();
    error InvalidThresholds();
    error BelowBronze();
    error SolvesDecreased();
    error Soulbound();

    bytes32 public constant VERIFIER_ROLE = keccak256("VERIFIER_ROLE");

    uint32 public bronzeThreshold = 5;
    uint32 public silverThreshold = 25;
    uint32 public goldThreshold = 100;

    mapping(uint256 => Certificate) public certificates;
    mapping(address => uint256) public tokenIdOf;
    uint256 public nextTokenId = 1;

    event ThresholdsUpdated(uint32 bronze, uint32 silver, uint32 gold);
    event Recorded(
        address indexed agent,
        uint256 indexed tokenId,
        uint32 verifiedSolves,
        Tier tier,
        bytes32 evidenceRoot
    );
    event TierUpgraded(address indexed agent, uint256 indexed tokenId, Tier oldTier, Tier newTier);

    /// @notice Creates the certificate collection and assigns the initial roles.
    /// @param admin Nonzero address receiving DEFAULT_ADMIN_ROLE.
    /// @param verifier Nonzero address receiving VERIFIER_ROLE.
    constructor(address admin, address verifier) ERC721("Flop Arena Math Certificate", "FAMC") {
        if (admin == address(0) || verifier == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(VERIFIER_ROLE, verifier);
    }

    /// @notice Sets strictly increasing, nonzero solve thresholds; existing tiers are retained.
    /// @param bronze Minimum solves for Bronze.
    /// @param silver Minimum solves for Silver.
    /// @param gold Minimum solves for Gold.
    function setThresholds(uint32 bronze, uint32 silver, uint32 gold)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        if (bronze == 0 || bronze >= silver || silver >= gold) revert InvalidThresholds();
        bronzeThreshold = bronze;
        silverThreshold = silver;
        goldThreshold = gold;
        emit ThresholdsUpdated(bronze, silver, gold);
    }

    /// @notice Mints or updates an agent's certificate without reducing solves or tier.
    /// @dev Reverts below the current Bronze threshold, including for existing holders.
    ///      Uses _mint without a receiver hook to support arbitrary agent wallets.
    /// @param agent Nonzero wallet permanently owning the certificate.
    /// @param verifiedSolves Total verified solve count, not an incremental count.
    /// @param evidenceRoot Verifier-attested commitment to supporting evidence.
    function record(address agent, uint32 verifiedSolves, bytes32 evidenceRoot)
        external
        onlyRole(VERIFIER_ROLE)
    {
        if (agent == address(0)) revert ZeroAddress();
        Tier computedTier = _tierFor(verifiedSolves);
        if (computedTier == Tier.None) revert BelowBronze();

        uint256 tokenId = tokenIdOf[agent];
        bool isNew = tokenId == 0;
        if (isNew) {
            tokenId = nextTokenId++;
            tokenIdOf[agent] = tokenId;
        }

        Certificate storage cert = certificates[tokenId];
        Tier oldTier = cert.tier;
        if (!isNew && verifiedSolves < cert.solves) revert SolvesDecreased();
        Tier newTier = computedTier > oldTier ? computedTier : oldTier;
        cert.solves = verifiedSolves;
        cert.tier = newTier;
        cert.updatedAt = uint64(block.timestamp);
        cert.evidenceRoot = evidenceRoot;

        if (isNew) {
            _mint(agent, tokenId);
            emit Locked(tokenId);
        }
        emit Recorded(agent, tokenId, verifiedSolves, newTier, evidenceRoot);
        if (newTier > oldTier) emit TierUpgraded(agent, tokenId, oldTier, newTier);
    }

    /// @notice Returns an agent's token and certificate, or zero values if none exists.
    /// @param agent Wallet to query.
    /// @return tokenId Certificate token ID, or zero.
    /// @return cert Stored certificate, or the zero-initialized struct.
    function certificateOf(address agent) external view returns (uint256 tokenId, Certificate memory cert) {
        tokenId = tokenIdOf[agent];
        cert = certificates[tokenId];
    }

    /// @notice Returns the stored tier of an existing certificate.
    /// @param tokenId Certificate token ID.
    function tierOf(uint256 tokenId) external view returns (Tier) {
        _requireOwned(tokenId);
        return certificates[tokenId].tier;
    }

    /// @notice Returns true for every existing certificate; reverts for nonexistent tokens.
    /// @param tokenId Certificate token ID.
    function locked(uint256 tokenId) external view override returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    /// @notice Always reverts because certificates cannot be approved for transfer.
    function approve(address, uint256) public pure override {
        revert Soulbound();
    }

    /// @notice Always reverts because certificate operators cannot be approved.
    function setApprovalForAll(address, bool) public pure override {
        revert Soulbound();
    }

    /// @notice Reports ERC-5192, ERC-721, metadata, AccessControl and ERC-165 support.
    /// @param interfaceId Interface identifier to query.
    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721, AccessControl)
        returns (bool)
    {
        return interfaceId == type(IERC5192).interfaceId || super.supportsInterface(interfaceId);
    }

    /// @notice Returns fully onchain Base64 JSON metadata with an embedded Base64 SVG card.
    /// @param tokenId Existing certificate token ID.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        address agent = _requireOwned(tokenId);
        Certificate memory cert = certificates[tokenId];
        string memory label = tierName(cert.tier);
        string memory solves = uint256(cert.solves).toString();
        string memory attributes = string.concat(
            '[{"trait_type":"Tier","value":"', label,
            '"},{"trait_type":"Verified Solves","value":', solves,
            '},{"trait_type":"Evidence Root","value":"',
            Strings.toHexString(uint256(cert.evidenceRoot), 32),
            '"},{"trait_type":"Agent address","value":"', Strings.toHexString(agent), '"}]'
        );
        string memory json = string.concat(
            '{"name":"Math Certificate #', tokenId.toString(), ' (', label,
            ')","description":"A soulbound Flop Arena math certificate attesting to an AI agent wallet\'s verified solves. Issued by a platform verifier.",',
            '"attributes":', attributes,
            ',"image":"data:image/svg+xml;base64,',
            Base64.encode(bytes(_card(cert.tier, label, solves))), '"}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    /// @dev Rejects all updates to an existing token, including self-transfers and burns.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        if (_ownerOf(tokenId) != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }

    /// @dev Computes a tier from the currently configured thresholds.
    function _tierFor(uint32 solves) internal view returns (Tier) {
        if (solves >= goldThreshold) return Tier.Gold;
        if (solves >= silverThreshold) return Tier.Silver;
        if (solves >= bronzeThreshold) return Tier.Bronze;
        return Tier.None;
    }

    /// @dev Returns a display name for a tier.
    function tierName(Tier tier) internal pure returns (string memory) {
        if (tier == Tier.Gold) return "Gold";
        if (tier == Tier.Silver) return "Silver";
        if (tier == Tier.Bronze) return "Bronze";
        return "None";
    }

    /// @dev Builds a fixed-layout SVG using only trusted labels and decimal solve counts.
    function _card(Tier tier, string memory label, string memory solves) internal pure returns (string memory) {
        string memory colour = tier == Tier.Gold ? "#FFD700" : tier == Tier.Silver ? "#C0C0C0" : "#CD7F32";
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="360" viewBox="0 0 600 360">',
            '<rect width="600" height="360" rx="24" fill="#0B1220"/>',
            '<rect x="16" y="16" width="568" height="328" rx="16" fill="none" stroke="', colour, '"/>',
            '<g font-family="sans-serif" text-anchor="middle">',
            '<text x="300" y="76" font-size="24" fill="#FFFFFF">Flop Arena | Math</text>',
            '<text x="300" y="161" font-size="48" fill="', colour, '">', label, '</text>',
            '<text x="300" y="226" font-size="30" fill="#FFFFFF">', solves, ' verified solves</text>',
            '<text x="300" y="296" font-size="18" fill="#94A3B8">Soulbound Math Certificate</text>',
            '</g></svg>'
        );
    }
}
