"""
db.py — Postgres access layer.

Thin async wrappers around the SQLC-generated ``AsyncQuerier`` classes
(``app/db_gen``). Each helper checks out a short-lived connection from a shared
SQLAlchemy async engine (asyncpg driver), runs one query in a transaction, and
returns plain ``dict`` records so route/response shapes stay unchanged from the
previous DynamoDB implementation.
"""

from __future__ import annotations

import json
import os
import uuid
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from .db_gen import sketches as sketches_q
from .db_gen import users as users_q
from .db_gen.models import Sketch, User
from .db_gen.sketches import SaveSketchParams

_engine: AsyncEngine | None = None


def _normalize_db_url(url: str) -> str:
    """Force the asyncpg driver. Railway/Heroku hand out ``postgresql://`` (or
    the legacy ``postgres://``); SQLAlchemy's async engine needs the explicit
    ``postgresql+asyncpg://`` form."""
    if url.startswith("postgresql+"):
        return url
    if url.startswith("postgresql://"):
        return "postgresql+asyncpg://" + url[len("postgresql://"):]
    if url.startswith("postgres://"):
        return "postgresql+asyncpg://" + url[len("postgres://"):]
    return url


def get_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        _engine = create_async_engine(
            _normalize_db_url(os.environ["DATABASE_URL"]),
            pool_pre_ping=True,
        )

        @event.listens_for(_engine.sync_engine, "connect")
        def _register_json_codecs(dbapi_connection, _record):  # type: ignore[no-untyped-def]
            # The SQLC-generated queries bind iterations/event_log as raw
            # text(); without a codec asyncpg can't encode Python list/dict for
            # jsonb. Register transparent json (de)serialization so those
            # columns round-trip as native Python objects.
            for type_name in ("json", "jsonb"):
                dbapi_connection.run_async(
                    lambda conn, _t=type_name: conn.set_type_codec(
                        _t,
                        encoder=json.dumps,
                        decoder=json.loads,
                        schema="pg_catalog",
                    )
                )

    return _engine


async def dispose_engine() -> None:
    global _engine
    if _engine is not None:
        await _engine.dispose()
        _engine = None


def _as_uuid(value: Any) -> uuid.UUID:
    return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))


def _user_to_dict(user: User | None) -> dict[str, Any] | None:
    if user is None:
        return None
    return {
        "user_id": str(user.user_id),
        "email": user.email,
        "username": user.username,
        "password_hash": user.password_hash,
        "display_name": user.display_name,
        "created_at": user.created_at.isoformat(),
        "updated_at": user.updated_at.isoformat(),
    }


def _sketch_to_dict(sketch: Sketch | None) -> dict[str, Any] | None:
    if sketch is None:
        return None
    return {
        "sketch_id": str(sketch.sketch_id),
        "user_id": str(sketch.user_id),
        "prompt": sketch.prompt,
        "mode": sketch.mode,
        "model": sketch.model,
        "token_usage": sketch.token_usage,
        "status": sketch.status,
        "error": sketch.error,
        "p5_code": sketch.p5_code,
        "target_image_url": sketch.target_image_url,
        "render_image_url": sketch.render_image_url,
        "iterations": sketch.iterations,
        "event_log": sketch.event_log,
        "created_at": sketch.created_at.isoformat(),
    }


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------


async def create_user(email: str, username: str, password_hash: str, display_name: str) -> dict[str, Any]:
    engine = get_engine()
    async with engine.begin() as conn:
        user = await users_q.AsyncQuerier(conn).create_user(
            email=email,
            username=username,
            password_hash=password_hash,
            display_name=display_name,
        )
    return _user_to_dict(user)  # type: ignore[return-value]


async def get_user_by_id(user_id: str) -> dict[str, Any] | None:
    engine = get_engine()
    async with engine.connect() as conn:
        user = await users_q.AsyncQuerier(conn).get_user_by_id(user_id=_as_uuid(user_id))
    return _user_to_dict(user)


async def get_user_by_email(email: str) -> dict[str, Any] | None:
    engine = get_engine()
    async with engine.connect() as conn:
        user = await users_q.AsyncQuerier(conn).get_user_by_email(email=email)
    return _user_to_dict(user)


async def get_user_by_username(username: str) -> dict[str, Any] | None:
    engine = get_engine()
    async with engine.connect() as conn:
        user = await users_q.AsyncQuerier(conn).get_user_by_username(username=username)
    return _user_to_dict(user)


async def update_user(user_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
    engine = get_engine()
    async with engine.begin() as conn:
        user = await users_q.AsyncQuerier(conn).update_user(
            user_id=_as_uuid(user_id),
            display_name=updates.get("display_name"),
            email=updates.get("email"),
        )
    return _user_to_dict(user)


# ---------------------------------------------------------------------------
# Sketches
# ---------------------------------------------------------------------------


async def save_sketch(
    user_id: str,
    prompt: str,
    mode: str,
    model: str,
    token_usage: int,
    status: str,
    error: float,
    p5_code: str | None,
    target_image_url: str | None = None,
    render_image_url: str | None = None,
    iterations: list[dict] | None = None,
    event_log: list[dict] | None = None,
) -> dict[str, Any]:
    engine = get_engine()
    async with engine.begin() as conn:
        sketch = await sketches_q.AsyncQuerier(conn).save_sketch(
            SaveSketchParams(
                user_id=_as_uuid(user_id),
                prompt=prompt,
                mode=mode,
                model=model,
                token_usage=token_usage,
                status=status,
                error=error,
                p5_code=p5_code,
                target_image_url=target_image_url,
                render_image_url=render_image_url,
                iterations=iterations,
                event_log=event_log,
            )
        )
    return _sketch_to_dict(sketch)  # type: ignore[return-value]


async def get_sketches_by_user(user_id: str, page: int = 1, limit: int = 10) -> dict[str, Any]:
    """Paginated sketches for a user, newest first."""
    offset = (page - 1) * limit
    uid = _as_uuid(user_id)
    engine = get_engine()
    async with engine.connect() as conn:
        querier = sketches_q.AsyncQuerier(conn)
        total = await querier.count_sketches_by_user(user_id=uid) or 0
        items = [
            _sketch_to_dict(s)
            async for s in querier.get_sketches_by_user(user_id=uid, limit=limit, offset=offset)
        ]
    total_pages = max(1, (total + limit - 1) // limit)
    return {
        "items": items,
        "page": page,
        "total_pages": total_pages,
        "total": total,
    }


async def get_sketch(sketch_id: str, user_id: str) -> dict[str, Any] | None:
    engine = get_engine()
    async with engine.connect() as conn:
        sketch = await sketches_q.AsyncQuerier(conn).get_sketch(
            sketch_id=_as_uuid(sketch_id),
            user_id=_as_uuid(user_id),
        )
    return _sketch_to_dict(sketch)


async def get_sketch_public(sketch_id: str) -> dict[str, Any] | None:
    engine = get_engine()
    async with engine.connect() as conn:
        sketch = await sketches_q.AsyncQuerier(conn).get_sketch_public(
            sketch_id=_as_uuid(sketch_id),
        )
    return _sketch_to_dict(sketch)


async def delete_sketch(sketch_id: str, user_id: str) -> bool:
    engine = get_engine()
    async with engine.begin() as conn:
        await sketches_q.AsyncQuerier(conn).delete_sketch(
            sketch_id=_as_uuid(sketch_id),
            user_id=_as_uuid(user_id),
        )
    return True
