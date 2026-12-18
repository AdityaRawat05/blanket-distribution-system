"""Authentication middleware producing one verified identity object across providers."""

import os

from auth.permissions import (
    INACTIVE_STATUSES,
    ROLE_ADMIN,
    STATUS_APPROVED,
    STATUS_PENDING,
)
from common import (
    error_response,
    get_header,
    get_users_table,
    json_response,
    now_iso,
    sanitize_user,
)


def get_auth_mode() -> str:
    """Return configured backend auth mode ('local' or 'cognito')."""
    return os.environ.get("AUTH_MODE", "cognito").strip().lower()


def _extract_bearer_token(event: dict) -> str | None:
    auth_header = get_header(event, "authorization")
    if not auth_header:
        return None
    parts = auth_header.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        return None
    return parts[1].strip()


def require_authenticated_user(event: dict) -> tuple[dict | None, dict | None, dict | None]:
    """Verify caller identity and load active user profile (allows pending and approved).

    Returns (identity, profile, error_resp).
    """
    mode = get_auth_mode()

    if mode == "local":
        # Lazy-import local_auth only in local mode so production never loads it.
        from auth import local_auth

        token = _extract_bearer_token(event)
        if not token:
            return None, None, error_response(401, "Authentication required.")
        verified = local_auth.verify_local_token(token)
        if not verified:
            return None, None, error_response(401, "Invalid or expired session. Please log in again.")
        user_id = verified["userId"]
        is_cognito_admin = False
    elif mode == "cognito":
        from auth import cognito_auth

        verified = cognito_auth.extract_verified_claims(event)
        if not verified:
            return None, None, error_response(401, "Authentication required.")
        user_id = verified["userId"]
        is_cognito_admin = verified["isCognitoAdmin"]
    else:
        return None, None, error_response(500, "Invalid server AUTH_MODE configuration.")

    profile = get_users_table().get_item(Key={"userId": user_id}).get("Item")

    if is_cognito_admin:
        # In Cognito mode, the 'admin' User Pool group grants admin role cleanly.
        if not profile:
            ts = now_iso()
            profile = {
                "userId": user_id,
                "name": "Admin",
                "email": verified.get("email", ""),
                "role": ROLE_ADMIN,
                "status": STATUS_APPROVED,
                "createdAt": ts,
                "lastUpdated": ts,
            }
        else:
            profile = dict(profile)
            profile["role"] = ROLE_ADMIN
            profile["status"] = STATUS_APPROVED

    if not profile:
        return None, None, error_response(401, "Account profile not found.")

    status = profile.get("status")
    if status in INACTIVE_STATUSES:
        return None, None, error_response(403, f"Your account has been {status}.")

    identity = {
        "userId": profile["userId"],
        "role": profile.get("role"),
        "status": status,
    }
    return identity, profile, None


def require_approved_user(
    event: dict, allowed_roles: tuple[str, ...] | None = None
) -> tuple[dict | None, dict | None, dict | None]:
    """Verify caller is authenticated, approved, and holds one of `allowed_roles`."""
    identity, profile, err = require_authenticated_user(event)
    if err:
        return None, None, err

    if identity["status"] == STATUS_PENDING:
        return None, None, error_response(403, "Your account is waiting for admin approval.")

    if identity["status"] != STATUS_APPROVED:
        return None, None, error_response(403, "Your account is not active.")

    if allowed_roles and identity["role"] not in allowed_roles:
        return None, None, error_response(403, "You do not have permission to perform this action.")

    return identity, profile, None


def get_me(event, context):
    """Return the signed-in user's sanitized profile (works for pending and approved users)."""
    _, profile, err = require_authenticated_user(event)
    if err:
        return err
    return json_response(200, {"user": sanitize_user(profile)})
