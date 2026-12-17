"""Seed realistic Indian city collection points, bundles, and shelter requests."""

import argparse
from datetime import datetime, timezone
import os
import uuid
import boto3


def now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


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


def clear_table(table) -> int:
    """Delete all items from a DynamoDB table (used only with --reset)."""
    deleted = 0
    scan = table.scan(ProjectionExpression="id")
    with table.batch_writer() as batch:
        for item in scan.get("Items", []):
            batch.delete_item(Key={"id": item["id"]})
            deleted += 1
        while "LastEvaluatedKey" in scan:
            scan = table.scan(
                ProjectionExpression="id",
                ExclusiveStartKey=scan["LastEvaluatedKey"],
            )
            for item in scan.get("Items", []):
                batch.delete_item(Key={"id": item["id"]})
                deleted += 1
    return deleted


def build_seed_data() -> tuple[list[dict], list[dict]]:
    """Return (bundles, requests) with realistic Bengaluru winter relief data."""
    ts = now_iso()

    closed_req_id = str(uuid.uuid4())

    requests_data = [
        {
            "id": str(uuid.uuid4()),
            "shelterName": "Asha Night Shelter (Shivajinagar)",
            "itemType": "blanket",
            "quantityNeeded": 20,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "shelterName": "Sneha Winter Care Home (Majestic)",
            "itemType": "jacket",
            "quantityNeeded": 30,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "shelterName": "Seva Mandir Shelter (KR Market)",
            "itemType": "blanket",
            "quantityNeeded": 40,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "shelterName": "Umeed Community Shelter (Yeshwanthpur)",
            "itemType": "jacket",
            "quantityNeeded": 25,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "shelterName": "Nirmala Ashray Griha (Ulsoor)",
            "itemType": "blanket",
            "quantityNeeded": 15,
            "status": "open",
            "lastUpdated": ts,
        },
        {
            "id": closed_req_id,
            "shelterName": "Karuna Night Shelter (Shantinagar)",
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
            "lastUpdated": ts,
        },
        {
            "id": str(uuid.uuid4()),
            "collectionPoint": "Koramangala 4th Block BDA Complex",
            "itemType": "jacket",
            "quantity": 35,
            "status": "available",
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
            "collectionPoint": "MG Road Church Street Drop-off",
            "itemType": "blanket",
            "quantity": 12,
            "status": "delivered",
            "volunteerId": "seed-volunteer-01",
            "assignedRequestId": closed_req_id,
            "lastUpdated": ts,
        },
    ]

    return bundles_data, requests_data


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed Blanket Run DynamoDB tables.")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Clear existing items from both tables before seeding.",
    )
    args = parser.parse_args()

    bundles_table_name = os.environ.get("BUNDLES_TABLE", "Bundles")
    requests_table_name = os.environ.get("REQUESTS_TABLE", "Requests")

    ddb = get_dynamodb_resource()
    bundles_table = ddb.Table(bundles_table_name)
    requests_table = ddb.Table(requests_table_name)

    if args.reset:
        b_del = clear_table(bundles_table)
        r_del = clear_table(requests_table)
        print(f"Cleared {b_del} bundles and {r_del} requests.")

    bundles, requests_list = build_seed_data()

    with bundles_table.batch_writer() as batch:
        for item in bundles:
            batch.put_item(Item=item)

    with requests_table.batch_writer() as batch:
        for item in requests_list:
            batch.put_item(Item=item)

    print(
        f"Seeded {len(bundles)} bundles into '{bundles_table_name}' "
        f"and {len(requests_list)} requests into '{requests_table_name}'."
    )


if __name__ == "__main__":
    main()
