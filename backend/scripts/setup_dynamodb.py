#!/usr/bin/env python3
"""
setup_dynamodb.py — Create the DynamoDB tables for P5Agent.

Works against both DynamoDB Local and AWS cloud. Reads config from
environment variables (or .env via dotenv).

Usage:
    python scripts/setup_dynamodb.py          # uses .env settings
    python scripts/setup_dynamodb.py --local  # forces local endpoint (http://localhost:8787)
"""

from __future__ import annotations

import argparse
import os
import sys

import boto3
from botocore.exceptions import ClientError
from dotenv import load_dotenv

load_dotenv()


def get_client(local: bool = False):
    kwargs = {"region_name": os.getenv("AWS_REGION", "us-east-1")}
    endpoint = os.getenv("AWS_ENDPOINT_URL")
    if local:
        endpoint = endpoint or "http://localhost:8787"
    if endpoint:
        kwargs["endpoint_url"] = endpoint
    return boto3.client("dynamodb", **kwargs)


def create_users_table(client, table_name: str):
    try:
        client.create_table(
            TableName=table_name,
            AttributeDefinitions=[
                {"AttributeName": "user_id", "AttributeType": "S"},
                {"AttributeName": "email", "AttributeType": "S"},
                {"AttributeName": "username", "AttributeType": "S"},
            ],
            KeySchema=[{"AttributeName": "user_id", "KeyType": "HASH"}],
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "email-index",
                    "KeySchema": [{"AttributeName": "email", "KeyType": "HASH"}],
                    "Projection": {"ProjectionType": "ALL"},
                    "ProvisionedThroughput": {"ReadCapacityUnits": 5, "WriteCapacityUnits": 5},
                },
                {
                    "IndexName": "username-index",
                    "KeySchema": [{"AttributeName": "username", "KeyType": "HASH"}],
                    "Projection": {"ProjectionType": "ALL"},
                    "ProvisionedThroughput": {"ReadCapacityUnits": 5, "WriteCapacityUnits": 5},
                },
            ],
            ProvisionedThroughput={"ReadCapacityUnits": 5, "WriteCapacityUnits": 5},
        )
        print(f"  Created table: {table_name}")
    except ClientError as e:
        if e.response["Error"]["Code"] == "ResourceInUseException":
            print(f"  Table already exists: {table_name}")
        else:
            raise


def create_sketches_table(client, table_name: str):
    try:
        client.create_table(
            TableName=table_name,
            AttributeDefinitions=[
                {"AttributeName": "sketch_id", "AttributeType": "S"},
                {"AttributeName": "user_id", "AttributeType": "S"},
                {"AttributeName": "created_at", "AttributeType": "S"},
            ],
            KeySchema=[
                {"AttributeName": "sketch_id", "KeyType": "HASH"},
                {"AttributeName": "user_id", "KeyType": "RANGE"},
            ],
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "user_id-index",
                    "KeySchema": [
                        {"AttributeName": "user_id", "KeyType": "HASH"},
                        {"AttributeName": "created_at", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                    "ProvisionedThroughput": {"ReadCapacityUnits": 5, "WriteCapacityUnits": 5},
                },
            ],
            ProvisionedThroughput={"ReadCapacityUnits": 5, "WriteCapacityUnits": 5},
        )
        print(f"  Created table: {table_name}")
    except ClientError as e:
        if e.response["Error"]["Code"] == "ResourceInUseException":
            print(f"  Table already exists: {table_name}")
        else:
            raise


def main():
    parser = argparse.ArgumentParser(description="Set up DynamoDB tables for P5Agent")
    parser.add_argument("--local", action="store_true", help="Use DynamoDB Local (localhost:8787)")
    args = parser.parse_args()

    users_table = os.getenv("DYNAMODB_USERS_TABLE", "p5agent-users")
    sketches_table = os.getenv("DYNAMODB_SKETCHES_TABLE", "p5agent-sketches")

    client = get_client(local=args.local)
    endpoint = client.meta.endpoint_url
    print(f"Setting up DynamoDB tables at: {endpoint}")

    create_users_table(client, users_table)
    create_sketches_table(client, sketches_table)

    # Verify
    tables = client.list_tables()["TableNames"]
    print(f"\nTables present: {tables}")
    print("Done!")


if __name__ == "__main__":
    main()
