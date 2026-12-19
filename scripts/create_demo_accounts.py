"""Create ready-made Cognito demo users (donor, volunteer, approved shelter) for AWS production.

Reads permanent passwords strictly from environment variables (never hard-coded)
and never creates or promotes admin accounts.

Usage (PowerShell):
  $env:COGNITO_USER_POOL_ID = "ap-south-1_..."
  $env:COGNITO_CLIENT_ID = "..."
  $env:USERS_TABLE = "blanket-run-prod-UsersTable-..."
  $env:DEMO_DONOR_PASSWORD = "..."
  $env:DEMO_VOLUNTEER_PASSWORD = "..."
  $env:DEMO_SHELTER_PASSWORD = "..."
  python scripts/create_demo_accounts.py
"""

from datetime import datetime, timezone
import os
import sys
import boto3


def require_env(name: str) -> str:
    val = os.environ.get(name, "").strip()
    if not val:
        raise RuntimeError(f"Required environment variable '{name}' is not set.")
    return val


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def ensure_cognito_demo_user(
    idp,
    users_table,
    pool_id: str,
    client_id: str,
    *,
    email: str,
    name: str,
    role: str,
    password: str,
    organization_name: str | None = None,
) -> str:
    """Create (or reset password for) a confirmed Cognito non-admin user and approved profile."""
    if role not in ("donor", "volunteer", "shelter"):
        raise ValueError(f"Unsupported demo role: {role}")

    attrs = [
        {"Name": "email", "Value": email},
        {"Name": "name", "Value": name},
        {"Name": "custom:requestedRole", "Value": role},
    ]
    if role == "shelter" and organization_name:
        attrs.append({"Name": "custom:organizationName", "Value": organization_name})

    try:
        res = idp.sign_up(
            ClientId=client_id,
            Username=email,
            Password=password,
            UserAttributes=attrs,
        )
        sub = res["UserSub"]
        idp.admin_confirm_sign_up(UserPoolId=pool_id, Username=email)
    except idp.exceptions.UsernameExistsException:
        info = idp.admin_get_user(UserPoolId=pool_id, Username=email)
        user_attrs = {a["Name"]: a["Value"] for a in info["UserAttributes"]}
        sub = user_attrs["sub"]
        idp.admin_set_user_password(
            UserPoolId=pool_id,
            Username=email,
            Password=password,
            Permanent=True,
        )

    idp.admin_update_user_attributes(
        UserPoolId=pool_id,
        Username=email,
        UserAttributes=[{"Name": "email_verified", "Value": "true"}],
    )

    ts = now_iso()
    profile = {
        "userId": sub,
        "name": name,
        "email": email,
        "role": role,
        "status": "approved",
        "createdAt": ts,
        "lastUpdated": ts,
    }
    if role == "shelter" and organization_name:
        profile["organizationName"] = organization_name

    users_table.put_item(Item=profile)
    return sub


def main() -> None:
    region = os.environ.get("AWS_REGION", "ap-south-1").strip() or "ap-south-1"
    pool_id = require_env("COGNITO_USER_POOL_ID")
    client_id = require_env("COGNITO_CLIENT_ID")
    users_table_name = require_env("USERS_TABLE")

    donor_pw = require_env("DEMO_DONOR_PASSWORD")
    volunteer_pw = require_env("DEMO_VOLUNTEER_PASSWORD")
    shelter_pw = require_env("DEMO_SHELTER_PASSWORD")

    donor_email = os.environ.get("DEMO_DONOR_EMAIL", "donor@blanketrun.in").strip().lower()
    volunteer_email = os.environ.get("DEMO_VOLUNTEER_EMAIL", "volunteer@blanketrun.in").strip().lower()
    shelter_email = os.environ.get("DEMO_SHELTER_EMAIL", "asha@blanketrun.in").strip().lower()
    shelter_org = os.environ.get("DEMO_SHELTER_ORG", "Asha Night Shelter (Shivajinagar)").strip()

    idp = boto3.client("cognito-idp", region_name=region)
    users_table = boto3.resource("dynamodb", region_name=region).Table(users_table_name)

    specs = [
        {
            "email": donor_email,
            "name": "Rohan Sharma",
            "role": "donor",
            "password": donor_pw,
            "organization_name": None,
        },
        {
            "email": volunteer_email,
            "name": "Aarav Patel",
            "role": "volunteer",
            "password": volunteer_pw,
            "organization_name": None,
        },
        {
            "email": shelter_email,
            "name": "Priya Kulkarni",
            "role": "shelter",
            "password": shelter_pw,
            "organization_name": shelter_org,
        },
    ]

    for spec in specs:
        sub = ensure_cognito_demo_user(idp, users_table, pool_id, client_id, **spec)
        print(f"Ready: {spec['role']} -> {spec['email']} (sub={sub})")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)
