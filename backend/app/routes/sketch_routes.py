"""
sketch_routes.py — Sketch history CRUD and public user profile endpoints.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import get_current_user, get_optional_user
from ..db import (
    delete_sketch,
    get_sketch,
    get_sketch_public,
    get_sketches_by_user,
    get_user_by_username,
)

router = APIRouter(prefix="/api", tags=["sketches"])


@router.get("/sketches")
async def list_own_sketches(
    page: int = 1,
    limit: int = 10,
    user: dict[str, Any] = Depends(get_current_user),
):
    """Get the authenticated user's sketches (paginated)."""
    limit = min(limit, 50)
    return await get_sketches_by_user(user["user_id"], page=page, limit=limit)


@router.get("/sketches/{sketch_id}")
async def get_sketch_detail(
    sketch_id: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    """Get a single sketch (must belong to user)."""
    item = await get_sketch(sketch_id, user["user_id"])
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sketch not found")
    return item


@router.delete("/sketches/{sketch_id}")
async def delete_sketch_endpoint(
    sketch_id: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    """Delete a sketch (must belong to user)."""
    item = await get_sketch(sketch_id, user["user_id"])
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sketch not found")
    await delete_sketch(sketch_id, user["user_id"])
    return {"ok": True}


@router.get("/sketches/{sketch_id}/public")
async def get_sketch_public_endpoint(
    sketch_id: str,
    user: dict[str, Any] | None = Depends(get_optional_user),
):
    """Public sketch access — no auth required, returns is_owner flag."""
    item = await get_sketch_public(sketch_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sketch not found")
    is_owner = user is not None and str(user["user_id"]) == str(item["user_id"])
    return {**item, "is_owner": is_owner}


@router.get("/users/{username}")
async def get_public_profile(username: str):
    """Public user profile (no auth required)."""
    user = await get_user_by_username(username)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return {
        "username": user["username"],
        "display_name": user.get("display_name", user["username"]),
        "created_at": user.get("created_at"),
    }


@router.get("/users/{username}/sketches")
async def get_user_sketches_public(username: str, page: int = 1, limit: int = 10):
    """Public sketch history for a user (paginated, excludes p5_code)."""
    user = await get_user_by_username(username)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    limit = min(limit, 50)
    result = await get_sketches_by_user(user["user_id"], page=page, limit=limit)
    # Strip p5_code from public responses for space
    result["items"] = [
        {k: v for k, v in item.items() if k != "p5_code"} for item in result["items"]
    ]
    return result
