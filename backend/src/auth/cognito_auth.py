"""Amazon Cognito JWT claim reader and PostConfirmation profile trigger."""

import json
from botocore.exceptions import ClientError

from auth.permissions import SIGNUP_ROLES, STATUS_APPROVED, STATUS_PENDING
from common import get_users_table, is_conditional_check_failed, now_iso


def _parse_groups(raw_groups) -> set[str]:
    """Parse API Gateway HTTP API Cognito `cognito:groups` claim into a set of names."""
    if not raw_groups:
        return set()
    if isinstance(raw_groups, list):
        return {str(g).strip() for g in raw_groups if str(g).strip()}
    if isinstance(raw_groups, str):
        text = raw_groups.strip()
        if text.startswith("[") and text.endswith("]"):
            try:
                loaded = json.loads(text)
                if isinstance(loaded, list):
                    return {str(g).strip() for g in loaded if str(g).strip()}
            except json.JSONDecodeError:
                inner = text[1:-1].strip()
                if not inner:
                    return set()
                return {part.strip().strip("'\"") for part in inner.replace(",", " ").split() if part.strip()}
        return {part.strip() for part in text.split(",") if part.strip()}
    return set()


def extract_verified_claims(event: dict) -> dict | None:
    """Extract verified `sub` and Cognito admin group membership from API Gateway JWT authorizer."""
    claims = (
        event.get("requestContext", {})
        .get("authorizer", {})
        .get("jwt", {})
        .get("claims", {})
    )
    if not isinstance(claims, dict):
        return None
    sub = claims.get("sub")
    if not isinstance(sub, str) or not sub.strip():
        return None
    groups = _parse_groups(claims.get("cognito:groups"))
    return {
        "userId": sub.strip(),
        "email": str(claims.get("email", "")).strip().lower(),
        "isCognitoAdmin": "admin" in groups,
    }


def post_confirmation_trigger(event, context):
    """Cognito PostConfirmation trigger: create Users row with safe role & verified email."""
    if event.get("triggerSource") != "PostConfirmation_ConfirmSignUp":
        return event

    attrs = event.get("request", {}).get("userAttributes", {}) or {}
    sub = attrs.get("sub")
    email = str(attrs.get("email", "")).strip().lower()
    if not sub or not email:
        raise ValueError("Cognito user attributes must include sub and email.")

    name = str(attrs.get("name", "")).strip() or email.split("@", 1)[0]
    requested = str(attrs.get("custom:requestedRole", "volunteer")).strip().lower()
    role = requested if requested in SIGNUP_ROLES else "volunteer"

    ts = now_iso()
    user_item = {
        "userId": sub,
        "name": name,
        "email": email,
        "role": role,
        "status": STATUS_PENDING if role == "shelter" else STATUS_APPROVED,
        "createdAt": ts,
        "lastUpdated": ts,
    }
    if role == "shelter":
        org_name = str(attrs.get("custom:organizationName", "")).strip() or name
        user_item["organizationName"] = org_name

    try:
        get_users_table().put_item(
            Item=user_item,
            ConditionExpression="attribute_not_exists(userId)",
        )
    except ClientError as exc:
        if not is_conditional_check_failed(exc):
            raise
    return event
