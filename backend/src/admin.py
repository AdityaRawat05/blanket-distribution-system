"""Admin-only handlers: account approval/rejection and manual bundle allocation."""

from botocore.exceptions import ClientError

from auth.auth_middleware import require_approved_user
from auth.permissions import (
    ROLE_ADMIN,
    ROLE_VOLUNTEER,
    STATUS_APPROVED,
    STATUS_REJECTED,
)
from claims import execute_atomic_claim
from common import (
    error_response,
    get_bundles_table,
    get_path_param,
    get_requests_table,
    get_users_table,
    is_conditional_check_failed,
    json_response,
    now_iso,
    parse_json_body,
    parse_whole_int,
    require_non_empty_str,
    sanitize_user,
    scan_all,
)

ADMIN_ALLOWED_STATUSES = (STATUS_APPROVED, STATUS_REJECTED)


def list_users(event, context):
    """Admin-only: list all user profiles with passwordHash stripped."""
    _, _, err = require_approved_user(event, (ROLE_ADMIN,))
    if err:
        return err

    try:
        users = [sanitize_user(u) for u in scan_all(get_users_table())]
        return json_response(200, {"users": users})
    except Exception as exc:
        print(f"list_users error: {exc}")
        return error_response(500, "Could not load users.")


def update_user_status(event, context):
    """Admin-only: approve or reject another user's account (status only, no role changes)."""
    identity, _, err = require_approved_user(event, (ROLE_ADMIN,))
    if err:
        return err

    target_user_id = get_path_param(event, "userId")
    if not target_user_id:
        return error_response(400, "User ID is required.")

    if target_user_id == identity["userId"]:
        return error_response(400, "You cannot change your own account status.")

    data, err = parse_json_body(event)
    if err:
        return err

    extra_keys = set(data.keys()) - {"status"}
    if extra_keys:
        return error_response(400, "Only account status may be updated.")

    raw_status = data.get("status")
    if not isinstance(raw_status, str) or raw_status.strip().lower() not in ADMIN_ALLOWED_STATUSES:
        return error_response(400, "Status must be 'approved' or 'rejected'.")
    new_status = raw_status.strip().lower()

    table = get_users_table()
    try:
        res = table.update_item(
            Key={"userId": target_user_id},
            UpdateExpression="SET #s = :status, lastUpdated = :ts",
            ConditionExpression="attribute_exists(userId)",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={
                ":status": new_status,
                ":ts": now_iso(),
            },
            ReturnValues="ALL_NEW",
        )
        return json_response(200, {"user": sanitize_user(res["Attributes"])})
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            return error_response(404, "User not found.")
        print(f"update_user_status error: {exc}")
        return error_response(500, "Could not update user status.")


def assign_bundle(event, context):
    """Admin-only: atomically allocate an available bundle to an open shelter request."""
    identity, _, err = require_approved_user(event, (ROLE_ADMIN,))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    data, err = parse_json_body(event)
    if err:
        return err

    request_id, err = require_non_empty_str(data, "requestId", "Shelter request ID")
    if err:
        return err

    volunteer_id = identity["userId"]
    if "volunteerId" in data and data.get("volunteerId"):
        vol_id, err = require_non_empty_str(data, "volunteerId", "Volunteer ID")
        if err:
            return err
        vol_user = get_users_table().get_item(Key={"userId": vol_id}).get("Item")
        if (
            not vol_user
            or vol_user.get("role") != ROLE_VOLUNTEER
            or vol_user.get("status") != STATUS_APPROVED
        ):
            return error_response(400, "Assigned volunteer must be an approved volunteer.")
        volunteer_id = vol_id

    if "claimQty" in data and data.get("claimQty") is not None:
        claim_qty, err = parse_whole_int(data.get("claimQty"), "Claim quantity", minimum=1)
        if err:
            return err
    else:
        bundle = get_bundles_table().get_item(Key={"id": bundle_id}).get("Item")
        request = get_requests_table().get_item(Key={"id": request_id}).get("Item")
        if not bundle:
            return error_response(404, "That bundle no longer exists.")
        if not request:
            return error_response(404, "That shelter request no longer exists.")
        claim_qty = min(int(bundle.get("quantity", 0)), int(request.get("quantityNeeded", 0)))
        if claim_qty < 1:
            return error_response(409, "No available units or open need left to assign.")

    return execute_atomic_claim(bundle_id, volunteer_id, request_id, claim_qty, caller_identity=identity)
