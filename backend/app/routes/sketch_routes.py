"""
sketch_routes.py — Sketch history CRUD and public user profile endpoints.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import get_current_user
from ..db import (
    delete_sketch,
    get_sketch,
    get_sketches_by_user,
    get_user_by_username,
    save_sketch,
)
from ..schemas import SaveSketchRequest

router = APIRouter(prefix="/api", tags=["sketches"])


@router.post("/sketches")
async def save_sketch_endpoint(
    req: SaveSketchRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    """Save a completed sketch."""
    item = save_sketch(
        user_id=user["user_id"],
        prompt=req.prompt,
        mode=req.mode,
        model=req.model,
        token_usage=req.token_usage,
        status=req.status,
        error=req.error,
        p5_code=req.p5_code,
        target_image_url=req.target_image_url,
        render_image_url=req.render_image_url,
        iterations=req.iterations,
        event_log=req.event_log,
    )
    return {"sketch_id": item["sketch_id"], "created_at": item["created_at"]}


@router.get("/sketches")
async def list_own_sketches(
    page: int = 1,
    limit: int = 10,
    user: dict[str, Any] = Depends(get_current_user),
):
    """Get the authenticated user's sketches (paginated)."""
    limit = min(limit, 50)
    return get_sketches_by_user(user["user_id"], page=page, limit=limit)


@router.get("/sketches/{sketch_id}")
async def get_sketch_detail(
    sketch_id: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    """Get a single sketch (must belong to user)."""
    item = get_sketch(sketch_id, user["user_id"])
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sketch not found")
    return item


@router.delete("/sketches/{sketch_id}")
async def delete_sketch_endpoint(
    sketch_id: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    """Delete a sketch (must belong to user)."""
    item = get_sketch(sketch_id, user["user_id"])
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sketch not found")
    delete_sketch(sketch_id, user["user_id"])
    return {"ok": True}


@router.get("/users/{username}")
async def get_public_profile(username: str):
    """Public user profile (no auth required)."""
    user = get_user_by_username(username)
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
    user = get_user_by_username(username)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    limit = min(limit, 50)
    result = get_sketches_by_user(user["user_id"], page=page, limit=limit)
    # Strip p5_code from public responses for space
    result["items"] = [
        {k: v for k, v in item.items() if k != "p5_code"} for item in result["items"]
    ]
    return result
