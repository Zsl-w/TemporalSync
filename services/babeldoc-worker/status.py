"""Atomic status.json helpers shared by the API process and job processes."""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any


def read_status(job_dir: Path) -> dict[str, Any] | None:
    try:
        with (job_dir / "status.json").open("r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def update_status(job_dir: Path, **fields: Any) -> dict[str, Any]:
    current = read_status(job_dir) or {}
    current.update(fields)
    current["updatedAt"] = int(time.time() * 1000)
    if fields.get("status") in ("queued", "running", "done"):
        current.pop("error", None)
    tmp = job_dir / f"status.{os.getpid()}.tmp"
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(current, f, ensure_ascii=False)
    os.replace(tmp, job_dir / "status.json")
    return current
