"""Shared DynamoDB, HTTP response, time, and validation helpers for Blanket Run."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
import os
import re
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

VALID_ITEM_TYPES = ("blanket", "jacket")
HANDOVER_TTL_SECONDS = 10 * 60
HANDOVER_COOLDOWN_SECONDS = 30
MAX_HANDOVER_ATTEMPTS = 5
PROOF_URL_TTL_SECONDS = 5 * 60
PROOF_MAX_BYTES = 3 * 1024 * 1024
PROOF_ALLOWED_CONTENT_TYPES = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}
PROOF_LOCATION_STATUSES = ("provided", "denied", "unavailable")

PUBLIC_USER_FIELDS = (
    "userId",
    "name",
    "email",
    "role",
    "status",
    "organizationName",
    "createdAt",
    "lastUpdated",
)

_dynamo_resource = None
_dynamo_client = None


def get_region() -> str:
    """Return the configured AWS region."""
    return os.environ.get("AWS_REGION", "ap-south-1")


def get_endpoint_url() -> str:
    """Return optional custom DynamoDB endpoint (used for LocalStack)."""
    return os.environ.get("DYNAMODB_ENDPOINT", "").strip()


def _client_kwargs() -> dict:
    kwargs = {"region_name": get_region()}
    endpoint = get_endpoint_url()
    if endpoint:
        kwargs["endpoint_url"] = endpoint
        kwargs["aws_access_key_id"] = os.environ.get("AWS_ACCESS_KEY_ID", "test")
        kwargs["aws_secret_access_key"] = os.environ.get("AWS_SECRET_ACCESS_KEY", "test")
    return kwargs


def get_dynamodb_resource():
    """Return a cached boto3 DynamoDB resource."""
    global _dynamo_resource
    if _dynamo_resource is None:
        _dynamo_resource = boto3.resource("dynamodb", **_client_kwargs())
    return _dynamo_resource


def get_dynamodb_client():
    """Return a cached boto3 low-level DynamoDB client (for transactions)."""
    global _dynamo_client
    if _dynamo_client is None:
        _dynamo_client = boto3.client("dynamodb", **_client_kwargs())
    return _dynamo_client


def get_bundles_table():
    """Return the DynamoDB Table object for Bundles."""
    return get_dynamodb_resource().Table(os.environ["BUNDLES_TABLE"])


def get_requests_table():
    """Return the DynamoDB Table object for Requests."""
    return get_dynamodb_resource().Table(os.environ["REQUESTS_TABLE"])


def get_users_table():
    """Return the DynamoDB Table object for Users."""
    return get_dynamodb_resource().Table(os.environ["USERS_TABLE"])


def is_proof_required() -> bool:
    """Return True only when REQUIRE_PROOF is explicitly enabled."""
    return os.environ.get("REQUIRE_PROOF", "false").strip().lower() == "true"


def get_proof_bucket() -> str:
    """Return configured S3 bucket name for delivery proofs."""
    return os.environ.get("PROOF_BUCKET", "").strip()


def get_s3_client(public: bool = False):
    """Return a boto3 S3 client.

    - LocalStack (`S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` set): path-style on that endpoint.
    - AWS production (empty endpoint): regional endpoint (`https://s3.<region>.amazonaws.com`)
      with virtual-hosted addressing so presigned POST/GET URLs avoid global redirects.
    """
    region = get_region()
    env_var = "S3_PUBLIC_ENDPOINT" if public else "S3_ENDPOINT"
    endpoint = os.environ.get(env_var, "").strip()
    kwargs = {"region_name": region}
    if endpoint:
        kwargs["endpoint_url"] = endpoint
        kwargs["aws_access_key_id"] = os.environ.get("AWS_ACCESS_KEY_ID", "test")
        kwargs["aws_secret_access_key"] = os.environ.get("AWS_SECRET_ACCESS_KEY", "test")
        kwargs["config"] = Config(signature_version="s3v4", s3={"addressing_style": "path"})
    else:
        kwargs["endpoint_url"] = f"https://s3.{region}.amazonaws.com"
        kwargs["config"] = Config(signature_version="s3v4", s3={"addressing_style": "virtual"})
    return boto3.client("s3", **kwargs)


def now_utc() -> datetime:
    """Return current UTC datetime truncated to whole seconds."""
    return datetime.now(timezone.utc).replace(microsecond=0)


def now_iso() -> str:
    """Return current UTC timestamp in fixed-width ISO-8601 format."""
    return now_utc().isoformat()


def iso_after_seconds(seconds: int) -> str:
    """Return UTC ISO-8601 timestamp `seconds` in the future."""
    return (now_utc() + timedelta(seconds=seconds)).isoformat()


def iso_ago_seconds(seconds: int) -> str:
    """Return UTC ISO-8601 timestamp `seconds` in the past."""
    return (now_utc() - timedelta(seconds=seconds)).isoformat()


def parse_iso_utc(value: str) -> datetime | None:
    """Parse an ISO-8601 UTC string into an aware datetime."""
    if not isinstance(value, str) or not value:
        return None
    try:
        dt = datetime.fromisoformat(value)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def sanitize_user(user: dict) -> dict:
    """Project only safe public user fields; never return passwordHash."""
    return {field: user[field] for field in PUBLIC_USER_FIELDS if field in user}


def _json_default(obj):
    if isinstance(obj, Decimal):
        return int(obj) if obj % 1 == 0 else float(obj)
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")


def json_response(status_code: int, payload: dict | list) -> dict:
    """Build an API Gateway HTTP API JSON response with CORS headers."""
    origin = os.environ.get("CORS_ALLOW_ORIGIN", "*")
    return {
        "statusCode": status_code,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "GET,POST,PATCH,PUT,OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type,Authorization",
        },
        "body": json.dumps(payload, default=_json_default),
    }


def error_response(status_code: int, message: str, extra: dict | None = None) -> dict:
    """Return a consistent JSON error payload."""
    body = {"error": message}
    if extra:
        body.update(extra)
    return json_response(status_code, body)


def get_header(event: dict, name: str) -> str | None:
    """Look up an HTTP header case-insensitively."""
    headers = event.get("headers") or {}
    target = name.lower()
    for key, val in headers.items():
        if isinstance(key, str) and key.lower() == target and isinstance(val, str):
            return val
    return None


def parse_json_body(event: dict) -> tuple[dict | None, dict | None]:
    """Parse API Gateway JSON body. Returns (data, error_response)."""
    raw = event.get("body")
    if not raw:
        return None, error_response(400, "Request body is required.")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None, error_response(400, "Request body must be valid JSON.")
    if not isinstance(data, dict):
        return None, error_response(400, "Request body must be a JSON object.")
    return data, None


def get_path_param(event: dict, name: str) -> str | None:
    """Extract a path parameter safely from an HTTP API event."""
    params = event.get("pathParameters") or {}
    val = params.get(name)
    return val.strip() if isinstance(val, str) and val.strip() else None


def require_non_empty_str(data: dict, field: str, label: str) -> tuple[str | None, dict | None]:
    """Validate that `field` is a non-empty string."""
    val = data.get(field)
    if not isinstance(val, str) or not val.strip():
        return None, error_response(400, f"{label} is required.")
    return val.strip(), None


def validate_item_type(data: dict) -> tuple[str | None, dict | None]:
    """Validate `itemType` is either 'blanket' or 'jacket'."""
    val = data.get("itemType")
    if not isinstance(val, str) or val.strip().lower() not in VALID_ITEM_TYPES:
        return None, error_response(400, "Item type must be 'blanket' or 'jacket'.")
    return val.strip().lower(), None


def parse_whole_int(value, label: str, minimum: int = 1) -> tuple[int | None, dict | None]:
    """Validate that `value` is a whole integer >= minimum (rejects floats, bools, strings)."""
    if isinstance(value, bool):
        return None, error_response(400, f"{label} must be a whole number of at least {minimum}.")

    if isinstance(value, int):
        parsed = value
    elif isinstance(value, str) and re.fullmatch(r"[+-]?\d+", value.strip()):
        parsed = int(value.strip())
    else:
        return None, error_response(400, f"{label} must be a whole number of at least {minimum}.")

    if parsed < minimum:
        return None, error_response(400, f"{label} must be a whole number of at least {minimum}.")
    return parsed, None


def scan_all(table) -> list[dict]:
    """Scan all items from a DynamoDB table handling pagination."""
    items = []
    response = table.scan()
    items.extend(response.get("Items", []))
    while "LastEvaluatedKey" in response:
        response = table.scan(ExclusiveStartKey=response["LastEvaluatedKey"])
        items.extend(response.get("Items", []))
    items.sort(key=lambda x: x.get("lastUpdated", ""), reverse=True)
    return items


def is_conditional_check_failed(exc: ClientError) -> bool:
    """Check if a boto3 ClientError is a DynamoDB ConditionalCheckFailedException."""
    return exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException"
