"""
auth_routes.py — Registration, login, and profile endpoints.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from ..auth import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from ..db import create_user, get_user_by_email, get_user_by_username, update_user

router = APIRouter(prefix="/api/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    email: str
    username: str
    password: str
    display_name: str = ""


class LoginRequest(BaseModel):
    email: str
    password: str


class UpdateProfileRequest(BaseModel):
    display_name: str | None = None
    email: str | None = None


class AuthResponse(BaseModel):
    token: str
    user: dict[str, Any]


def _sanitize_user(user: dict[str, Any]) -> dict[str, Any]:
    """Remove sensitive fields before returning to client."""
    return {k: v for k, v in user.items() if k != "password_hash"}


@router.post("/register", response_model=AuthResponse)
async def register(req: RegisterRequest):
    if await get_user_by_email(req.email):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")
    if await get_user_by_username(req.username):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username already taken")

    hashed = hash_password(req.password)
    display = req.display_name or req.username
    user = await create_user(req.email, req.username, hashed, display)
    token = create_access_token(user["user_id"])
    return AuthResponse(token=token, user=_sanitize_user(user))


@router.post("/login", response_model=AuthResponse)
async def login(req: LoginRequest):
    user = await get_user_by_email(req.email)
    if not user or not verify_password(req.password, user["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    token = create_access_token(user["user_id"])
    return AuthResponse(token=token, user=_sanitize_user(user))


@router.get("/me")
async def get_me(user: dict[str, Any] = Depends(get_current_user)):
    return _sanitize_user(user)


@router.put("/me")
async def update_me(req: UpdateProfileRequest, user: dict[str, Any] = Depends(get_current_user)):
    updates: dict[str, Any] = {}
    if req.display_name is not None:
        updates["display_name"] = req.display_name
    if req.email is not None and req.email != user["email"]:
        existing = await get_user_by_email(req.email)
        if existing and existing["user_id"] != user["user_id"]:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already in use")
        updates["email"] = req.email
    if not updates:
        return _sanitize_user(user)
    updated = await update_user(user["user_id"], updates)
    return _sanitize_user(updated) if updated else _sanitize_user(user)
