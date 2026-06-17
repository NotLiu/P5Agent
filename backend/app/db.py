"""
db.py — DynamoDB client and CRUD helpers for users and sketches.
"""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

_dynamo = None


def _get_dynamo():
    global _dynamo
    if _dynamo is None:
        kwargs: dict[str, Any] = {
            "region_name": os.getenv("AWS_REGION", "us-east-1"),
        }
        # Support DynamoDB Local for development
        endpoint_url = os.getenv("AWS_ENDPOINT_URL")
        if endpoint_url:
            kwargs["endpoint_url"] = endpoint_url
        _dynamo = boto3.resource("dynamodb", **kwargs)
    return _dynamo


def _users_table():
    table_name = os.getenv("DYNAMODB_USERS_TABLE", "p5agent-users")
    return _get_dynamo().Table(table_name)


def _sketches_table():
    table_name = os.getenv("DYNAMODB_SKETCHES_TABLE", "p5agent-sketches")
    return _get_dynamo().Table(table_name)


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------


def create_user(email: str, username: str, password_hash: str, display_name: str) -> dict[str, Any]:
    user_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    item = {
        "user_id": user_id,
        "email": email,
        "username": username,
        "password_hash": password_hash,
        "display_name": display_name,
        "created_at": now,
        "updated_at": now,
    }
    _users_table().put_item(Item=item)
    return item


def get_user_by_id(user_id: str) -> dict[str, Any] | None:
    resp = _users_table().get_item(Key={"user_id": user_id})
    return resp.get("Item")


def get_user_by_email(email: str) -> dict[str, Any] | None:
    resp = _users_table().query(
        IndexName="email-index",
        KeyConditionExpression=Key("email").eq(email),
    )
    items = resp.get("Items", [])
    return items[0] if items else None


def get_user_by_username(username: str) -> dict[str, Any] | None:
    resp = _users_table().query(
        IndexName="username-index",
        KeyConditionExpression=Key("username").eq(username),
    )
    items = resp.get("Items", [])
    return items[0] if items else None


def update_user(user_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
    updates["updated_at"] = datetime.now(timezone.utc).isoformat()
    expr_parts = []
    attr_names = {}
    attr_values = {}
    for i, (k, v) in enumerate(updates.items()):
        placeholder = f"#k{i}"
        value_placeholder = f":v{i}"
        expr_parts.append(f"{placeholder} = {value_placeholder}")
        attr_names[placeholder] = k
        attr_values[value_placeholder] = v

    resp = _users_table().update_item(
        Key={"user_id": user_id},
        UpdateExpression="SET " + ", ".join(expr_parts),
        ExpressionAttributeNames=attr_names,
        ExpressionAttributeValues=attr_values,
        ReturnValues="ALL_NEW",
    )
    return resp.get("Attributes")


# ---------------------------------------------------------------------------
# Sketches
# ---------------------------------------------------------------------------


def save_sketch(
    user_id: str,
    prompt: str,
    mode: str,
    model: str,
    token_usage: int,
    status: str,
    error: float,
    p5_code: str,
    target_image_url: str | None = None,
    render_image_url: str | None = None,
    iterations: list[dict] | None = None,
    event_log: list[dict] | None = None,
) -> dict[str, Any]:
    sketch_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    item: dict[str, Any] = {
        "sketch_id": sketch_id,
        "user_id": user_id,
        "prompt": prompt,
        "mode": mode,
        "model": model,
        "token_usage": token_usage,
        "status": status,
        "error": str(error),
        "p5_code": p5_code,
        "created_at": now,
    }
    if target_image_url:
        item["target_image_url"] = target_image_url
    if render_image_url:
        item["render_image_url"] = render_image_url
    if iterations:
        item["iterations"] = _sanitize_for_dynamo(iterations)
    if event_log:
        item["event_log"] = _sanitize_for_dynamo(event_log)
    _sketches_table().put_item(Item=item)
    return item


def _sanitize_for_dynamo(obj: Any) -> Any:
    """Recursively convert float -> Decimal so DynamoDB accepts the data."""
    if isinstance(obj, float):
        return Decimal(str(obj))
    if isinstance(obj, dict):
        return {k: _sanitize_for_dynamo(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_sanitize_for_dynamo(v) for v in obj]
    return obj


def get_sketches_by_user(user_id: str, page: int = 1, limit: int = 10) -> dict[str, Any]:
    """Returns paginated sketches for a user, sorted by created_at descending."""
    resp = _sketches_table().query(
        IndexName="user_id-index",
        KeyConditionExpression=Key("user_id").eq(user_id),
        ScanIndexForward=False,
    )
    items = resp.get("Items", [])
    # Sort by created_at descending (DynamoDB doesn't guarantee sort on GSI without sort key)
    items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    total = len(items)
    total_pages = max(1, (total + limit - 1) // limit)
    start = (page - 1) * limit
    end = start + limit
    return {
        "items": items[start:end],
        "page": page,
        "total_pages": total_pages,
        "total": total,
    }


def get_sketch(sketch_id: str, user_id: str) -> dict[str, Any] | None:
    resp = _sketches_table().get_item(Key={"sketch_id": sketch_id, "user_id": user_id})
    return resp.get("Item")


def delete_sketch(sketch_id: str, user_id: str) -> bool:
    _sketches_table().delete_item(Key={"sketch_id": sketch_id, "user_id": user_id})
    return True
