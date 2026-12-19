"""Lambda handlers for atomic claims, OTP handover verification, and receipt confirmation."""

from datetime import timedelta
import hashlib
import hmac
import math
import os
import re
import secrets
import uuid
from botocore.exceptions import ClientError

from auth.auth_middleware import require_approved_user
from auth.permissions import (
    ROLE_ADMIN,
    ROLE_SHELTER,
    ROLE_VOLUNTEER,
    is_admin,
    trim_bundle_for_viewer,
)
from common import (
    HANDOVER_COOLDOWN_SECONDS,
    HANDOVER_TTL_SECONDS,
    MAX_HANDOVER_ATTEMPTS,
    error_response,
    get_bundles_table,
    get_dynamodb_client,
    get_path_param,
    get_requests_table,
    is_conditional_check_failed,
    iso_after_seconds,
    iso_ago_seconds,
    is_proof_required,
    json_response,
    now_iso,
    now_utc,
    parse_iso_utc,
    parse_json_body,
    parse_whole_int,
    require_non_empty_str,
)


def _get_handover_secret() -> bytes:
    secret = os.environ.get("HANDOVER_SECRET", "").strip()
    if not secret:
        raise RuntimeError("HANDOVER_SECRET must be configured.")
    return secret.encode("utf-8")


def _compute_handover_hmac(bundle_id: str, code: str) -> str:
    """Compute HMAC-SHA256 keyed with HANDOVER_SECRET over `bundleId:code`."""
    message = f"{bundle_id}:{code}".encode("utf-8")
    return hmac.new(_get_handover_secret(), message, hashlib.sha256).hexdigest()


def _cooldown_seconds_left(bundle: dict) -> int:
    """Return remaining cooldown seconds (>= 1) before a new code can be issued."""
    issued_dt = parse_iso_utc(bundle.get("handoverCodeIssuedAt", ""))
    if not issued_dt:
        return 0
    unlock_at = issued_dt + timedelta(seconds=HANDOVER_COOLDOWN_SECONDS)
    delta = (unlock_at - now_utc()).total_seconds()
    return max(0, math.ceil(delta))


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


def execute_atomic_claim(
    bundle_id: str,
    volunteer_id: str,
    request_id: str,
    claim_qty: int,
    caller_identity: dict | None = None,
) -> dict:
    """Run the atomic DynamoDB claim transaction (shared by volunteer claims and admin allocation)."""
    bundles_table = get_bundles_table()
    requests_table = get_requests_table()
    viewer = caller_identity or {"userId": volunteer_id, "role": ROLE_VOLUNTEER}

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
                "claimedBundle": trim_bundle_for_viewer(claimed_bundle, viewer),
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

    return execute_atomic_claim(
        bundle_id,
        identity["userId"],
        request_id,
        claim_qty,
        caller_identity=identity,
    )


def generate_handover_code(event, context):
    """Owning shelter (or admin) generates a 6-digit one-time handover code (10 min TTL)."""
    identity, _, err = require_approved_user(event, (ROLE_SHELTER, ROLE_ADMIN))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    bundles_table = get_bundles_table()
    requests_table = get_requests_table()
    admin_caller = is_admin(identity)

    bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
    if not bundle:
        if admin_caller:
            return error_response(404, "Bundle not found.")
        return error_response(403, "You do not have access to this bundle.")

    req_id = bundle.get("assignedRequestId")
    req = requests_table.get_item(Key={"id": req_id}).get("Item") if req_id else None

    if not admin_caller:
        if not req or req.get("shelterUserId") != identity["userId"]:
            return error_response(403, "You do not have access to this bundle.")

    if bundle.get("status") != "claimed":
        return error_response(409, "Handover codes can only be generated for claimed bundles.")

    if not req_id:
        return error_response(409, "This bundle is not assigned to a shelter request.")

    code = f"{secrets.randbelow(1_000_000):06d}"
    code_hash = _compute_handover_hmac(bundle_id, code)
    now_ts = now_iso()
    expires_at = iso_after_seconds(HANDOVER_TTL_SECONDS)
    cooldown_cutoff = iso_ago_seconds(HANDOVER_COOLDOWN_SECONDS)

    try:
        bundles_table.update_item(
            Key={"id": bundle_id},
            UpdateExpression=(
                "SET handoverCodeHash = :h, handoverCodeExpiresAt = :exp, "
                "handoverCodeIssuedAt = :now, handoverAttempts = :zero, lastUpdated = :now"
            ),
            ConditionExpression=(
                "attribute_exists(id) AND #s = :claimed AND assignedRequestId = :rid "
                "AND (attribute_not_exists(handoverCodeIssuedAt) OR handoverCodeIssuedAt <= :cutoff)"
            ),
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={
                ":h": code_hash,
                ":exp": expires_at,
                ":now": now_ts,
                ":zero": 0,
                ":claimed": "claimed",
                ":rid": req_id,
                ":cutoff": cooldown_cutoff,
            },
        )
        # Plain code is returned ONCE here, never stored or logged.
        return json_response(
            200,
            {
                "code": code,
                "expiresAt": expires_at,
                "expiresInSeconds": HANDOVER_TTL_SECONDS,
            },
        )
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            latest = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
            if not latest:
                return error_response(404 if admin_caller else 403, "Bundle not found." if admin_caller else "You do not have access to this bundle.")
            if latest.get("status") != "claimed":
                return error_response(409, "Handover codes can only be generated for claimed bundles.")
            wait_seconds = _cooldown_seconds_left(latest)
            if wait_seconds > 0:
                return error_response(
                    429,
                    f"Please wait {wait_seconds} seconds before generating a new code.",
                    {"retryAfterSeconds": wait_seconds},
                )
            return error_response(409, "Could not generate a new code right now. Please try again.")
        print(f"generate_handover_code error: {exc}")
        return error_response(500, "Could not generate handover code. Please try again.")


def _classify_deliver_race(bundle: dict | None, identity: dict) -> dict:
    """Re-read bundle after ConditionalCheckFailedException and return an exact status/message."""
    if not bundle or (not is_admin(identity) and bundle.get("volunteerId") != identity["userId"]):
        return error_response(403, "You do not have access to this bundle.")

    status = bundle.get("status")
    if status == "delivered":
        return error_response(409, "This bundle has already been marked delivered.")
    if status != "claimed":
        return error_response(409, "Only a claimed bundle can be marked delivered.")

    if not bundle.get("handoverCodeHash") or not bundle.get("handoverCodeExpiresAt"):
        return error_response(409, "Ask the shelter to show you the handover code.")

    attempts = int(bundle.get("handoverAttempts", 0) or 0)
    if attempts >= MAX_HANDOVER_ATTEMPTS:
        return error_response(
            429,
            "Too many wrong tries. Ask the shelter to generate a new code.",
            {"attemptsRemaining": 0},
        )

    proof_required = is_proof_required()
    if proof_required and not bundle.get("proofPhotoKey"):
        return error_response(
            409,
            "Please upload a delivery proof photo before entering the handover code.",
        )

    if bundle["handoverCodeExpiresAt"] <= now_iso():
        return error_response(409, "That code has expired. Ask the shelter for a new one.")

    if is_proof_required() and not bundle.get("proofPhotoKey"):
        return error_response(409, "Please upload a delivery proof photo before entering the handover code.")

    return error_response(409, "Handover state changed while submitting. Please try again.")


def _admin_override_deliver(table, bundle_id: str, identity: dict, data: dict) -> dict:
    """Admin-only delivery override with required audit reason and claimed condition."""
    reason, err = require_non_empty_str(
        data, "adminOverrideReason", "Reason for admin override"
    )
    if err:
        return err

    ts = now_iso()
    try:
        res = table.update_item(
            Key={"id": bundle_id},
            UpdateExpression=(
                "SET #s = :delivered, deliveredAt = :ts, deliveryConfirmedAt = :ts, "
                "adminOverrideReason = :reason, adminOverrideBy = :adminId, lastUpdated = :ts "
                "REMOVE handoverCodeHash, handoverCodeExpiresAt, handoverAttempts, handoverCodeIssuedAt"
            ),
            ConditionExpression="attribute_exists(id) AND #s = :claimed",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={
                ":delivered": "delivered",
                ":claimed": "claimed",
                ":ts": ts,
                ":reason": reason,
                ":adminId": identity["userId"],
            },
            ReturnValues="ALL_NEW",
        )
        return json_response(
            200,
            {
                "message": "Delivery completed via admin override.",
                "bundle": trim_bundle_for_viewer(res["Attributes"], identity),
            },
        )
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            existing = table.get_item(Key={"id": bundle_id}).get("Item")
            if not existing:
                return error_response(404, "Bundle not found.")
            if existing.get("status") == "delivered":
                return error_response(409, "This bundle has already been marked delivered.")
            return error_response(409, "Only a claimed bundle can be marked delivered.")
        print(f"admin_override_deliver error: {exc}")
        return error_response(500, "Could not complete admin override. Please try again.")


def deliver_bundle(event, context):
    """Complete delivery via shelter's 6-digit OTP (or admin override with reason)."""
    identity, _, err = require_approved_user(event, (ROLE_VOLUNTEER, ROLE_ADMIN))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    data, err = parse_json_body(event)
    if err:
        return err

    table = get_bundles_table()

    if is_admin(identity):
        return _admin_override_deliver(table, bundle_id, identity, data)

    # Volunteer path: requires a 6-digit code; ignores any identity or override fields.
    raw_code = data.get("code")
    clean_code = re.sub(r"\s+", "", raw_code) if isinstance(raw_code, str) else ""
    if not re.fullmatch(r"\d{6}", clean_code):
        return error_response(400, "Please enter the 6-digit handover code from the shelter.")

    bundle = table.get_item(Key={"id": bundle_id}).get("Item")
    if not bundle or bundle.get("volunteerId") != identity["userId"]:
        return error_response(403, "You do not have access to this bundle.")

    status = bundle.get("status")
    if status == "delivered":
        return error_response(409, "This bundle has already been marked delivered.")
    if status != "claimed":
        return error_response(409, "Only a claimed bundle can be marked delivered.")

    stored_hash = bundle.get("handoverCodeHash")
    expires_at = bundle.get("handoverCodeExpiresAt")
    if not stored_hash or not expires_at:
        return error_response(409, "Ask the shelter to show you the handover code.")

    attempts = int(bundle.get("handoverAttempts", 0) or 0)
    if attempts >= MAX_HANDOVER_ATTEMPTS:
        return error_response(
            429,
            "Too many wrong tries. Ask the shelter to generate a new code.",
            {"attemptsRemaining": 0},
        )

    proof_required = is_proof_required()
    if proof_required and not bundle.get("proofPhotoKey"):
        return error_response(
            409,
            "Please upload a delivery proof photo before entering the handover code.",
        )

    now_ts = now_iso()
    if expires_at <= now_ts:
        # Clean up expired code fields best-effort without overwriting newer codes.
        try:
            table.update_item(
                Key={"id": bundle_id},
                UpdateExpression=(
                    "SET lastUpdated = :ts "
                    "REMOVE handoverCodeHash, handoverCodeExpiresAt, handoverAttempts, handoverCodeIssuedAt"
                ),
                ConditionExpression="#s = :claimed AND handoverCodeExpiresAt = :exp",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={
                    ":claimed": "claimed",
                    ":exp": expires_at,
                    ":ts": now_ts,
                },
            )
        except ClientError:
            pass
        return error_response(409, "That code has expired. Ask the shelter for a new one.")

    candidate_hash = _compute_handover_hmac(bundle_id, clean_code)
    if not hmac.compare_digest(stored_hash, candidate_hash):
        try:
            res = table.update_item(
                Key={"id": bundle_id},
                UpdateExpression="SET handoverAttempts = handoverAttempts + :one, lastUpdated = :ts",
                ConditionExpression=(
                    "attribute_exists(id) AND #s = :claimed AND volunteerId = :vid "
                    "AND handoverCodeHash = :expectedHash AND handoverCodeExpiresAt > :now "
                    "AND handoverAttempts < :maxAttempts"
                ),
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={
                    ":one": 1,
                    ":ts": now_ts,
                    ":claimed": "claimed",
                    ":vid": identity["userId"],
                    ":expectedHash": stored_hash,
                    ":now": now_ts,
                    ":maxAttempts": MAX_HANDOVER_ATTEMPTS,
                },
                ReturnValues="ALL_NEW",
            )
            updated_attempts = int(res["Attributes"].get("handoverAttempts", 0))
            left = max(0, MAX_HANDOVER_ATTEMPTS - updated_attempts)
            if left == 0:
                return error_response(
                    429,
                    "Too many wrong tries. Ask the shelter to generate a new code.",
                    {"attemptsRemaining": 0},
                )
            noun = "try" if left == 1 else "tries"
            return error_response(
                400,
                f"That code is not right. {left} {noun} left.",
                {"attemptsRemaining": left},
            )
        except ClientError as exc:
            if is_conditional_check_failed(exc):
                latest = table.get_item(Key={"id": bundle_id}).get("Item")
                return _classify_deliver_race(latest, identity)
            print(f"deliver_bundle attempt increment error: {exc}")
            return error_response(500, "Could not verify code. Please try again.")

    # Correct code: atomically complete delivery and receipt confirmation in one write.
    deliver_condition = (
        "attribute_exists(id) AND #s = :claimed AND volunteerId = :vid "
        "AND handoverCodeHash = :expectedHash AND handoverCodeExpiresAt = :expectedExp "
        "AND handoverCodeExpiresAt > :now AND handoverAttempts < :maxAttempts"
    )
    if proof_required:
        deliver_condition += " AND attribute_exists(proofPhotoKey)"

    try:
        res = table.update_item(
            Key={"id": bundle_id},
            UpdateExpression=(
                "SET #s = :delivered, deliveredAt = :ts, deliveryConfirmedAt = :ts, lastUpdated = :ts "
                "REMOVE handoverCodeHash, handoverCodeExpiresAt, handoverAttempts, handoverCodeIssuedAt"
            ),
            ConditionExpression=deliver_condition,
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={
                ":delivered": "delivered",
                ":claimed": "claimed",
                ":vid": identity["userId"],
                ":expectedHash": stored_hash,
                ":expectedExp": expires_at,
                ":now": now_ts,
                ":ts": now_ts,
                ":maxAttempts": MAX_HANDOVER_ATTEMPTS,
            },
            ReturnValues="ALL_NEW",
        )
        return json_response(
            200,
            {
                "message": "Delivery complete. Thank you!",
                "bundle": trim_bundle_for_viewer(res["Attributes"], identity),
            },
        )
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            latest = table.get_item(Key={"id": bundle_id}).get("Item")
            return _classify_deliver_race(latest, identity)
        print(f"deliver_bundle completion error: {exc}")
        return error_response(500, "Could not complete delivery. Please try again.")


def confirm_receipt(event, context):
    """Confirm shelter receipt atomically (backward compatible; idempotent if already confirmed)."""
    identity, _, err = require_approved_user(event, (ROLE_SHELTER, ROLE_ADMIN))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    bundles_table = get_bundles_table()
    requests_table = get_requests_table()
    admin_caller = is_admin(identity)

    bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
    if not bundle:
        if admin_caller:
            return error_response(404, "Bundle not found.")
        return error_response(403, "You do not have access to this bundle.")

    req_id = bundle.get("assignedRequestId")
    if not req_id:
        return error_response(409, "This bundle is not assigned to a shelter request.")

    req = requests_table.get_item(Key={"id": req_id}).get("Item")
    if not admin_caller and (not req or req.get("shelterUserId") != identity["userId"]):
        return error_response(403, "You do not have access to this bundle.")

    if bundle.get("status") != "delivered":
        return error_response(409, "Only delivered bundles can have receipt confirmed.")

    if bundle.get("deliveryConfirmedAt"):
        return json_response(
            200,
            {
                "message": "Delivery receipt already confirmed.",
                "bundle": trim_bundle_for_viewer(bundle, identity, {req_id}),
            },
        )

    ts = now_iso()
    req_condition = "attribute_exists(id)"
    req_values = {}
    if not admin_caller:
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
                "bundle": trim_bundle_for_viewer(updated, identity, {req_id}),
            },
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException":
            latest_bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
            latest_req = requests_table.get_item(Key={"id": req_id}).get("Item")
            if not latest_req or (
                not admin_caller and latest_req.get("shelterUserId") != identity["userId"]
            ):
                return error_response(403, "You do not have access to this bundle.")
            if latest_bundle and latest_bundle.get("deliveryConfirmedAt"):
                return json_response(
                    200,
                    {
                        "message": "Delivery receipt already confirmed.",
                        "bundle": trim_bundle_for_viewer(latest_bundle, identity, {req_id}),
                    },
                )
            return error_response(409, "Could not confirm delivery receipt. Please refresh.")
        print(f"confirm_receipt error: {exc}")
        return error_response(500, "Could not confirm receipt. Please try again.")
