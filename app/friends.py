"""Friends: latest daily results, one-time invite links and accepted-invite notices.

No accounts and no personal data. Each device keeps a random secret user id; the server only
stores `pid = sha256(secret)`, the public id that friends know each other by. Knowing a friend's
pid lets you read their latest result, never post one as them.

Tables (SQLite in DATA_DIR/friends.db):
  results      one row per player: their latest completed daily (replaced on every submit)
  invites      one-time invite tokens, deleted when used or after INVITE_TTL
  acceptances  "X accepted your invite" notices, held until the inviter's app picks them up
"""

from __future__ import annotations

import hashlib
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from typing import Iterator

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from app.config import get_settings

INVITE_TTL = 7 * 24 * 3600
ACCEPTANCE_TTL = 30 * 24 * 3600
MAX_FRIENDS = 200
MAX_NAME = 24
MAX_DATA = 1000

UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
PID_RE = re.compile(r"^[0-9a-f]{32}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

router = APIRouter(prefix="/api")

SCHEMA = """
CREATE TABLE IF NOT EXISTS results (
    pid TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
    token TEXT PRIMARY KEY,
    inviter_pid TEXT NOT NULL,
    inviter_name TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS acceptances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    inviter_pid TEXT NOT NULL,
    friend_pid TEXT NOT NULL,
    friend_name TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS acceptances_inviter ON acceptances (inviter_pid);
"""


@contextmanager
def db() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(get_settings().data_dir / "friends.db", timeout=10)
    try:
        conn.executescript(SCHEMA)
        with conn:
            yield conn
    finally:
        conn.close()


def public_id(user_id: str) -> str:
    return hashlib.sha256(user_id.encode()).hexdigest()[:32]


def clean_name(v: str) -> str:
    v = " ".join(v.split())
    if not v:
        raise ValueError("name is empty")
    return v[:MAX_NAME]


class UserBody(BaseModel):
    user_id: str

    @field_validator("user_id")
    @classmethod
    def _uuid(cls, v: str) -> str:
        v = v.lower()
        if not UUID_RE.match(v):
            raise ValueError("user_id must be a UUID")
        return v

    @property
    def pid(self) -> str:
        return public_id(self.user_id)


class ResultBody(UserBody):
    date: str = Field(pattern=DATE_RE.pattern)
    data: str = Field(max_length=MAX_DATA)


class InviteBody(UserBody):
    name: str = Field(max_length=200)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return clean_name(v)


class AcceptBody(InviteBody):
    pass


class FriendsBody(UserBody):
    friends: list[str] = Field(max_length=MAX_FRIENDS)

    @field_validator("friends")
    @classmethod
    def _pids(cls, v: list[str]) -> list[str]:
        return [p for p in dict.fromkeys(x.lower() for x in v) if PID_RE.match(p)]


class AckBody(UserBody):
    ids: list[int] = Field(max_length=MAX_FRIENDS)


@router.post("/results")
def save_result(body: ResultBody) -> dict:
    """Store the caller's latest daily result, replacing any earlier one."""
    with db() as conn:
        conn.execute("DELETE FROM results WHERE pid = ?", (body.pid,))
        conn.execute(
            "INSERT INTO results (pid, date, data, updated_at) VALUES (?, ?, ?, ?)",
            (body.pid, body.date, body.data, int(time.time())),
        )
    return {"ok": True}


@router.post("/invites")
def create_invite(body: InviteBody) -> dict:
    now = int(time.time())
    token = secrets.token_urlsafe(12)
    with db() as conn:
        conn.execute("DELETE FROM invites WHERE created_at < ?", (now - INVITE_TTL,))
        conn.execute(
            "INSERT INTO invites (token, inviter_pid, inviter_name, created_at) VALUES (?, ?, ?, ?)",
            (token, body.pid, body.name, now),
        )
    return {"token": token, "expires_in": INVITE_TTL}


def _live_invite(conn: sqlite3.Connection, token: str) -> tuple[str, str]:
    row = conn.execute(
        "SELECT inviter_pid, inviter_name FROM invites WHERE token = ? AND created_at >= ?",
        (token, int(time.time()) - INVITE_TTL),
    ).fetchone()
    if not row:
        raise HTTPException(404, "This invite link has already been used or has expired.")
    return row


@router.get("/invites/{token}")
def read_invite(token: str, user_id: str) -> dict:
    with db() as conn:
        inviter_pid, inviter_name = _live_invite(conn, token)
    return {"inviter_name": inviter_name, "own": inviter_pid == UserBody(user_id=user_id).pid}


@router.post("/invites/{token}/accept")
def accept_invite(token: str, body: AcceptBody) -> dict:
    """Use up the invite and leave the inviter a notice carrying the name they'll see."""
    now = int(time.time())
    with db() as conn:
        inviter_pid, _ = _live_invite(conn, token)
        if inviter_pid == body.pid:
            raise HTTPException(400, "This is your own invite link. Send it to a friend instead.")
        conn.execute("DELETE FROM invites WHERE token = ?", (token,))
        conn.execute("DELETE FROM acceptances WHERE created_at < ?", (now - ACCEPTANCE_TTL,))
        conn.execute(
            "INSERT INTO acceptances (inviter_pid, friend_pid, friend_name, created_at) VALUES (?, ?, ?, ?)",
            (inviter_pid, body.pid, body.name, now),
        )
    return {"friend_pid": inviter_pid}


@router.post("/friends")
def friends(body: FriendsBody) -> dict:
    """Latest results for the given friends, plus any accepted-invite notices for the caller.

    Notices stay until acknowledged (POST /api/friends/ack), so a lost response loses nothing.
    """
    with db() as conn:
        results = {}
        if body.friends:
            marks = ",".join("?" * len(body.friends))
            for pid, date, data in conn.execute(
                f"SELECT pid, date, data FROM results WHERE pid IN ({marks})", body.friends
            ):
                results[pid] = {"date": date, "data": data}
        accepted = [
            {"id": i, "pid": pid, "name": name}
            for i, pid, name in conn.execute(
                "SELECT id, friend_pid, friend_name FROM acceptances WHERE inviter_pid = ? ORDER BY id",
                (body.pid,),
            )
        ]
    return {"results": results, "accepted": accepted}


@router.post("/friends/ack")
def ack(body: AckBody) -> dict:
    if body.ids:
        with db() as conn:
            marks = ",".join("?" * len(body.ids))
            conn.execute(
                f"DELETE FROM acceptances WHERE inviter_pid = ? AND id IN ({marks})", [body.pid, *body.ids]
            )
    return {"ok": True}
