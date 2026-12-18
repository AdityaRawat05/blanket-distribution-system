"""Role definitions, ownership helpers, and field-trimming rules."""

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


def is_admin(identity: dict) -> bool:
    """Return True if the verified identity is an admin."""
    return identity.get("role") == ROLE_ADMIN


def trim_bundle_for_viewer(bundle: dict, identity: dict) -> dict:
    """Hide volunteerId and donorId from users who do not own them (unless admin)."""
    trimmed = dict(bundle)
    if is_admin(identity):
        return trimmed

    uid = identity.get("userId")
    if trimmed.get("donorId") and trimmed.get("donorId") != uid:
        trimmed.pop("donorId", None)
    if trimmed.get("volunteerId") and trimmed.get("volunteerId") != uid:
        trimmed.pop("volunteerId", None)
    return trimmed
