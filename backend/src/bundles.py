"""Lambda handlers for collection-point Bundles, Pickups, Donations, and Deliveries."""

import uuid
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

from auth.auth_middleware import require_approved_user
from auth.permissions import (
    ALL_ROLES,
    ROLE_ADMIN,
    ROLE_DONOR,
    ROLE_SHELTER,
    ROLE_VOLUNTEER,
    is_admin,
    trim_bundle_for_viewer,
)
from common import (
    error_response,
    get_bundles_table,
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


def _get_owned_request_ids(shelter_user_id: str) -> set[str]:
    """Return all request IDs owned by `shelter_user_id`."""
    reqs = get_requests_table().scan(
        FilterExpression=Attr("shelterUserId").eq(shelter_user_id),
        ProjectionExpression="id",
    ).get("Items", [])
    return {r["id"] for r in reqs}


def list_bundles(event, context):
    """Return bundles for authenticated approved users, sanitized by viewer role."""
    identity, _, err = require_approved_user(event, ALL_ROLES)
    if err:
        return err

    try:
        owned_req_ids = (
            _get_owned_request_ids(identity["userId"])
            if identity.get("role") == ROLE_SHELTER
            else None
        )
        items = [
            trim_bundle_for_viewer(b, identity, owned_req_ids)
            for b in scan_all(get_bundles_table())
        ]
        return json_response(200, {"bundles": items})
    except Exception as exc:
        print(f"list_bundles error: {exc}")
        return error_response(500, "Could not load bundles. Please try again.")


def add_bundle(event, context):
    """Add new available stock (donors set donorId from verified identity; admins manage stock)."""
    identity, _, err = require_approved_user(event, (ROLE_DONOR, ROLE_ADMIN))
    if err:
        return err

    data, err = parse_json_body(event)
    if err:
        return err

    collection_point, err = require_non_empty_str(data, "collectionPoint", "Collection point")
    if err:
        return err

    item_type, err = validate_item_type(data)
    if err:
        return err

    quantity, err = parse_whole_int(data.get("quantity"), "Quantity", minimum=1)
    if err:
        return err

    item = {
        "id": str(uuid.uuid4()),
        "collectionPoint": collection_point,
        "itemType": item_type,
        "quantity": quantity,
        "status": "available",
        "lastUpdated": now_iso(),
    }
    if identity["role"] == ROLE_DONOR:
        item["donorId"] = identity["userId"]

    try:
        get_bundles_table().put_item(Item=item)
        return json_response(201, {"bundle": trim_bundle_for_viewer(item, identity)})
    except Exception as exc:
        print(f"add_bundle error: {exc}")
        return error_response(500, "Could not save bundle. Please try again.")


def update_bundle(event, context):
    """Admin-only: update quantity, itemType, or collectionPoint of an available bundle."""
    identity, _, err = require_approved_user(event, (ROLE_ADMIN,))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    data, err = parse_json_body(event)
    if err:
        return err

    updates = {}
    if "quantity" in data:
        qty, err = parse_whole_int(data.get("quantity"), "Quantity", minimum=1)
        if err:
            return err
        updates["quantity"] = qty

    if "itemType" in data:
        item_type, err = validate_item_type(data)
        if err:
            return err
        updates["itemType"] = item_type

    if "collectionPoint" in data:
        cp, err = require_non_empty_str(data, "collectionPoint", "Collection point")
        if err:
            return err
        updates["collectionPoint"] = cp

    if not updates:
        return error_response(400, "Provide quantity, itemType, or collectionPoint to update.")

    updates["lastUpdated"] = now_iso()

    expr_names = {}
    expr_values = {":available": "available"}
    set_clauses = []
    for idx, (key, val) in enumerate(updates.items()):
        name_token = f"#k{idx}"
        val_token = f":v{idx}"
        expr_names[name_token] = key
        expr_values[val_token] = val
        set_clauses.append(f"{name_token} = {val_token}")

    expr_names["#status"] = "status"
    table = get_bundles_table()

    try:
        res = table.update_item(
            Key={"id": bundle_id},
            UpdateExpression="SET " + ", ".join(set_clauses),
            ConditionExpression="attribute_exists(id) AND #status = :available",
            ExpressionAttributeNames=expr_names,
            ExpressionAttributeValues=expr_values,
            ReturnValues="ALL_NEW",
        )
        return json_response(200, {"bundle": trim_bundle_for_viewer(res["Attributes"], identity)})
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            existing = table.get_item(Key={"id": bundle_id}).get("Item")
            if not existing:
                return error_response(404, "Bundle not found.")
            return error_response(
                409,
                f"Cannot edit this bundle because it is already {existing.get('status')}.",
            )
        print(f"update_bundle error: {exc}")
        return error_response(500, "Could not update bundle. Please try again.")


def list_pickups(event, context):
    """List claimed/delivered pickups for the signed-in volunteer (or all for admin)."""
    identity, _, err = require_approved_user(event, (ROLE_VOLUNTEER, ROLE_ADMIN))
    if err:
        return err

    try:
        all_bundles = scan_all(get_bundles_table())
        if is_admin(identity):
            query = event.get("queryStringParameters") or {}
            filter_vid = query.get("volunteerId")
            if isinstance(filter_vid, str) and filter_vid.strip():
                matched = [b for b in all_bundles if b.get("volunteerId") == filter_vid.strip()]
            else:
                matched = [b for b in all_bundles if b.get("volunteerId")]
        else:
            vid = identity["userId"]
            matched = [b for b in all_bundles if b.get("volunteerId") == vid]
        items = [trim_bundle_for_viewer(b, identity) for b in matched]
        return json_response(200, {"pickups": items})
    except Exception as exc:
        print(f"list_pickups error: {exc}")
        return error_response(500, "Could not load your pickups. Please try again.")


def list_donations(event, context):
    """List bundles donated by the signed-in donor (or all donated bundles for admin)."""
    identity, _, err = require_approved_user(event, (ROLE_DONOR, ROLE_ADMIN))
    if err:
        return err

    try:
        all_bundles = scan_all(get_bundles_table())
        if is_admin(identity):
            matched = [b for b in all_bundles if b.get("donorId")]
        else:
            uid = identity["userId"]
            matched = [b for b in all_bundles if b.get("donorId") == uid]
        items = [trim_bundle_for_viewer(b, identity) for b in matched]
        return json_response(200, {"donations": items})
    except Exception as exc:
        print(f"list_donations error: {exc}")
        return error_response(500, "Could not load donations. Please try again.")


def list_deliveries(event, context):
    """List incoming claimed/delivered bundles assigned to the signed-in shelter's requests."""
    identity, _, err = require_approved_user(event, (ROLE_SHELTER, ROLE_ADMIN))
    if err:
        return err

    try:
        all_bundles = scan_all(get_bundles_table())
        if is_admin(identity):
            items = [
                trim_bundle_for_viewer(b, identity)
                for b in all_bundles
                if b.get("assignedRequestId")
            ]
        else:
            my_req_ids = _get_owned_request_ids(identity["userId"])
            items = [
                trim_bundle_for_viewer(b, identity, my_req_ids)
                for b in all_bundles
                if b.get("assignedRequestId") in my_req_ids
            ]
        return json_response(200, {"deliveries": items})
    except Exception as exc:
        print(f"list_deliveries error: {exc}")
        return error_response(500, "Could not load incoming deliveries. Please try again.")
