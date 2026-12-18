"""Create the local DynamoDB tables (Bundles, Requests, and Users) in LocalStack."""

import os
import boto3
from botocore.exceptions import ClientError

REGION = os.environ.get("AWS_REGION", "ap-south-1")
ENDPOINT_URL = os.environ.get("DYNAMODB_ENDPOINT", "http://localhost:4566")
BUNDLES_TABLE = os.environ.get("BUNDLES_TABLE", "Bundles")
REQUESTS_TABLE = os.environ.get("REQUESTS_TABLE", "Requests")
USERS_TABLE = os.environ.get("USERS_TABLE", "Users")


def create_table_if_missing(client, table_name: str, **create_kwargs) -> None:
    """Create a DynamoDB table if it does not already exist."""
    try:
        client.describe_table(TableName=table_name)
        print(f"Table '{table_name}' already exists.")
        return
    except ClientError as exc:
        if exc.response["Error"]["Code"] != "ResourceNotFoundException":
            raise

    client.create_table(TableName=table_name, BillingMode="PAY_PER_REQUEST", **create_kwargs)
    print(f"Created table '{table_name}' in {REGION} ({ENDPOINT_URL}).")


def main() -> None:
    client = boto3.client(
        "dynamodb",
        region_name=REGION,
        endpoint_url=ENDPOINT_URL,
        aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID", "test"),
        aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY", "test"),
    )

    simple_id_schema = {
        "KeySchema": [{"AttributeName": "id", "KeyType": "HASH"}],
        "AttributeDefinitions": [{"AttributeName": "id", "AttributeType": "S"}],
    }
    create_table_if_missing(client, BUNDLES_TABLE, **simple_id_schema)
    create_table_if_missing(client, REQUESTS_TABLE, **simple_id_schema)

    create_table_if_missing(
        client,
        USERS_TABLE,
        KeySchema=[{"AttributeName": "userId", "KeyType": "HASH"}],
        AttributeDefinitions=[
            {"AttributeName": "userId", "AttributeType": "S"},
            {"AttributeName": "email", "AttributeType": "S"},
        ],
        GlobalSecondaryIndexes=[
            {
                "IndexName": "EmailIndex",
                "KeySchema": [{"AttributeName": "email", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
    )

    tables = client.list_tables().get("TableNames", [])
    print("Current DynamoDB tables:", tables)


if __name__ == "__main__":
    main()
