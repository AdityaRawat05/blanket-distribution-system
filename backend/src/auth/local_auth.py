"""Development-only local authentication provider (used ONLY when AUTH_MODE=local).

Never loaded or deployed in production Cognito mode.
"""

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import uuid
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from auth.permissions import SIGNUP_ROLES, STATUS_APPROVED, STATUS_PENDING, INACTIVE_STATUSES
from common import (
    error_response,
    get_users_table,
    is_conditional_check_failed,
    json_response,
    now_iso,
    parse_json_body,
    require_non_empty_str,
    sanitize_user,
)

TOKEN_TTL_SECONDS = 24 * 60 * 60


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + padding)


def _get_signing_secret() -> bytes:
    secret = os.environ.get("LOCAL_JWT_SECRET", "").strip()
    if not secret:
        raise RuntimeError("LOCAL_JWT_SECRET must be set in local auth mode.")
    return secret.encode("utf-8")


def hash_password(password: str) -> str:
    """Hash a password using scrypt and a random 16-byte salt."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against a stored scrypt hash."""
    try:
        scheme, salt_hex, hash_hex = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except ValueError:
        return False
    candidate = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return hmac.compare_digest(candidate, expected)


def issue_local_token(user_id: str) -> str:
    """Issue a short-lived HMAC-SHA256 signed development token."""
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    now = int(time.time())
    payload = _b64url_encode(
        json.dumps({"sub": user_id, "iat": now, "exp": now + TOKEN_TTL_SECONDS}).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(_get_signing_secret(), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64url_encode(sig)}"


def verify_local_token(token: str) -> dict | None:
    """Verify signature and expiry of a local dev token. Returns {'userId': sub} or None."""
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(_get_signing_secret(), signing_input, hashlib.sha256).digest()
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        sub = payload.get("sub")
        exp = payload.get("exp")
        if not isinstance(sub, str) or not sub or not isinstance(exp, (int, float)):
            return None
        if int(time.time()) >= exp:
            return None
        return {"userId": sub}
    except Exception:
        return None


def _find_user_by_email(email: str) -> dict | None:
    res = get_users_table().query(
        IndexName="EmailIndex",
        KeyConditionExpression=Key("email").eq(email),
        Limit=1,
    )
    items = res.get("Items", [])
    return items[0] if items else None


def signup(event, context):
    """Register a new donor, volunteer, or shelter in local dev mode."""
    data, err = parse_json_body(event)
    if err:
        return err

    name, err = require_non_empty_str(data, "name", "Name")
    if err:
        return err

    raw_email, err = require_non_empty_str(data, "email", "Email")
    if err:
        return err
    email = raw_email.lower()
    if "@" not in email or "." not in email.split("@", 1)[-1]:
        return error_response(400, "Please enter a valid email address.")

    password = data.get("password")
    if not isinstance(password, str) or len(password) < 6:
        return error_response(400, "Password must be at least 6 characters.")

    raw_role = data.get("requestedRole", "")
    if not isinstance(raw_role, str) or raw_role.strip().lower() not in SIGNUP_ROLES:
        return error_response(
            400,
            "Requested role must be 'donor', 'volunteer', or 'shelter'.",
        )
    role = raw_role.strip().lower()

    org_name = None
    if role == "shelter":
        org_name, err = require_non_empty_str(data, "organizationName", "Shelter organization name")
        if err:
            return err

    if _find_user_by_email(email):
        return error_response(409, "An account with this email already exists.")

    ts = now_iso()
    user_item = {
        "userId": f"loc-{uuid.uuid4()}",
        "name": name,
        "email": email,
        "role": role,
        "status": STATUS_PENDING if role == "shelter" else STATUS_APPROVED,
        "passwordHash": hash_password(password),
        "createdAt": ts,
        "lastUpdated": ts,
    }
    if org_name:
        user_item["organizationName"] = org_name

    try:
        get_users_table().put_item(
            Item=user_item,
            ConditionExpression="attribute_not_exists(userId)",
        )
        token = issue_local_token(user_item["userId"])
        return json_response(201, {"token": token, "user": sanitize_user(user_item)})
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            return error_response(409, "Could not create account. Please try again.")
        print(f"local signup error: {exc}")
        return error_response(500, "Could not complete signup.")


def login(event, context):
    """Authenticate an email + password against the local Users table."""
    data, err = parse_json_body(event)
    if err:
        return err

    raw_email, err = require_non_empty_str(data, "email", "Email")
    if err:
        return err
    email = raw_email.lower()

    password = data.get("password")
    if not isinstance(password, str) or not password:
        return error_response(400, "Password is required.")

    user = _find_user_by_email(email)
    if not user or not verify_password(password, user.get("passwordHash", "")):
        return error_response(401, "Invalid email or password.")

    if user.get("status") in INACTIVE_STATUSES:
        return error_response(403, f"Your account is {user.get('status')}.")

    token = issue_local_token(user["userId"])
    return json_response(200, {"token": token, "user": sanitize_user(user)})


def logout(event, context):
    """Acknowledge logout in local dev mode (client clears stored dev token)."""
    return json_response(200, {"message": "Logged out."})
