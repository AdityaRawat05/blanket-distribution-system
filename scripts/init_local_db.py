"""Create local DynamoDB tables (Bundles, Requests, Users) and private S3 proof bucket in LocalStack."""

import os
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

REGION = os.environ.get("AWS_REGION", "ap-south-1")
ENDPOINT_URL = os.environ.get("DYNAMODB_ENDPOINT", "http://localhost:4566")
S3_ENDPOINT_URL = os.environ.get("S3_ENDPOINT", ENDPOINT_URL)
BUNDLES_TABLE = os.environ.get("BUNDLES_TABLE", "Bundles")
REQUESTS_TABLE = os.environ.get("REQUESTS_TABLE", "Requests")
USERS_TABLE = os.environ.get("USERS_TABLE", "Users")
PROOF_BUCKET = os.environ.get("PROOF_BUCKET", "blanket-run-proofs-local")
FRONTEND_ORIGIN = os.environ.get("FRONTEND_ORIGIN", "http://localhost:5173")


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


def ensure_proof_bucket(s3_client, bucket_name: str, origin: str) -> None:
    """Create private S3 proof bucket if missing and apply public-access block + CORS."""
    exists = False
    try:
        s3_client.head_bucket(Bucket=bucket_name)
        exists = True
        print(f"Bucket '{bucket_name}' already exists.")
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "")
        if code not in ("404", "NoSuchBucket", "NotFound"):
            raise

    if not exists:
        create_kwargs = {"Bucket": bucket_name}
        if REGION != "us-east-1":
            create_kwargs["CreateBucketConfiguration"] = {"LocationConstraint": REGION}
        s3_client.create_bucket(**create_kwargs)
        print(f"Created bucket '{bucket_name}' in {REGION} ({S3_ENDPOINT_URL}).")

    s3_client.put_public_access_block(
        Bucket=bucket_name,
        PublicAccessBlockConfiguration={
            "BlockPublicAcls": True,
            "IgnorePublicAcls": True,
            "BlockPublicPolicy": True,
            "RestrictPublicBuckets": True,
        },
    )
    s3_client.put_bucket_cors(
        Bucket=bucket_name,
        CORSConfiguration={
            "CORSRules": [
                {
                    "AllowedOrigins": [origin],
                    "AllowedMethods": ["GET", "POST", "HEAD"],
                    "AllowedHeaders": ["*"],
                    "ExposeHeaders": ["ETag"],
                    "MaxAgeSeconds": 300,
                }
            ]
        },
    )
    print(f"Configured private access block and CORS ({origin}) on '{bucket_name}'.")


def main() -> None:
    aws_key = os.environ.get("AWS_ACCESS_KEY_ID", "test")
    aws_secret = os.environ.get("AWS_SECRET_ACCESS_KEY", "test")

    ddb_client = boto3.client(
        "dynamodb",
        region_name=REGION,
        endpoint_url=ENDPOINT_URL,
        aws_access_key_id=aws_key,
        aws_secret_access_key=aws_secret,
    )

    simple_id_schema = {
        "KeySchema": [{"AttributeName": "id", "KeyType": "HASH"}],
        "AttributeDefinitions": [{"AttributeName": "id", "AttributeType": "S"}],
    }
    create_table_if_missing(ddb_client, BUNDLES_TABLE, **simple_id_schema)
    create_table_if_missing(ddb_client, REQUESTS_TABLE, **simple_id_schema)

    create_table_if_missing(
        ddb_client,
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

    tables = ddb_client.list_tables().get("TableNames", [])
    print("Current DynamoDB tables:", tables)

    s3_client = boto3.client(
        "s3",
        region_name=REGION,
        endpoint_url=S3_ENDPOINT_URL,
        aws_access_key_id=aws_key,
        aws_secret_access_key=aws_secret,
        config=Config(s3={"addressing_style": "path"}),
    )
    ensure_proof_bucket(s3_client, PROOF_BUCKET, FRONTEND_ORIGIN)


if __name__ == "__main__":
    main()
