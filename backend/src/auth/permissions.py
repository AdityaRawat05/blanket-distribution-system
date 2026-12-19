"""Role definitions, ownership helpers, and bundle field-sanitization rules."""

from common import MAX_HANDOVER_ATTEMPTS, now_iso

ROLE_DONOR = "donor"
ROLE_VOLUNTEER = "volunteer"
ROLE_SHELTER = "shelter"
ROLE_ADMIN = "admin"

ALL_ROLES = (ROLE_DONOR, ROLE_VOLUNTEER, ROLE_SHELTER, ROLE_ADMIN)
SIGNUP_ROLES = (ROLE_DONOR, ROLE_VOLUNTEER, ROLE_SHELTER)

STATUS_PENDING = "pending"
STATUS_APPROVED = "approved"
STATUS_REJECTED = "rejected"
STATUS_SUSPENDED = "suspended"
INACTIVE_STATUSES = (STATUS_REJECTED, STATUS_SUSPENDED)

INTERNAL_HANDOVER_FIELDS = (
    "handoverCodeHash",
    "handoverCodeExpiresAt",
    "handoverAttempts",
    "handoverCodeIssuedAt",
    "adminOverrideBy",
)

INTERNAL_PROOF_FIELDS = (
    "pendingProofKey",
    "pendingProofContentType",
    "pendingProofIssuedAt",
    "pendingProofExpiresAt",
    "proofPhotoKey",
    "proofLat",
    "proofLng",
    "proofAccuracyM",
)


def is_admin(identity: dict) -> bool:
    """Return True if the verified identity is an admin."""
    return identity.get("role") == ROLE_ADMIN


def trim_bundle_for_viewer(
    bundle: dict,
    identity: dict,
    owned_request_ids: set[str] | None = None,
) -> dict:
    """Sanitize internal handover/proof fields and trim IDs/metadata by caller role.

    - Never expose raw handover secrets, S3 proofPhotoKey, coordinates, or pending* keys.
    - Owning volunteer, owning shelter, and admin receive handover flags plus `hasProof`,
      `proofLocationStatus`, and `proofAt`. Coordinates and photo URL come only from GET /proof.
    - Only admin sees `adminOverrideReason`.
    """
    sanitized = dict(bundle)
    raw_hash = sanitized.get("handoverCodeHash")
    raw_exp = sanitized.get("handoverCodeExpiresAt")
    raw_attempts = int(sanitized.get("handoverAttempts", 0) or 0)
    has_proof = bool(sanitized.get("proofPhotoKey"))

    for field in INTERNAL_HANDOVER_FIELDS:
        sanitized.pop(field, None)
    for field in INTERNAL_PROOF_FIELDS:
        sanitized.pop(field, None)

    uid = identity.get("userId")
    admin_viewer = is_admin(identity)
    is_owning_volunteer = bool(sanitized.get("volunteerId") and sanitized.get("volunteerId") == uid)
    is_owning_shelter = bool(
        owned_request_ids is not None
        and sanitized.get("assignedRequestId")
        and sanitized.get("assignedRequestId") in owned_request_ids
    )
    can_see_handover_meta = admin_viewer or is_owning_volunteer or is_owning_shelter

    if not admin_viewer:
        sanitized.pop("adminOverrideReason", None)
        if sanitized.get("donorId") and sanitized.get("donorId") != uid:
            sanitized.pop("donorId", None)
        if sanitized.get("volunteerId") and sanitized.get("volunteerId") != uid:
            sanitized.pop("volunteerId", None)

    if can_see_handover_meta:
        sanitized["hasProof"] = has_proof
    else:
        sanitized.pop("hasProof", None)
        sanitized.pop("proofLocationStatus", None)
        sanitized.pop("proofAt", None)

    if can_see_handover_meta and sanitized.get("status") == "claimed":
        now_ts = now_iso()
        attempts_left = max(0, MAX_HANDOVER_ATTEMPTS - raw_attempts)
        has_active = bool(
            raw_hash and raw_exp and raw_exp > now_ts and attempts_left > 0
        )
        sanitized["hasActiveCode"] = has_active
        sanitized["attemptsRemaining"] = attempts_left if raw_hash else MAX_HANDOVER_ATTEMPTS

    return sanitized
