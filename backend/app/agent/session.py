"""
session.py — RunSession wrapper and module-level session registry.

Each active agent run gets a RunSession that holds the message queue (for user
revisions) and a pause/resume event. The registry allows REST endpoints to look
up sessions by run_id and send commands.
"""

from __future__ import annotations

import queue
import threading
import uuid


class RunSession:
    """Wraps an AgentLoop run with a message queue and pause control."""

    def __init__(self) -> None:
        self.run_id: str = str(uuid.uuid4())
        self.message_queue: queue.Queue[str] = queue.Queue()
        self.pause_event: threading.Event = threading.Event()
        # pause_event is SET when running (not paused); CLEARED when paused.
        self.pause_event.set()
        # stop_event is SET when the run should terminate immediately.
        self.stop_event: threading.Event = threading.Event()


# Module-level session registry: run_id -> RunSession
_sessions: dict[str, RunSession] = {}
_lock = threading.Lock()


def create_session() -> RunSession:
    """Create and register a new RunSession."""
    session = RunSession()
    with _lock:
        _sessions[session.run_id] = session
    return session


def get_session(run_id: str) -> RunSession | None:
    """Look up a session by run_id. Returns None if not found."""
    with _lock:
        return _sessions.get(run_id)


def remove_session(run_id: str) -> None:
    """Remove a session from the registry (cleanup on DONE)."""
    with _lock:
        _sessions.pop(run_id, None)
