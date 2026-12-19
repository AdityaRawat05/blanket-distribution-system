"""Seed realistic Indian city Users, Bundles, and Requests in DynamoDB.

Reseeding clears old unauthenticated test data so all items follow the new schema
(Users profiles, donorId on donated bundles, shelterUserId on shelter requests).
"""

import argparse
from datetime import datetime, timezone
import hashlib
import os
import secrets
import uuid
import boto3


def now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def hash_password(password: str) -> str:
    """Match backend/src/auth/local_auth.py scrypt password hash format."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt${salt.hex()}${digest.hex()}"


def get_dynamodb_resource():
    """Connect to DynamoDB (LocalStack when DYNAMODB_ENDPOINT is set, else AWS)."""
    region = os.environ.get("AWS_REGION", "ap-south-1")
    endpoint = os.environ.get("DYNAMODB_ENDPOINT", "").strip()
    kwargs = {"region_name": region}
    if endpoint:
        kwargs["endpoint_url"] = endpoint
        kwargs["aws_access_key_id"] = os.environ.get("AWS_ACCESS_KEY_ID", "test")
        kwargs["aws_secret_access_key"] = os.environ.get("AWS_SECRET_ACCESS_KEY", "test")
    return boto3.resource("dynamodb", **kwargs)


def clear_table(table, key_name: str = "id") -> int:
    """Delete all items from a DynamoDB table (used with --reset)."""
    deleted = 0
    scan = table.scan(ProjectionExpression=key_name)
    with table.batch_writer() as batch:
        for item in scan.get("Items", []):
            batch.delete_item(Key={key_name: item[key_name]})
            deleted += 1
        while "LastEvaluatedKey" in scan:
            scan = table.scan(
                ProjectionExpression=key_name,
                ExclusiveStartKey=scan["LastEvaluatedKey"],
            )
            for item in scan.get("Items", []):
                batch.delete_item(Key={key_name: item[key_name]})
                deleted += 1
    return deleted


def build_seed_data(include_local_users: bool) -> tuple[list[dict], list[dict], list[dict]]:
    """Return (users, bundles, requests) with realistic Bengaluru winter relief data."""
    ts = now_iso()

    admin_id = "seed-admin-01"
    donor_id = "seed-donor-01"
    volunteer_id = "seed-volunteer-01"
    shelter_asha_id = "seed-shelter-asha"
    shelter_sneha_id = "seed-shelter-sneha"
    shelter_pending_id = "seed-shelter-pending"

    users_data = []
    if include_local_users:
        demo_pw = hash_password("Blanket123!")
        users_data = [
            {
                "userId": admin_id,
                "name": "Meera Nair (Coordinator)",
                "email": "admin@blanketrun.local",
                "role": "admin",
                "status": "approved",
                "passwordHash": demo_pw,
                "createdAt": ts,
                "lastUpdated": ts,
            },
            {
                "userId": donor_id,
                "name": "Rohan Sharma",
                "email": "donor@blanketrun.local",
                "role": "donor",
                "status": "approved",
                "passwordHash": demo_pw,
                "createdAt": ts,
                "lastUpdated": ts,
            },
            {
                "userId": volunteer_id,
                "name": "Aarav Patel",
                "email": "volunteer@blanketrun.local",
                "role": "volunteer",
                "status": "approved",
                "passwordHash": demo_pw,
                "createdAt": ts,
                "lastUpdated": ts,
            },
            {
                "userId": shelter_asha_id,
                "name": "Priya Kulkarni",
                "email": "asha@blanketrun.local",
                "role": "shelter",
                "status": "approved",
                "organizationName": "Asha Night Shelter (Shivajinagar)",
                "passwordHash": demo_pw,
                "createdAt": ts,
                "lastUpdated": ts,
            },
            {
                "userId": shelter_sneha_id,
                "name": "Karthik Rao",
                "email": "sneha@blanketrun.local",
                "role": "shelter",
                "status": "approved",
                "organizationName": "Sneha Winter Care Home (Majestic)",
                "passwordHash": demo_pw,
                "createdAt": ts,
                "lastUpdated": ts,
            },
            {
                "userId": shelter_pending_id,
                "name": "Ananya Verma",
                "email": "pending@blanketrun.local",
                "role": "shelter",
                "status": "pending",
                "organizationName": "Jyoti Night Shelter (Hebbal)",
                "passwordHash": demo_pw,
                "createdAt": ts,
                "lastUpdated": ts,
            },
        ]

    asha_open_req_id = str(uuid.uuid4())
    closed_req_id = str(uuid.uuid4())

    requests_data = [
        {
            "id": asha_open_req_id,
            "shelterName": "Asha Night Shelter (Shivajinagar)",
            "shelterUserId": shelter_asha_id,
            "itemType": "blanket",
            "quantityNeeded": 20,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "shelterName": "Sneha Winter Care Home (Majestic)",
            "shelterUserId": shelter_sneha_id,
            "itemType": "jacket",
            "quantityNeeded": 30,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "shelterName": "Asha Night Shelter (Shivajinagar)",
            "shelterUserId": shelter_asha_id,
            "itemType": "blanket",
            "quantityNeeded": 40,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "shelterName": "Sneha Winter Care Home (Majestic)",
            "shelterUserId": shelter_sneha_id,
            "itemType": "jacket",
            "quantityNeeded": 25,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": closed_req_id,
            "shelterName": "Asha Night Shelter (Shivajinagar)",
            "shelterUserId": shelter_asha_id,
            "itemType": "blanket",
            "quantityNeeded": 0,
            "status": "closed",
            "lastUpdated": ts,
        },
    ]

    bundles_data = [
        {
            "id": str(uuid.uuid4()),
            "collectionPoint": "Indiranagar Metro Gate 2",
            "itemType": "blanket",
            "quantity": 50,
            "status": "available",
            "donorId": donor_id,
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "collectionPoint": "Koramangala 4th Block BDA Complex",
            "itemType": "jacket",
            "quantity": 35,
            "status": "available",
            "donorId": donor_id,
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "collectionPoint": "Jayanagar 4th Block Shopping Complex",
            "itemType": "blanket",
            "quantity": 25,
            "status": "available",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "collectionPoint": "Malleswaram 8th Cross Hall",
            "itemType": "jacket",
            "quantity": 40,
            "status": "available",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "collectionPoint": "HSR Layout Sector 2 Park",
            "itemType": "blanket",
            "quantity": 18,
            "status": "available",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "collectionPoint": "Domlur Community Drop-off",
            "itemType": "blanket",
            "quantity": 15,
            "status": "claimed",
            "donorId": donor_id,
            "volunteerId": volunteer_id,
            "assignedRequestId": asha_open_req_id,
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "collectionPoint": "MG Road Church Street Drop-off",
            "itemType": "blanket",
            "quantity": 12,
            "status": "delivered",
            "donorId": donor_id,
            "volunteerId": volunteer_id,
            "assignedRequestId": closed_req_id,
            "deliveredAt": ts,
            "deliveryConfirmedAt": ts,
            "lastUpdated": ts,
        },
    ]

    return users_data, bundles_data, requests_data


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed Blanket Run DynamoDB tables.")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Clear existing items before seeding.",
    )
    parser.add_argument(
        "--skip-users",
        action="store_true",
        help="Do not seed local passwordHash users (use in AWS Cognito mode).",
    )
    args = parser.parse_args()

    bundles_table_name = os.environ.get("BUNDLES_TABLE", "Bundles")
    requests_table_name = os.environ.get("REQUESTS_TABLE", "Requests")
    users_table_name = os.environ.get("USERS_TABLE", "Users")

    ddb = get_dynamodb_resource()
    bundles_table = ddb.Table(bundles_table_name)
    requests_table = ddb.Table(requests_table_name)
    users_table = ddb.Table(users_table_name)

    if args.reset:
        b_del = clear_table(bundles_table, "id")
        r_del = clear_table(requests_table, "id")
        u_del = 0 if args.skip_users else clear_table(users_table, "userId")
        print(f"Cleared {b_del} bundles, {r_del} requests, {u_del} users.")

    users_list, bundles, requests_list = build_seed_data(include_local_users=not args.skip_users)

    if users_list:
        with users_table.batch_writer() as batch:
            for item in users_list:
                batch.put_item(Item=item)

    with bundles_table.batch_writer() as batch:
        for item in bundles:
            batch.put_item(Item=item)

    with requests_table.batch_writer() as batch:
        for item in requests_list:
            batch.put_item(Item=item)

    print(
        f"Seeded {len(users_list)} users into '{users_table_name}', "
        f"{len(bundles)} bundles into '{bundles_table_name}', "
        f"and {len(requests_list)} requests into '{requests_table_name}'."
    )
    if users_list:
        print("Local dev demo password for all seeded accounts: Blanket123!")


if __name__ == "__main__":
    main()
