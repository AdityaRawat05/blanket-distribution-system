"""Lambda handlers for atomic bundle claims, delivery confirmation, and shelter receipt."""

import uuid
from botocore.exceptions import ClientError

from auth.auth_middleware import require_approved_user
from auth.permissions import ROLE_ADMIN, ROLE_SHELTER, ROLE_VOLUNTEER, is_admin
from common import (
    error_response,
    get_bundles_table,
    get_dynamodb_client,
    get_path_param,
    get_requests_table,
    is_conditional_check_failed,
    json_response,
    now_iso,
    parse_json_body,
    parse_whole_int,
    require_non_empty_str,
)


def _format_conflict_reason(bundle: dict | None, request: dict | None, claim_qty: int) -> str:
    """Build a plain-language explanation from the latest database state."""
    if not bundle:
        return "This bundle no longer exists. Please refresh the board."

    b_status = bundle.get("status")
    b_qty = int(bundle.get("quantity", 0))
    b_item = bundle.get("itemType", "item")

    if b_status != "available":
        return (
            f"Sorry, this bundle was just {b_status} by someone else. "
            "Refresh the board to pick another available bundle."
        )

    if claim_qty > b_qty:
        return (
            f"Only {b_qty} {b_item}(s) are left in this bundle. "
            f"Claim {b_qty} or fewer, or pick another bundle."
        )

    if not request:
        return "This shelter request no longer exists. Please refresh the board."

    shelter_name = request.get("shelterName", "This shelter")
    r_status = request.get("status")
    r_need = int(request.get("quantityNeeded", 0))
    r_item = request.get("itemType", "item")

    if r_status != "open" or r_need <= 0:
        return (
            f"{shelter_name} closed its request or no longer needs any {r_item}s. "
            "Please pick another shelter."
        )

    if b_item != r_item:
        return (
            f"Item mismatch: this bundle has {b_item}s, "
            f"but {shelter_name} asked for {r_item}s."
        )

    if claim_qty > r_need:
        return (
            f"{shelter_name} updated its need and now only needs {r_need} {r_item}(s). "
            f"Claim {r_need} or fewer."
        )

    return (
        f"{shelter_name}'s remaining need changed while you were claiming "
        f"({r_need} {r_item}(s) needed now). Please confirm again."
    )


def _build_bundle_tx_items(
    bundles_table_name: str,
    bundle: dict,
    volunteer_id: str,
    request_id: str,
    claim_qty: int,
    ts: str,
) -> tuple[list[dict], str]:
    """Return DynamoDB TransactWriteItems entries for the bundle side and the claimed bundle ID."""
    bundle_id = bundle["id"]
    bundle_qty = int(bundle["quantity"])

    if claim_qty == bundle_qty:
        tx_items = [
            {
                "Update": {
                    "TableName": bundles_table_name,
                    "Key": {"id": {"S": bundle_id}},
                    "UpdateExpression": (
                        "SET #s = :claimed, volunteerId = :vid, "
                        "assignedRequestId = :rid, lastUpdated = :ts"
                    ),
                    "ConditionExpression": "attribute_exists(id) AND #s = :available AND quantity = :qty",
                    "ExpressionAttributeNames": {"#s": "status"},
                    "ExpressionAttributeValues": {
                        ":claimed": {"S": "claimed"},
                        ":available": {"S": "available"},
                        ":vid": {"S": volunteer_id},
                        ":rid": {"S": request_id},
                        ":qty": {"N": str(claim_qty)},
                        ":ts": {"S": ts},
                    },
                }
            }
        ]
        return tx_items, bundle_id

    claimed_id = str(uuid.uuid4())
    new_item = {
        "id": {"S": claimed_id},
        "collectionPoint": {"S": bundle["collectionPoint"]},
        "itemType": {"S": bundle["itemType"]},
        "quantity": {"N": str(claim_qty)},
        "status": {"S": "claimed"},
        "volunteerId": {"S": volunteer_id},
        "assignedRequestId": {"S": request_id},
        "lastUpdated": {"S": ts},
    }
    if bundle.get("donorId"):
        new_item["donorId"] = {"S": bundle["donorId"]}

    tx_items = [
        {
            "Update": {
                "TableName": bundles_table_name,
                "Key": {"id": {"S": bundle_id}},
                "UpdateExpression": "SET quantity = quantity - :qty, lastUpdated = :ts",
                "ConditionExpression": "attribute_exists(id) AND #s = :available AND quantity > :qty",
                "ExpressionAttributeNames": {"#s": "status"},
                "ExpressionAttributeValues": {
                    ":available": {"S": "available"},
                    ":qty": {"N": str(claim_qty)},
                    ":ts": {"S": ts},
                },
            }
        },
        {
            "Put": {
                "TableName": bundles_table_name,
                "Item": new_item,
                "ConditionExpression": "attribute_not_exists(id)",
            }
        },
    ]
    return tx_items, claimed_id


def _build_request_tx_item(
    requests_table_name: str,
    request: dict,
    claim_qty: int,
    ts: str,
) -> dict:
    """Return the DynamoDB TransactWriteItems Update entry for the shelter request."""
    request_id = request["id"]
    current_need = int(request["quantityNeeded"])
    item_type = request["itemType"]
    is_closing = claim_qty == current_need

    if is_closing:
        return {
            "Update": {
                "TableName": requests_table_name,
                "Key": {"id": {"S": request_id}},
                "UpdateExpression": "SET quantityNeeded = :zero, #s = :closed, lastUpdated = :ts",
                "ConditionExpression": (
                    "attribute_exists(id) AND #s = :open "
                    "AND itemType = :itemType AND quantityNeeded = :qty"
                ),
                "ExpressionAttributeNames": {"#s": "status"},
                "ExpressionAttributeValues": {
                    ":zero": {"N": "0"},
                    ":closed": {"S": "closed"},
                    ":open": {"S": "open"},
                    ":itemType": {"S": item_type},
                    ":qty": {"N": str(claim_qty)},
                    ":ts": {"S": ts},
                },
            }
        }

    return {
        "Update": {
            "TableName": requests_table_name,
            "Key": {"id": {"S": request_id}},
            "UpdateExpression": "SET quantityNeeded = quantityNeeded - :qty, lastUpdated = :ts",
            "ConditionExpression": (
                "attribute_exists(id) AND #s = :open "
                "AND itemType = :itemType AND quantityNeeded > :qty"
            ),
            "ExpressionAttributeNames": {"#s": "status"},
            "ExpressionAttributeValues": {
                ":open": {"S": "open"},
                ":itemType": {"S": item_type},
                ":qty": {"N": str(claim_qty)},
                ":ts": {"S": ts},
            },
        }
    }


def execute_atomic_claim(bundle_id: str, volunteer_id: str, request_id: str, claim_qty: int) -> dict:
    """Run the atomic DynamoDB claim transaction (shared by volunteer claims and admin allocation)."""
    bundles_table = get_bundles_table()
    requests_table = get_requests_table()

    try:
        bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
        request = requests_table.get_item(Key={"id": request_id}).get("Item")

        if not bundle:
            return error_response(404, "That bundle no longer exists.")
        if not request:
            return error_response(404, "That shelter request no longer exists.")

        if (
            bundle.get("status") != "available"
            or request.get("status") != "open"
            or bundle.get("itemType") != request.get("itemType")
            or claim_qty > int(bundle.get("quantity", 0))
            or claim_qty > int(request.get("quantityNeeded", 0))
        ):
            status = 400 if bundle.get("itemType") != request.get("itemType") else 409
            return error_response(status, _format_conflict_reason(bundle, request, claim_qty))

        ts = now_iso()
        tx_items, claimed_id = _build_bundle_tx_items(
            bundles_table.name, bundle, volunteer_id, request_id, claim_qty, ts
        )
        tx_items.append(_build_request_tx_item(requests_table.name, request, claim_qty, ts))

        get_dynamodb_client().transact_write_items(TransactItems=tx_items)

        claimed_bundle = bundles_table.get_item(Key={"id": claimed_id}).get("Item")
        updated_request = requests_table.get_item(Key={"id": request_id}).get("Item")
        return json_response(
            200,
            {
                "message": f"Claimed {claim_qty} {bundle['itemType']}(s) for {request['shelterName']}.",
                "claimedBundle": claimed_bundle,
                "updatedRequest": updated_request,
            },
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException":
            latest_bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
            latest_request = requests_table.get_item(Key={"id": request_id}).get("Item")
            return error_response(
                409,
                _format_conflict_reason(latest_bundle, latest_request, claim_qty),
            )
        print(f"claim_bundle DynamoDB error: {exc}")
        return error_response(500, "Could not complete claim. Please try again.")
    except Exception as exc:
        print(f"claim_bundle error: {exc}")
        return error_response(500, "Could not complete claim. Please try again.")


def claim_bundle(event, context):
    """Volunteer-only: atomically claim `claimQty` using volunteerId from verified identity."""
    identity, _, err = require_approved_user(event, (ROLE_VOLUNTEER,))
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

    claim_qty, err = parse_whole_int(data.get("claimQty"), "Claim quantity", minimum=1)
    if err:
        return err

    # Always take volunteerId from verified identity, never from the request body.
    return execute_atomic_claim(bundle_id, identity["userId"], request_id, claim_qty)


def deliver_bundle(event, context):
    """Mark a claimed bundle delivered with atomic DynamoDB ownership check."""
    identity, _, err = require_approved_user(event, (ROLE_VOLUNTEER, ROLE_ADMIN))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    table = get_bundles_table()
    cond_expr = "attribute_exists(id) AND #s = :claimed"
    expr_values = {
        ":delivered": "delivered",
        ":claimed": "claimed",
        ":ts": now_iso(),
    }
    if not is_admin(identity):
        cond_expr += " AND volunteerId = :vid"
        expr_values[":vid"] = identity["userId"]

    try:
        res = table.update_item(
            Key={"id": bundle_id},
            UpdateExpression="SET #s = :delivered, lastUpdated = :ts",
            ConditionExpression=cond_expr,
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues=expr_values,
            ReturnValues="ALL_NEW",
        )
        return json_response(
            200,
            {
                "message": "Bundle marked as delivered.",
                "bundle": res["Attributes"],
            },
        )
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            existing = table.get_item(Key={"id": bundle_id}).get("Item")
            if not existing:
                return error_response(404, "Bundle not found.")
            if not is_admin(identity) and existing.get("volunteerId") != identity["userId"]:
                return error_response(403, "You can only mark your own claimed pickups delivered.")
            if existing.get("status") == "delivered":
                return error_response(409, "This bundle has already been marked delivered.")
            return error_response(409, "Only a claimed bundle can be marked delivered.")
        print(f"deliver_bundle error: {exc}")
        return error_response(500, "Could not mark bundle delivered. Please try again.")


def confirm_receipt(event, context):
    """Confirm shelter receipt atomically (only delivered, unconfirmed, and owned by shelter)."""
    identity, _, err = require_approved_user(event, (ROLE_SHELTER, ROLE_ADMIN))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    bundles_table = get_bundles_table()
    requests_table = get_requests_table()

    bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
    if not bundle:
        return error_response(404, "Bundle not found.")

    req_id = bundle.get("assignedRequestId")
    if not req_id:
        return error_response(409, "This bundle is not assigned to a shelter request.")

    if bundle.get("status") != "delivered":
        return error_response(409, "Only delivered bundles can have receipt confirmed.")

    if bundle.get("deliveryConfirmedAt"):
        return error_response(409, "Receipt has already been confirmed.")

    ts = now_iso()
    req_condition = "attribute_exists(id)"
    req_values = {}
    if not is_admin(identity):
        req_condition += " AND shelterUserId = :uid"
        req_values[":uid"] = {"S": identity["userId"]}

    condition_check = {
        "TableName": requests_table.name,
        "Key": {"id": {"S": req_id}},
        "ConditionExpression": req_condition,
    }
    if req_values:
        condition_check["ExpressionAttributeValues"] = req_values

    tx_items = [
        {"ConditionCheck": condition_check},
        {
            "Update": {
                "TableName": bundles_table.name,
                "Key": {"id": {"S": bundle_id}},
                "UpdateExpression": "SET deliveryConfirmedAt = :ts, lastUpdated = :ts",
                "ConditionExpression": (
                    "attribute_exists(id) AND #s = :delivered "
                    "AND attribute_not_exists(deliveryConfirmedAt) "
                    "AND assignedRequestId = :rid"
                ),
                "ExpressionAttributeNames": {"#s": "status"},
                "ExpressionAttributeValues": {
                    ":delivered": {"S": "delivered"},
                    ":rid": {"S": req_id},
                    ":ts": {"S": ts},
                },
            }
        },
    ]

    try:
        get_dynamodb_client().transact_write_items(TransactItems=tx_items)
        updated = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
        return json_response(
            200,
            {
                "message": "Delivery receipt confirmed.",
                "bundle": updated,
            },
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException":
            latest_bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
            latest_req = requests_table.get_item(Key={"id": req_id}).get("Item")
            if not latest_req or (
                not is_admin(identity) and latest_req.get("shelterUserId") != identity["userId"]
            ):
                return error_response(403, "You can only confirm deliveries to your own shelter.")
            if latest_bundle and latest_bundle.get("deliveryConfirmedAt"):
                return error_response(409, "Receipt has already been confirmed.")
            return error_response(409, "Could not confirm delivery receipt. Please refresh.")
        print(f"confirm_receipt error: {exc}")
        return error_response(500, "Could not confirm receipt. Please try again.")
