"""Poly Speedrun backend.

Run locally:  .\\dev.ps1   (or: .venv\\Scripts\\uvicorn app.main:app --reload --port 8043)
Every route lives under /api/ - nginx sends everything else to the frontend build.
"""

from __future__ import annotations

from fastapi import FastAPI

from app.config import get_settings
from app.friends import router as friends_router

settings = get_settings()
app = FastAPI(title="Poly Speedrun API")
app.include_router(friends_router)


@app.get("/api/health")
def health() -> dict:
    """Used by the deploy scripts to check the site is up. Keep it."""
    return {"status": "ok"}


@app.get("/api/hello")
def hello(name: str = "world") -> dict:
    return {"message": f"Hello, {name}!"}
