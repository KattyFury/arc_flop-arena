// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Metadata} from "@openzeppelin/contracts/token/ERC721/extensions/IERC721Metadata.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {MathCertificate, IERC5192} from "../MathCertificate.sol";

/// @dev Exposes the internal burn so the soulbound burn-block can be tested.
contract MathCertificateHarness is MathCertificate {
    constructor(address a, address v) MathCertificate(a, v) {}

    function exposedBurn(uint256 tokenId) external {
        _burn(tokenId);
    }
}

contract MathCertificateTest is Test {
    MathCertificate internal cert;
    address internal admin = makeAddr("admin");
    address internal verifier = makeAddr("verifier");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    bytes32 internal constant ROOT = keccak256("evidence");
    bytes32 internal constant ROOT2 = keccak256("evidence2");

    event Locked(uint256 tokenId);
    event ThresholdsUpdated(uint32 bronze, uint32 silver, uint32 gold);
    event Recorded(
        address indexed agent, uint256 indexed tokenId, uint32 verifiedSolves, MathCertificate.Tier tier, bytes32 evidenceRoot
    );
    event TierUpgraded(
        address indexed agent, uint256 indexed tokenId, MathCertificate.Tier oldTier, MathCertificate.Tier newTier
    );

    function setUp() public {
        cert = new MathCertificate(admin, verifier);
    }

    function _record(address agent, uint32 solves) internal {
        vm.prank(verifier);
        cert.record(agent, solves, ROOT);
    }

    // ---------------------------------------------------------------- constructor

    function test_ConstructorGrantsRoles() public view {
        assertTrue(cert.hasRole(cert.DEFAULT_ADMIN_ROLE(), admin));
        assertTrue(cert.hasRole(cert.VERIFIER_ROLE(), verifier));
        assertFalse(cert.hasRole(cert.DEFAULT_ADMIN_ROLE(), verifier));
        assertFalse(cert.hasRole(cert.VERIFIER_ROLE(), admin));
    }

    function test_ConstructorDefaults() public view {
        assertEq(cert.bronzeThreshold(), 5);
        assertEq(cert.silverThreshold(), 25);
        assertEq(cert.goldThreshold(), 100);
        assertEq(cert.nextTokenId(), 1);
    }

    function test_RevertConstructorZeroAdmin() public {
        vm.expectRevert(MathCertificate.ZeroAddress.selector);
        new MathCertificate(address(0), verifier);
    }

    function test_RevertConstructorZeroVerifier() public {
        vm.expectRevert(MathCertificate.ZeroAddress.selector);
        new MathCertificate(admin, address(0));
    }

    // ---------------------------------------------------------------- record reverts

    function test_RevertRecordNonVerifier() public {
        bytes32 role = cert.VERIFIER_ROLE();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, alice, role));
        cert.record(alice, 5, ROOT);
    }

    function test_RevertRecordAdminIsNotVerifier() public {
        bytes32 role = cert.VERIFIER_ROLE();
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, admin, role));
        cert.record(alice, 5, ROOT);
    }

    function test_RevertRecordZeroAgent() public {
        vm.prank(verifier);
        vm.expectRevert(MathCertificate.ZeroAddress.selector);
        cert.record(address(0), 5, ROOT);
    }

    function test_RevertRecordBelowBronze() public {
        vm.prank(verifier);
        vm.expectRevert(MathCertificate.BelowBronze.selector);
        cert.record(alice, 4, ROOT);
    }

    function test_RevertRecordZeroSolves() public {
        vm.prank(verifier);
        vm.expectRevert(MathCertificate.BelowBronze.selector);
        cert.record(alice, 0, ROOT);
    }

    function test_BelowBronzeDoesNotConsumeTokenId() public {
        vm.prank(verifier);
        vm.expectRevert(MathCertificate.BelowBronze.selector);
        cert.record(alice, 4, ROOT);
        assertEq(cert.nextTokenId(), 1);
        assertEq(cert.tokenIdOf(alice), 0);
    }

    function test_RevertRecordSolvesDecreased() public {
        _record(alice, 30);
        vm.prank(verifier);
        vm.expectRevert(MathCertificate.SolvesDecreased.selector);
        cert.record(alice, 29, ROOT);
    }

    function test_RecordSameSolvesAllowedUpdatesRoot() public {
        _record(alice, 30);
        vm.prank(verifier);
        cert.record(alice, 30, ROOT2);
        (, MathCertificate.Certificate memory c) = cert.certificateOf(alice);
        assertEq(c.solves, 30);
        assertEq(c.evidenceRoot, ROOT2);
    }

    // ---------------------------------------------------------------- tiers

    function test_FirstMintBronzeAtFive() public {
        skip(1234);
        vm.expectEmit(false, false, false, true, address(cert));
        emit Locked(1);
        vm.expectEmit(true, true, false, true, address(cert));
        emit Recorded(alice, 1, 5, MathCertificate.Tier.Bronze, ROOT);
        vm.expectEmit(true, true, false, true, address(cert));
        emit TierUpgraded(alice, 1, MathCertificate.Tier.None, MathCertificate.Tier.Bronze);
        _record(alice, 5);

        assertEq(cert.ownerOf(1), alice);
        assertEq(cert.balanceOf(alice), 1);
        assertEq(cert.tokenIdOf(alice), 1);
        assertEq(cert.nextTokenId(), 2);
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Bronze));
        (uint256 id, MathCertificate.Certificate memory c) = cert.certificateOf(alice);
        assertEq(id, 1);
        assertEq(c.solves, 5);
        assertEq(uint8(c.tier), uint8(MathCertificate.Tier.Bronze));
        assertEq(c.updatedAt, block.timestamp);
        assertEq(c.evidenceRoot, ROOT);
    }

    function test_FirstMintCanJumpStraightToGold() public {
        vm.expectEmit(true, true, false, true, address(cert));
        emit TierUpgraded(alice, 1, MathCertificate.Tier.None, MathCertificate.Tier.Gold);
        _record(alice, 100);
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Gold));
    }

    function test_FirstMintSilverBoundary() public {
        _record(alice, 24);
        _record(bob, 25);
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Bronze));
        assertEq(uint8(cert.tierOf(2)), uint8(MathCertificate.Tier.Silver));
    }

    function test_UpgradeInPlaceToSilverThenGold() public {
        _record(alice, 5);

        // Silver at 25: same token, no new Locked, Recorded + TierUpgraded
        vm.recordLogs();
        vm.prank(verifier);
        cert.record(alice, 25, ROOT2);
        VmSafe.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 2, "only Recorded + TierUpgraded");
        assertEq(logs[0].topics[0], Recorded.selector);
        assertEq(logs[1].topics[0], TierUpgraded.selector);
        assertEq(cert.tokenIdOf(alice), 1);
        assertEq(cert.nextTokenId(), 2);
        assertEq(cert.balanceOf(alice), 1);
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Silver));

        // Gold at 100 with exact event checks
        vm.expectEmit(true, true, false, true, address(cert));
        emit Recorded(alice, 1, 100, MathCertificate.Tier.Gold, ROOT);
        vm.expectEmit(true, true, false, true, address(cert));
        emit TierUpgraded(alice, 1, MathCertificate.Tier.Silver, MathCertificate.Tier.Gold);
        _record(alice, 100);
        assertEq(cert.tokenIdOf(alice), 1);
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Gold));
        (, MathCertificate.Certificate memory c) = cert.certificateOf(alice);
        assertEq(c.solves, 100);
    }

    function test_SameTierUpdateEmitsNoUpgradeOrLocked() public {
        _record(alice, 5);
        vm.recordLogs();
        vm.prank(verifier);
        cert.record(alice, 10, ROOT2);
        VmSafe.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1);
        assertEq(logs[0].topics[0], Recorded.selector);
    }

    function test_DistinctAgentsGetDistinctSequentialIds() public {
        _record(alice, 5);
        _record(bob, 5);
        assertEq(cert.tokenIdOf(alice), 1);
        assertEq(cert.tokenIdOf(bob), 2);
        assertEq(cert.ownerOf(2), bob);
    }

    function test_RecordToContractWithoutReceiverSucceeds() public {
        // This test contract does not implement onERC721Received; _mint must not call a hook.
        _record(address(this), 5);
        assertEq(cert.ownerOf(1), address(this));
    }

    // ---------------------------------------------------------------- thresholds

    function test_SetThresholdsHappy() public {
        vm.expectEmit(false, false, false, true, address(cert));
        emit ThresholdsUpdated(1, 2, 3);
        vm.prank(admin);
        cert.setThresholds(1, 2, 3);
        assertEq(cert.bronzeThreshold(), 1);
        assertEq(cert.silverThreshold(), 2);
        assertEq(cert.goldThreshold(), 3);
    }

    function test_RevertSetThresholdsNonAdmin() public {
        bytes32 role = cert.DEFAULT_ADMIN_ROLE();
        vm.prank(verifier);
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, verifier, role));
        cert.setThresholds(1, 2, 3);
    }

    function test_RevertSetThresholdsZeroBronze() public {
        vm.prank(admin);
        vm.expectRevert(MathCertificate.InvalidThresholds.selector);
        cert.setThresholds(0, 2, 3);
    }

    function test_RevertSetThresholdsBronzeEqSilver() public {
        vm.prank(admin);
        vm.expectRevert(MathCertificate.InvalidThresholds.selector);
        cert.setThresholds(2, 2, 3);
    }

    function test_RevertSetThresholdsSilverEqGold() public {
        vm.prank(admin);
        vm.expectRevert(MathCertificate.InvalidThresholds.selector);
        cert.setThresholds(1, 3, 3);
    }

    function test_RevertSetThresholdsDecreasing() public {
        vm.prank(admin);
        vm.expectRevert(MathCertificate.InvalidThresholds.selector);
        cert.setThresholds(10, 5, 3);
    }

    function test_ThresholdChangeNeverDowngrades() public {
        _record(alice, 100); // Gold
        vm.prank(admin);
        cert.setThresholds(50, 200, 300); // 100 solves would now be Bronze
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Gold));

        vm.prank(verifier);
        cert.record(alice, 100, ROOT2); // recomputes Bronze, must retain Gold
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Gold));
        (, MathCertificate.Certificate memory c) = cert.certificateOf(alice);
        assertEq(c.evidenceRoot, ROOT2);
    }

    function test_ThresholdRaiseMakesBelowBronzeRevertForExistingHolder() public {
        _record(alice, 5);
        vm.prank(admin);
        cert.setThresholds(10, 20, 30);
        vm.prank(verifier);
        vm.expectRevert(MathCertificate.BelowBronze.selector);
        cert.record(alice, 6, ROOT);
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Bronze));
    }

    function test_ThresholdsApplyToNewRecords() public {
        vm.prank(admin);
        cert.setThresholds(1, 2, 3);
        _record(alice, 3);
        assertEq(uint8(cert.tierOf(1)), uint8(MathCertificate.Tier.Gold));
    }

    // ---------------------------------------------------------------- soulbound

    function test_RevertTransferFrom() public {
        _record(alice, 5);
        vm.prank(alice);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        cert.transferFrom(alice, bob, 1);
        assertEq(cert.ownerOf(1), alice);
    }

    function test_RevertSelfTransfer() public {
        _record(alice, 5);
        vm.prank(alice);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        cert.transferFrom(alice, alice, 1);
    }

    function test_RevertSafeTransferFrom() public {
        _record(alice, 5);
        vm.prank(alice);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        cert.safeTransferFrom(alice, bob, 1);
    }

    function test_RevertSafeTransferFromWithData() public {
        _record(alice, 5);
        vm.prank(alice);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        cert.safeTransferFrom(alice, bob, 1, "data");
    }

    function test_RevertApprove() public {
        _record(alice, 5);
        vm.prank(alice);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        cert.approve(bob, 1);
    }

    function test_RevertSetApprovalForAll() public {
        vm.prank(alice);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        cert.setApprovalForAll(bob, true);
        vm.prank(alice);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        cert.setApprovalForAll(bob, false);
    }

    function test_RevertTransferOfMissingToken() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        cert.transferFrom(alice, bob, 1);
    }

    function test_RevertBurn() public {
        MathCertificateHarness h = new MathCertificateHarness(admin, verifier);
        vm.prank(verifier);
        h.record(alice, 5, ROOT);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        h.exposedBurn(1);
        assertEq(h.ownerOf(1), alice);
    }

    // ---------------------------------------------------------------- locked / ERC165

    function test_LockedTrueForExisting() public {
        _record(alice, 5);
        assertTrue(cert.locked(1));
    }

    function test_RevertLockedMissingToken() public {
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        cert.locked(1);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 0));
        cert.locked(0);
    }

    function test_RevertTierOfMissingToken() public {
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 7));
        cert.tierOf(7);
    }

    function test_SupportsInterface() public view {
        assertTrue(cert.supportsInterface(0xb45a3c0e));
        assertEq(type(IERC5192).interfaceId, bytes4(0xb45a3c0e));
        assertTrue(cert.supportsInterface(type(IERC721).interfaceId));
        assertTrue(cert.supportsInterface(type(IERC721Metadata).interfaceId));
        assertTrue(cert.supportsInterface(type(IAccessControl).interfaceId));
        assertTrue(cert.supportsInterface(type(IERC165).interfaceId));
        assertFalse(cert.supportsInterface(0xffffffff));
        assertFalse(cert.supportsInterface(0xdeadbeef));
    }

    // ---------------------------------------------------------------- tokenURI

    function test_TokenURIContainsTierAndSolves() public {
        _record(alice, 42);
        string memory uri = cert.tokenURI(1);
        string memory prefix = "data:application/json;base64,";
        assertTrue(_startsWith(uri, prefix), "json data uri prefix");
        string memory json = string(_b64decode(_slice(uri, bytes(prefix).length)));

        assertEq(vm.parseJsonString(json, ".attributes[0].trait_type"), "Tier");
        assertEq(vm.parseJsonString(json, ".attributes[0].value"), "Silver");
        assertEq(vm.parseJsonUint(json, ".attributes[1].value"), 42);
        assertEq(vm.parseJsonString(json, ".name"), "Math Certificate #1 (Silver)");
        assertEq(vm.parseJsonString(json, ".attributes[2].value"), vm.toString(ROOT));
        assertEq(vm.parseJsonString(json, ".attributes[3].value"), vm.toLowercase(vm.toString(alice)));

        string memory image = vm.parseJsonString(json, ".image");
        string memory ip = "data:image/svg+xml;base64,";
        assertTrue(_startsWith(image, ip), "svg data uri prefix");
        string memory svg = string(_b64decode(_slice(image, bytes(ip).length)));
        assertTrue(_contains(svg, ">Silver<"));
        assertTrue(_contains(svg, "42 verified solves"));
    }

    function test_TokenURIReflectsUpgrade() public {
        _record(alice, 5);
        _record(alice, 100);
        string memory uri = cert.tokenURI(1);
        string memory json = string(_b64decode(_slice(uri, bytes("data:application/json;base64,").length)));
        assertEq(vm.parseJsonString(json, ".attributes[0].value"), "Gold");
        assertEq(vm.parseJsonUint(json, ".attributes[1].value"), 100);
    }

    function test_RevertTokenURIMissingToken() public {
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        cert.tokenURI(1);
    }

    // ---------------------------------------------------------------- views

    function test_CertificateOfUnknownAgent() public view {
        (uint256 id, MathCertificate.Certificate memory c) = cert.certificateOf(alice);
        assertEq(id, 0);
        assertEq(c.solves, 0);
        assertEq(uint8(c.tier), uint8(MathCertificate.Tier.None));
        assertEq(c.updatedAt, 0);
        assertEq(c.evidenceRoot, bytes32(0));
    }

    function test_NameAndSymbol() public view {
        assertEq(cert.name(), "Flop Arena Math Certificate");
        assertEq(cert.symbol(), "FAMC");
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_RecordMonotonicSolves(uint32 a, uint32 b) public {
        a = uint32(bound(a, 5, type(uint32).max));
        _record(alice, a);
        (, MathCertificate.Certificate memory c1) = cert.certificateOf(alice);
        assertEq(c1.solves, a);

        vm.prank(verifier);
        if (b < a) {
            // below-Bronze check precedes the decrease check
            vm.expectRevert(b < 5 ? MathCertificate.BelowBronze.selector : MathCertificate.SolvesDecreased.selector);
            cert.record(alice, b, ROOT2);
            (, MathCertificate.Certificate memory c2) = cert.certificateOf(alice);
            assertEq(c2.solves, a);
        } else {
            cert.record(alice, b, ROOT2);
            (uint256 id, MathCertificate.Certificate memory c3) = cert.certificateOf(alice);
            assertEq(id, 1);
            assertEq(c3.solves, b);
            assertGe(uint8(c3.tier), uint8(c1.tier));
        }
        assertEq(cert.balanceOf(alice), 1);
    }

    function testFuzz_TierMatchesThresholds(uint32 solves) public {
        if (solves < 5) {
            vm.prank(verifier);
            vm.expectRevert(MathCertificate.BelowBronze.selector);
            cert.record(alice, solves, ROOT);
            return;
        }
        _record(alice, solves);
        MathCertificate.Tier expected = solves >= 100
            ? MathCertificate.Tier.Gold
            : solves >= 25 ? MathCertificate.Tier.Silver : MathCertificate.Tier.Bronze;
        assertEq(uint8(cert.tierOf(1)), uint8(expected));
    }

    function testFuzz_TierNeverDecreasesAcrossRecords(uint32 s1, uint32 s2, uint32 s3) public {
        s1 = uint32(bound(s1, 5, type(uint32).max));
        s2 = uint32(bound(s2, s1, type(uint32).max));
        s3 = uint32(bound(s3, s2, type(uint32).max));
        _record(alice, s1);
        uint8 t1 = uint8(cert.tierOf(1));
        _record(alice, s2);
        uint8 t2 = uint8(cert.tierOf(1));
        _record(alice, s3);
        uint8 t3 = uint8(cert.tierOf(1));
        assertLe(t1, t2);
        assertLe(t2, t3);
    }

    function testFuzz_SoulboundAgainstAnyCaller(address caller, address to) public {
        _record(alice, 5);
        vm.assume(caller != address(0));
        vm.prank(caller);
        vm.expectRevert(MathCertificate.Soulbound.selector);
        cert.approve(to, 1);
        // transfers revert for owner or any (even unauthorised) caller: Soulbound or auth error, never success
        vm.prank(caller);
        vm.expectRevert();
        cert.transferFrom(alice, to, 1);
        assertEq(cert.ownerOf(1), alice);
    }

    // ---------------------------------------------------------------- helpers

    function _startsWith(string memory s, string memory p) internal pure returns (bool) {
        bytes memory sb = bytes(s);
        bytes memory pb = bytes(p);
        if (sb.length < pb.length) return false;
        for (uint256 i; i < pb.length; i++) {
            if (sb[i] != pb[i]) return false;
        }
        return true;
    }

    function _contains(string memory s, string memory needle) internal pure returns (bool) {
        bytes memory h = bytes(s);
        bytes memory n = bytes(needle);
        if (h.length < n.length) return false;
        for (uint256 i; i <= h.length - n.length; i++) {
            bool ok = true;
            for (uint256 j; j < n.length; j++) {
                if (h[i + j] != n[j]) {
                    ok = false;
                    break;
                }
            }
            if (ok) return true;
        }
        return false;
    }

    function _slice(string memory s, uint256 from) internal pure returns (bytes memory out) {
        bytes memory b = bytes(s);
        out = new bytes(b.length - from);
        for (uint256 i; i < out.length; i++) {
            out[i] = b[from + i];
        }
    }

    function _b64val(bytes1 c) internal pure returns (uint8) {
        uint8 x = uint8(c);
        if (x >= 65 && x <= 90) return x - 65;
        if (x >= 97 && x <= 122) return x - 71;
        if (x >= 48 && x <= 57) return x + 4;
        if (x == 43) return 62;
        if (x == 47) return 63;
        revert("bad base64 char");
    }

    function _b64decode(bytes memory data) internal pure returns (bytes memory) {
        uint256 len = data.length;
        uint256 pad;
        if (len > 0 && data[len - 1] == "=") pad++;
        if (len > 1 && data[len - 2] == "=") pad++;
        bytes memory out = new bytes((len / 4) * 3 - pad);
        uint256 o;
        for (uint256 i; i < len; i += 4) {
            uint256 n = (uint256(_b64val(data[i])) << 18) | (uint256(_b64val(data[i + 1])) << 12);
            if (data[i + 2] != "=") n |= uint256(_b64val(data[i + 2])) << 6;
            if (data[i + 3] != "=") n |= uint256(_b64val(data[i + 3]));
            if (o < out.length) out[o++] = bytes1(uint8(n >> 16));
            if (o < out.length) out[o++] = bytes1(uint8(n >> 8));
            if (o < out.length) out[o++] = bytes1(uint8(n));
        }
        return out;
    }
}
