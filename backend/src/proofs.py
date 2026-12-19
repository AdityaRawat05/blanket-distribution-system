"""Lambda handlers for private S3 delivery proof uploads, metadata recording, and viewing."""

from decimal import Decimal, InvalidOperation
import json
import math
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
    PROOF_ALLOWED_CONTENT_TYPES,
    PROOF_LOCATION_STATUSES,
    PROOF_MAX_BYTES,
    PROOF_URL_TTL_SECONDS,
    error_response,
    get_bundles_table,
    get_path_param,
    get_proof_bucket,
    get_requests_table,
    get_s3_client,
    is_conditional_check_failed,
    iso_after_seconds,
    json_response,
    now_iso,
    parse_json_body,
)


def _parse_optional_json_body(event: dict) -> tuple[dict | None, dict | None]:
    raw = event.get("body")
    if not raw or not str(raw).strip():
        return {}, None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None, error_response(400, "Request body must be valid JSON.")
    if not isinstance(data, dict):
        return None, error_response(400, "Request body must be a JSON object.")
    return data, None


def _parse_decimal_coord(value, min_val: float, max_val: float, label: str) -> tuple[Decimal | None, dict | None]:
    if value is None or isinstance(value, bool):
        return None, error_response(400, f"{label} is required when locationStatus is 'provided'.")
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None, error_response(400, f"{label} must be a valid number.")
    if not math.isfinite(num) or num < min_val or num > max_val:
        return None, error_response(400, f"{label} must be between {min_val} and {max_val}.")
    try:
        return Decimal(str(round(num, 6))), None
    except InvalidOperation:
        return None, error_response(400, f"{label} must be a valid number.")


def _parse_optional_accuracy(value) -> tuple[Decimal | None, dict | None]:
    if value is None or value == "":
        return None, None
    if isinstance(value, bool):
        return None, error_response(400, "accuracyM must be a non-negative number.")
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None, error_response(400, "accuracyM must be a non-negative number.")
    if not math.isfinite(num) or num < 0:
        return None, error_response(400, "accuracyM must be a non-negative number.")
    return Decimal(str(round(num, 1))), None


def create_proof_upload_url(event, context):
    """Issue a short-lived presigned S3 POST for the owning volunteer's claimed bundle."""
    identity, _, err = require_approved_user(event, (ROLE_VOLUNTEER,))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    data, err = _parse_optional_json_body(event)
    if err:
        return err

    content_type = str(data.get("contentType") or "image/jpeg").strip().lower()
    if content_type not in PROOF_ALLOWED_CONTENT_TYPES:
        return error_response(
            400,
            "Proof photo must be a JPEG, PNG, or WebP image.",
        )

    bucket = get_proof_bucket()
    if not bucket:
        return error_response(500, "Proof storage bucket is not configured.")

    bundles_table = get_bundles_table()
    bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
    if not bundle or bundle.get("volunteerId") != identity["userId"]:
        return error_response(403, "You do not have access to this bundle.")
    if bundle.get("status") != "claimed":
        return error_response(409, "Proof photos can only be uploaded for claimed bundles.")

    ext = PROOF_ALLOWED_CONTENT_TYPES[content_type]
    key = f"proofs/{bundle_id}/{uuid.uuid4().hex}.{ext}"
    now_ts = now_iso()
    expires_at = iso_after_seconds(PROOF_URL_TTL_SECONDS)

    try:
        bundles_table.update_item(
            Key={"id": bundle_id},
            UpdateExpression=(
                "SET pendingProofKey = :key, pendingProofContentType = :ct, "
                "pendingProofIssuedAt = :now, pendingProofExpiresAt = :exp, lastUpdated = :now"
            ),
            ConditionExpression="attribute_exists(id) AND #s = :claimed AND volunteerId = :vid",
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues={
                ":key": key,
                ":ct": content_type,
                ":now": now_ts,
                ":exp": expires_at,
                ":claimed": "claimed",
                ":vid": identity["userId"],
            },
        )
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            latest = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
            if not latest or latest.get("volunteerId") != identity["userId"]:
                return error_response(403, "You do not have access to this bundle.")
            return error_response(409, "Proof photos can only be uploaded for claimed bundles.")
        print(f"create_proof_upload_url DynamoDB error: {exc}")
        return error_response(500, "Could not prepare photo upload. Please try again.")

    try:
        post = get_s3_client(public=True).generate_presigned_post(
            Bucket=bucket,
            Key=key,
            Fields={"Content-Type": content_type},
            Conditions=[
                ["eq", "$key", key],
                ["eq", "$Content-Type", content_type],
                ["content-length-range", 1, PROOF_MAX_BYTES],
            ],
            ExpiresIn=PROOF_URL_TTL_SECONDS,
        )
    except Exception as exc:
        print(f"create_proof_upload_url S3 presign error: {exc}")
        return error_response(500, "Could not generate photo upload link. Please try again.")

    return json_response(
        200,
        {
            "url": post["url"],
            "fields": post["fields"],
            "key": key,
            "contentType": content_type,
            "maxBytes": PROOF_MAX_BYTES,
            "expiresInSeconds": PROOF_URL_TTL_SECONDS,
        },
    )


def _classify_record_race(bundle: dict | None, identity: dict, key: str) -> dict:
    if not bundle or bundle.get("volunteerId") != identity["userId"]:
        return error_response(403, "You do not have access to this bundle.")
    if bundle.get("status") != "claimed":
        return error_response(409, "Proof can only be recorded for claimed bundles.")
    if bundle.get("pendingProofKey") != key:
        return error_response(400, "Upload key does not match an active upload for this bundle.")
    pending_exp = bundle.get("pendingProofExpiresAt") or ""
    if not pending_exp or pending_exp <= now_iso():
        return error_response(409, "Upload link has expired. Please upload the photo again.")
    return error_response(409, "Proof state changed while saving. Please try again.")


def record_proof(event, context):
    """Verify uploaded proof object in S3 and atomically record proof + server timestamp."""
    identity, _, err = require_approved_user(event, (ROLE_VOLUNTEER,))
    if err:
        return err

    bundle_id = get_path_param(event, "id")
    if not bundle_id:
        return error_response(400, "Bundle ID is required.")

    data, err = parse_json_body(event)
    if err:
        return err

    key = data.get("key")
    if not isinstance(key, str) or not key.strip() or not key.startswith(f"proofs/{bundle_id}/"):
        return error_response(400, "A valid proof key for this bundle is required.")
    key = key.strip()

    location_status = str(data.get("locationStatus") or "").strip().lower()
    if location_status not in PROOF_LOCATION_STATUSES:
        return error_response(
            400,
            "locationStatus must be 'provided', 'denied', or 'unavailable'.",
        )

    lat_dec = None
    lng_dec = None
    acc_dec = None
    if location_status == "provided":
        lat_dec, err = _parse_decimal_coord(data.get("lat"), -90.0, 90.0, "Latitude")
        if err:
            return err
        lng_dec, err = _parse_decimal_coord(data.get("lng"), -180.0, 180.0, "Longitude")
        if err:
            return err
        acc_dec, err = _parse_optional_accuracy(data.get("accuracyM"))
        if err:
            return err

    bucket = get_proof_bucket()
    if not bucket:
        return error_response(500, "Proof storage bucket is not configured.")

    bundles_table = get_bundles_table()
    bundle = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
    if not bundle or bundle.get("volunteerId") != identity["userId"]:
        return error_response(403, "You do not have access to this bundle.")
    if bundle.get("status") != "claimed":
        return error_response(409, "Proof can only be recorded for claimed bundles.")

    if bundle.get("pendingProofKey") != key:
        return error_response(400, "Upload key does not match an active upload for this bundle.")

    now_ts = now_iso()
    pending_exp = bundle.get("pendingProofExpiresAt") or ""
    if not pending_exp or pending_exp <= now_ts:
        return error_response(409, "Upload link has expired. Please upload the photo again.")

    expected_ct = str(bundle.get("pendingProofContentType") or "").strip().lower()

    # Verify the object really exists in S3 and matches allowed type and size.
    try:
        head = get_s3_client(public=False).head_object(Bucket=bucket, Key=key)
    except ClientError as exc:
        code = str(exc.response.get("Error", {}).get("Code", ""))
        if code in ("404", "NoSuchKey", "NotFound", "403"):
            return error_response(400, "Uploaded proof photo could not be found. Please upload again.")
        print(f"record_proof head_object error: {exc}")
        return error_response(500, "Could not verify uploaded proof photo.")

    content_length = int(head.get("ContentLength", 0) or 0)
    if content_length <= 0 or content_length > PROOF_MAX_BYTES:
        return error_response(400, "Uploaded proof photo exceeds the 3 MB size limit.")

    actual_ct = str(head.get("ContentType") or "").split(";")[0].strip().lower()
    if actual_ct not in PROOF_ALLOWED_CONTENT_TYPES or (expected_ct and actual_ct != expected_ct):
        return error_response(400, "Uploaded proof photo has an unsupported content type.")

    set_parts = [
        "proofPhotoKey = :key",
        "proofAt = :now",
        "proofLocationStatus = :locStatus",
        "lastUpdated = :now",
    ]
    remove_parts = [
        "pendingProofKey",
        "pendingProofContentType",
        "pendingProofIssuedAt",
        "pendingProofExpiresAt",
    ]
    expr_values = {
        ":key": key,
        ":now": now_ts,
        ":locStatus": location_status,
        ":claimed": "claimed",
        ":vid": identity["userId"],
    }

    if location_status == "provided":
        set_parts.extend(["proofLat = :lat", "proofLng = :lng"])
        expr_values[":lat"] = lat_dec
        expr_values[":lng"] = lng_dec
        if acc_dec is not None:
            set_parts.append("proofAccuracyM = :acc")
            expr_values[":acc"] = acc_dec
        else:
            remove_parts.append("proofAccuracyM")
    else:
        remove_parts.extend(["proofLat", "proofLng", "proofAccuracyM"])

    update_expr = f"SET {', '.join(set_parts)} REMOVE {', '.join(remove_parts)}"

    try:
        res = bundles_table.update_item(
            Key={"id": bundle_id},
            UpdateExpression=update_expr,
            ConditionExpression=(
                "attribute_exists(id) AND #s = :claimed AND volunteerId = :vid "
                "AND pendingProofKey = :key AND pendingProofExpiresAt > :now"
            ),
            ExpressionAttributeNames={"#s": "status"},
            ExpressionAttributeValues=expr_values,
            ReturnValues="ALL_NEW",
        )
        msg = (
            "Photo saved with location."
            if location_status == "provided"
            else f"Photo saved (location {location_status})."
        )
        return json_response(
            200,
            {
                "message": msg,
                "bundle": trim_bundle_for_viewer(res["Attributes"], identity),
            },
        )
    except ClientError as exc:
        if is_conditional_check_failed(exc):
            latest = bundles_table.get_item(Key={"id": bundle_id}).get("Item")
            return _classify_record_race(latest, identity, key)
        print(f"record_proof DynamoDB error: {exc}")
        return error_response(500, "Could not save proof metadata. Please try again.")


def get_proof(event, context):
    """Return a short-lived presigned view URL and coordinates for authorized owners/admin."""
    identity, _, err = require_approved_user(event, (ROLE_VOLUNTEER, ROLE_SHELTER, ROLE_ADMIN))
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
        role = identity.get("role")
        if role == ROLE_VOLUNTEER:
            if bundle.get("volunteerId") != identity["userId"]:
                return error_response(403, "You do not have access to this bundle.")
        elif role == ROLE_SHELTER:
            if not req or req.get("shelterUserId") != identity["userId"]:
                return error_response(403, "You do not have access to this bundle.")
        else:
            return error_response(403, "You do not have access to this bundle.")

    photo_key = bundle.get("proofPhotoKey")
    if not photo_key:
        return error_response(404, "No proof photo has been uploaded for this delivery.")

    bucket = get_proof_bucket()
    if not bucket:
        return error_response(500, "Proof storage bucket is not configured.")

    try:
        get_s3_client(public=False).head_object(Bucket=bucket, Key=photo_key)
    except ClientError as exc:
        code = str(exc.response.get("Error", {}).get("Code", ""))
        if code in ("404", "NoSuchKey", "NotFound", "403"):
            return error_response(404, "Proof photo is no longer available.")
        print(f"get_proof head_object error: {exc}")
        return error_response(500, "Could not load proof photo.")

    try:
        view_url = get_s3_client(public=True).generate_presigned_url(
            "get_object",
            Params={"Bucket": bucket, "Key": photo_key},
            ExpiresIn=PROOF_URL_TTL_SECONDS,
        )
    except Exception as exc:
        print(f"get_proof presign error: {exc}")
        return error_response(500, "Could not generate photo view link.")

    return json_response(
        200,
        {
            "viewUrl": view_url,
            "expiresInSeconds": PROOF_URL_TTL_SECONDS,
            "proofAt": bundle.get("proofAt"),
            "proofLocationStatus": bundle.get("proofLocationStatus"),
            "proofLat": bundle.get("proofLat"),
            "proofLng": bundle.get("proofLng"),
            "proofAccuracyM": bundle.get("proofAccuracyM"),
        },
    )
