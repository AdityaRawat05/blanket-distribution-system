"""Lambda handlers for collection-point Bundles and volunteer Pickups."""

import uuid
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

from common import (
    error_response,
    get_bundles_table,
    get_path_param,
    is_conditional_check_failed,
    json_response,
    now_iso,
    parse_json_body,
    parse_whole_int,
    require_non_empty_str,
    scan_all,
    validate_item_type,
)


def list_bundles(event, context):
    """Return all bundles sorted by most recently updated."""
    try:
        items = scan_all(get_bundles_table())
        return json_response(200, {"bundles": items})
    except Exception as exc:
        print(f"list_bundles error: {exc}")
        return error_response(500, "Could not load bundles. Please try again.")


def add_bundle(event, context):
    """Add new available stock at a collection point."""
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

    try:
        get_bundles_table().put_item(Item=item)
        return json_response(201, {"bundle": item})
    except Exception as exc:
        print(f"add_bundle error: {exc}")
        return error_response(500, "Could not save bundle. Please try again.")


def update_bundle(event, context):
    """Update quantity, itemType, or collectionPoint of an available bundle."""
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
        return json_response(200, {"bundle": res["Attributes"]})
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
    """List claimed and delivered bundles for a given volunteerId."""
    query = event.get("queryStringParameters") or {}
    volunteer_id = query.get("volunteerId")
    if not isinstance(volunteer_id, str) or not volunteer_id.strip():
        return error_response(400, "Query parameter 'volunteerId' is required.")

    vid = volunteer_id.strip()
    table = get_bundles_table()
    try:
        items = []
        res = table.scan(FilterExpression=Attr("volunteerId").eq(vid))
        items.extend(res.get("Items", []))
        while "LastEvaluatedKey" in res:
            res = table.scan(
                FilterExpression=Attr("volunteerId").eq(vid),
                ExclusiveStartKey=res["LastEvaluatedKey"],
            )
            items.extend(res.get("Items", []))
        items.sort(key=lambda x: x.get("lastUpdated", ""), reverse=True)
        return json_response(200, {"pickups": items})
    except Exception as exc:
        print(f"list_pickups error: {exc}")
        return error_response(500, "Could not load your pickups. Please try again.")
