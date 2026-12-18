"""Lambda handlers for shelter Requests with identity-enforced ownership."""

import uuid
from botocore.exceptions import ClientError

from auth.auth_middleware import require_approved_user
from auth.permissions import ALL_ROLES, ROLE_ADMIN, ROLE_SHELTER, is_admin
from common import (
    error_response,
    get_path_param,
    get_requests_table,
    is_conditional_check_failed,
    json_response,
    now_iso,
    parse_json_body,
    parse_whole_int,
    require_non_empty_str,
    scan_all,
    validate_item_type,
)


def list_requests(event, context):
    """Return all shelter requests for authenticated approved users."""
    _, _, err = require_approved_user(event, ALL_ROLES)
    if err:
        return err

    try:
        items = scan_all(get_requests_table())
        return json_response(200, {"requests": items})
    except Exception as exc:
        print(f"list_requests error: {exc}")
        return error_response(500, "Could not load shelter requests. Please try again.")


def add_request(event, context):
    """Create a new open shelter need (shelterName & shelterUserId come from verified identity)."""
    identity, profile, err = require_approved_user(event, (ROLE_SHELTER, ROLE_ADMIN))
    if err:
        return err

    data, err = parse_json_body(event)
    if err:
        return err

    item_type, err = validate_item_type(data)
    if err:
        return err

    qty_needed, err = parse_whole_int(data.get("quantityNeeded"), "Quantity needed", minimum=1)
    if err:
        return err

    if is_admin(identity):
        shelter_name, err = require_non_empty_str(data, "shelterName", "Shelter name")
        if err:
            return err
        shelter_user_id = (
            data.get("shelterUserId").strip()
            if isinstance(data.get("shelterUserId"), str) and data.get("shelterUserId").strip()
            else identity["userId"]
        )
    else:
        shelter_name = profile.get("organizationName") or profile.get("name")
        shelter_user_id = identity["userId"]

    item = {
        "id": str(uuid.uuid4()),
        "shelterName": shelter_name,
        "shelterUserId": shelter_user_id,
        "itemType": item_type,
        "quantityNeeded": qty_needed,
        "status": "open",
        "lastUpdated": now_iso(),
    }

    try:
        get_requests_table().put_item(Item=item)
        return json_response(201, {"request": item})
    except Exception as exc:
        print(f"add_request error: {exc}")
        return error_response(500, "Could not save shelter request. Please try again.")


def update_request(event, context):
    """Update a shelter's needed quantity with atomic DynamoDB ownership check."""
    identity, _, err = require_approved_user(event, (ROLE_SHELTER, ROLE_ADMIN))
    if err:
        return err

    request_id = get_path_param(event, "id")
    if not request_id:
        return error_response(400, "Request ID is required.")

    data, err = parse_json_body(event)
    if err:
        return err

    qty_needed, err = parse_whole_int(data.get("quantityNeeded"), "Quantity needed", minimum=0)
    if err:
        return err

    new_status = "closed" if qty_needed == 0 else "open"
    table = get_requests_table()

    cond_expr = "attribute_exists(id)"
    expr_values = {
        ":q": qty_needed,
        ":status": new_status,
        ":ts": now_iso(),
    }
    if not is_admin(identity):
        cond_expr += " AND shelterUserId = :uid"
        expr_values[":uid"] = identity["userId"]

    try:
        res = table.update_item(
            Key={"id": request_id},
            UpdateExpression="SET quantityNeeded = :q, #s = :status, lastUpdated = :ts",
            ConditionExpression=cond_expr,
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues=expr_values,
            ReturnValues="ALL_NEW",
        )
        return json_response(200, {"request": res["Attributes"]})
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            existing = table.get_item(Key={"id": request_id}).get("Item")
            if not existing:
                return error_response(404, "Shelter request not found.")
            return error_response(403, "You can only update your own shelter's requests.")
        print(f"update_request error: {exc}")
        return error_response(500, "Could not update shelter request. Please try again.")
