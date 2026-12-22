"""SQLite-backed multi-device library sync store for TemporalSync Paper Reader.

Stores paper metadata, collections, and annotations in WAL-mode SQLite alongside
original PDF files on disk. Uses Last-Write-Wins (LWW) merging keyed by ISO-8601
`updatedAt` timestamps and keeps soft-delete tombstones for 90 days so deletions
propagate cleanly across Mac and tablet browsers.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
JOB_ID_RE = re.compile(r"^[a-f0-9]{64}$")

MAX_PAPER_JSON_BYTES = 128 * 1024
MAX_COLLECTION_JSON_BYTES = 16 * 1024
MAX_ANNOTATIONS_JSON_BYTES = 512 * 1024
MAX_BATCH_ITEMS = 500
TOMBSTONE_KEEP_SECONDS = 90 * 86400


class LibraryValidationError(ValueError):
    """Raised when a client supplies invalid library sync input."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_iso_ms(value: Any) -> float:
    if not isinstance(value, str) or not value.strip():
        return 0.0
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return 0.0
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.timestamp() * 1000.0


def validate_safe_id(value: str, label: str = "id") -> str:
    if not isinstance(value, str) or not ID_RE.match(value) or ".." in value:
        raise LibraryValidationError(f"Invalid {label}.")
    return value


def _sanitize_paper(paper_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise LibraryValidationError("Paper payload must be an object.")
    cleaned = dict(payload)
    cleaned["id"] = paper_id
    # Never persist large extracted page caches or binary blobs in metadata rows.
    cleaned.pop("extractedPages", None)
    cleaned.pop("pdfBlob", None)
    if not cleaned.get("updatedAt"):
        cleaned["updatedAt"] = _now_iso()
    raw = json.dumps(cleaned, ensure_ascii=False).encode("utf-8")
    if len(raw) > MAX_PAPER_JSON_BYTES:
        raise LibraryValidationError("Paper metadata exceeds size limit.")
    return cleaned


def _sanitize_collection(collection_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise LibraryValidationError("Collection payload must be an object.")
    cleaned = dict(payload)
    cleaned["id"] = collection_id
    if not cleaned.get("updatedAt"):
        cleaned["updatedAt"] = _now_iso()
    raw = json.dumps(cleaned, ensure_ascii=False).encode("utf-8")
    if len(raw) > MAX_COLLECTION_JSON_BYTES:
        raise LibraryValidationError("Collection metadata exceeds size limit.")
    return cleaned


class LibraryStore:
    def __init__(self, base_dir: Path, max_pdf_bytes: int = 80 * 1024 * 1024) -> None:
        self.base_dir = base_dir.resolve()
        self.pdf_dir = (self.base_dir / "pdfs").resolve()
        self.db_path = self.base_dir / "library.db"
        self.max_pdf_bytes = max_pdf_bytes
        self._lock = threading.Lock()
        self.pdf_dir.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, timeout=5.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA busy_timeout=5000")
        return conn

    def _init_db(self) -> None:
        with self._lock:
            with self._connect() as conn:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS papers (
                        id TEXT PRIMARY KEY,
                        data_json TEXT NOT NULL,
                        updated_at_ms REAL NOT NULL,
                        deleted_at_ms REAL,
                        hifi_job_id TEXT,
                        has_pdf INTEGER NOT NULL DEFAULT 0
                    );
                    CREATE TABLE IF NOT EXISTS collections (
                        id TEXT PRIMARY KEY,
                        data_json TEXT NOT NULL,
                        updated_at_ms REAL NOT NULL,
                        deleted_at_ms REAL
                    );
                    CREATE TABLE IF NOT EXISTS annotations (
                        paper_id TEXT PRIMARY KEY,
                        data_json TEXT NOT NULL,
                        updated_at_ms REAL NOT NULL
                    );
                    """
                )
                conn.commit()

    def _pdf_path(self, paper_id: str) -> Path:
        safe_id = validate_safe_id(paper_id, "paper id")
        # Encode colons/slashes safely on filesystems while staying deterministic.
        safe_name = safe_id.replace(":", "_") + ".pdf"
        candidate = (self.pdf_dir / safe_name).resolve()
        if not candidate.is_relative_to(self.pdf_dir):
            raise LibraryValidationError("Invalid paper path.")
        return candidate

    def _unlink_pdf(self, paper_id: str) -> None:
        try:
            path = self._pdf_path(paper_id)
            if path.is_file():
                path.unlink()
        except (OSError, LibraryValidationError):
            pass

    def _upsert_paper_row(self, conn: sqlite3.Connection, paper_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        cleaned = _sanitize_paper(paper_id, payload)
        incoming_ms = _parse_iso_ms(cleaned.get("updatedAt"))
        deleted_raw = cleaned.get("deletedAt")
        deleted_ms = _parse_iso_ms(deleted_raw) if deleted_raw else None
        hifi_job_id = cleaned.get("hifiJobId")
        hifi_job_id = hifi_job_id if isinstance(hifi_job_id, str) and JOB_ID_RE.match(hifi_job_id) else None

        existing = conn.execute(
            "SELECT data_json, updated_at_ms, has_pdf FROM papers WHERE id = ?",
            (paper_id,),
        ).fetchone()

        if existing and float(existing["updated_at_ms"]) > incoming_ms:
            return json.loads(existing["data_json"])

        has_pdf = 0 if deleted_ms is not None else int(existing["has_pdf"]) if existing else 0
        if has_pdf and deleted_ms is None:
            cleaned["hasCloudPdf"] = True
        elif deleted_ms is not None:
            cleaned["hasCloudPdf"] = False
            self._unlink_pdf(paper_id)
            conn.execute("DELETE FROM annotations WHERE paper_id = ?", (paper_id,))
        else:
            cleaned["hasCloudPdf"] = False

        conn.execute(
            """
            INSERT INTO papers (id, data_json, updated_at_ms, deleted_at_ms, hifi_job_id, has_pdf)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                data_json = excluded.data_json,
                updated_at_ms = excluded.updated_at_ms,
                deleted_at_ms = excluded.deleted_at_ms,
                hifi_job_id = excluded.hifi_job_id,
                has_pdf = excluded.has_pdf
            """,
            (paper_id, json.dumps(cleaned, ensure_ascii=False), incoming_ms, deleted_ms, hifi_job_id, has_pdf),
        )
        return cleaned

    def _upsert_collection_row(
        self,
        conn: sqlite3.Connection,
        collection_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        cleaned = _sanitize_collection(collection_id, payload)
        incoming_ms = _parse_iso_ms(cleaned.get("updatedAt"))
        deleted_raw = cleaned.get("deletedAt")
        deleted_ms = _parse_iso_ms(deleted_raw) if deleted_raw else None

        existing = conn.execute(
            "SELECT data_json, updated_at_ms FROM collections WHERE id = ?",
            (collection_id,),
        ).fetchone()

        if existing and float(existing["updated_at_ms"]) > incoming_ms:
            return json.loads(existing["data_json"])

        conn.execute(
            """
            INSERT INTO collections (id, data_json, updated_at_ms, deleted_at_ms)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                data_json = excluded.data_json,
                updated_at_ms = excluded.updated_at_ms,
                deleted_at_ms = excluded.deleted_at_ms
            """,
            (collection_id, json.dumps(cleaned, ensure_ascii=False), incoming_ms, deleted_ms),
        )
        return cleaned

    def get_snapshot(self) -> dict[str, Any]:
        cutoff_ms = (time.time() - TOMBSTONE_KEEP_SECONDS) * 1000.0
        with self._lock:
            with self._connect() as conn:
                paper_rows = conn.execute(
                    "SELECT data_json, deleted_at_ms, has_pdf FROM papers"
                ).fetchall()
                papers: list[dict[str, Any]] = []
                for row in paper_rows:
                    del_ms = row["deleted_at_ms"]
                    if del_ms is not None and float(del_ms) < cutoff_ms:
                        continue
                    item = json.loads(row["data_json"])
                    if del_ms is None:
                        item["hasCloudPdf"] = bool(row["has_pdf"])
                    papers.append(item)

                col_rows = conn.execute(
                    "SELECT data_json, deleted_at_ms FROM collections"
                ).fetchall()
                collections: list[dict[str, Any]] = []
                for row in col_rows:
                    del_ms = row["deleted_at_ms"]
                    if del_ms is not None and float(del_ms) < cutoff_ms:
                        continue
                    collections.append(json.loads(row["data_json"]))

        return {
            "papers": papers,
            "collections": collections,
            "serverTime": _now_iso(),
        }

    def upsert_paper(self, paper_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        safe_id = validate_safe_id(paper_id, "paper id")
        with self._lock:
            with self._connect() as conn:
                saved = self._upsert_paper_row(conn, safe_id, payload)
                conn.commit()
                return saved

    def delete_paper(self, paper_id: str, deleted_at: str | None = None) -> dict[str, Any]:
        safe_id = validate_safe_id(paper_id, "paper id")
        now_str = deleted_at if deleted_at and _parse_iso_ms(deleted_at) > 0 else _now_iso()
        with self._lock:
            with self._connect() as conn:
                existing = conn.execute("SELECT data_json FROM papers WHERE id = ?", (safe_id,)).fetchone()
                base = json.loads(existing["data_json"]) if existing else {"id": safe_id}
                base["deletedAt"] = now_str
                base["updatedAt"] = now_str
                saved = self._upsert_paper_row(conn, safe_id, base)
                conn.commit()
                return saved

    def upsert_collection(self, collection_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        safe_id = validate_safe_id(collection_id, "collection id")
        with self._lock:
            with self._connect() as conn:
                saved = self._upsert_collection_row(conn, safe_id, payload)
                conn.commit()
                return saved

    def delete_collection(self, collection_id: str, deleted_at: str | None = None) -> dict[str, Any]:
        safe_id = validate_safe_id(collection_id, "collection id")
        now_str = deleted_at if deleted_at and _parse_iso_ms(deleted_at) > 0 else _now_iso()
        with self._lock:
            with self._connect() as conn:
                existing = conn.execute("SELECT data_json FROM collections WHERE id = ?", (safe_id,)).fetchone()
                base = json.loads(existing["data_json"]) if existing else {"id": safe_id}
                base["deletedAt"] = now_str
                base["updatedAt"] = now_str
                saved = self._upsert_collection_row(conn, safe_id, base)
                conn.commit()
                return saved

    def apply_batch(self, papers: list[dict[str, Any]], collections: list[dict[str, Any]]) -> dict[str, Any]:
        if len(papers) + len(collections) > MAX_BATCH_ITEMS:
            raise LibraryValidationError("Batch exceeds maximum item limit.")
        saved_papers: list[dict[str, Any]] = []
        saved_collections: list[dict[str, Any]] = []
        with self._lock:
            with self._connect() as conn:
                for col in collections:
                    if not isinstance(col, dict) or not isinstance(col.get("id"), str):
                        continue
                    safe_cid = validate_safe_id(col["id"], "collection id")
                    saved_collections.append(self._upsert_collection_row(conn, safe_cid, col))
                for paper in papers:
                    if not isinstance(paper, dict) or not isinstance(paper.get("id"), str):
                        continue
                    safe_pid = validate_safe_id(paper["id"], "paper id")
                    saved_papers.append(self._upsert_paper_row(conn, safe_pid, paper))
                conn.commit()
        return {
            "papers": saved_papers,
            "collections": saved_collections,
            "serverTime": _now_iso(),
        }

    def save_paper_pdf(self, paper_id: str, data: bytes) -> int:
        safe_id = validate_safe_id(paper_id, "paper id")
        if len(data) > self.max_pdf_bytes:
            raise LibraryValidationError("PDF exceeds size limit.")
        if not data.lstrip()[:5].startswith(b"%PDF-"):
            raise LibraryValidationError("File is not a PDF.")
        target = self._pdf_path(safe_id)
        with self._lock:
            fd, tmp_name = tempfile.mkstemp(prefix=".tmp-", suffix=".pdf", dir=str(self.pdf_dir))
            try:
                with os.fdopen(fd, "wb") as handle:
                    handle.write(data)
                os.replace(tmp_name, target)
            except Exception:
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
                raise

            with self._connect() as conn:
                existing = conn.execute(
                    "SELECT data_json, deleted_at_ms FROM papers WHERE id = ?",
                    (safe_id,),
                ).fetchone()
                if existing and existing["deleted_at_ms"] is not None:
                    self._unlink_pdf(safe_id)
                    raise LibraryValidationError("Paper has been deleted.")
                if existing:
                    obj = json.loads(existing["data_json"])
                    obj["hasCloudPdf"] = True
                    obj["pdfSizeBytes"] = len(data)
                    conn.execute(
                        "UPDATE papers SET data_json = ?, has_pdf = 1 WHERE id = ?",
                        (json.dumps(obj, ensure_ascii=False), safe_id),
                    )
                else:
                    now_str = _now_iso()
                    stub = {
                        "id": safe_id,
                        "title": safe_id,
                        "authors": [],
                        "source": "local",
                        "pageCount": 0,
                        "lastPage": 1,
                        "lastReadAt": now_str,
                        "createdAt": now_str,
                        "updatedAt": now_str,
                        "bibtex": "",
                        "hasCloudPdf": True,
                        "pdfSizeBytes": len(data),
                    }
                    conn.execute(
                        "INSERT INTO papers (id, data_json, updated_at_ms, deleted_at_ms, hifi_job_id, has_pdf) VALUES (?, ?, ?, NULL, NULL, 1)",
                        (safe_id, json.dumps(stub, ensure_ascii=False), _parse_iso_ms(now_str)),
                    )
                conn.commit()
        return len(data)

    def get_paper_pdf_path(self, paper_id: str) -> Path | None:
        safe_id = validate_safe_id(paper_id, "paper id")
        path = self._pdf_path(safe_id)
        return path if path.is_file() else None

    def get_annotations(self, paper_id: str) -> dict[str, Any]:
        safe_id = validate_safe_id(paper_id, "paper id")
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT data_json FROM annotations WHERE paper_id = ?",
                    (safe_id,),
                ).fetchone()
                if not row:
                    return {"paperId": safe_id, "annotations": [], "updatedAt": None}
                return json.loads(row["data_json"])

    def put_annotations(
        self,
        paper_id: str,
        annotations: list[dict[str, Any]],
        updated_at: str | None = None,
    ) -> dict[str, Any]:
        safe_id = validate_safe_id(paper_id, "paper id")
        if not isinstance(annotations, list):
            raise LibraryValidationError("Annotations must be an array.")
        now_str = updated_at if updated_at and _parse_iso_ms(updated_at) > 0 else _now_iso()
        incoming_ms = _parse_iso_ms(now_str)
        payload = {"paperId": safe_id, "annotations": annotations, "updatedAt": now_str}
        encoded = json.dumps(payload, ensure_ascii=False)
        if len(encoded.encode("utf-8")) > MAX_ANNOTATIONS_JSON_BYTES:
            raise LibraryValidationError("Annotations exceed size limit.")

        with self._lock:
            with self._connect() as conn:
                existing = conn.execute(
                    "SELECT data_json, updated_at_ms FROM annotations WHERE paper_id = ?",
                    (safe_id,),
                ).fetchone()
                if existing and float(existing["updated_at_ms"]) > incoming_ms:
                    return json.loads(existing["data_json"])
                conn.execute(
                    """
                    INSERT INTO annotations (paper_id, data_json, updated_at_ms)
                    VALUES (?, ?, ?)
                    ON CONFLICT(paper_id) DO UPDATE SET
                        data_json = excluded.data_json,
                        updated_at_ms = excluded.updated_at_ms
                    """,
                    (safe_id, encoded, incoming_ms),
                )
                conn.commit()
        return payload

    def get_referenced_hifi_job_ids(self) -> set[str]:
        with self._lock:
            with self._connect() as conn:
                rows = conn.execute(
                    "SELECT hifi_job_id FROM papers WHERE deleted_at_ms IS NULL AND hifi_job_id IS NOT NULL"
                ).fetchall()
        return {str(row["hifi_job_id"]) for row in rows if row["hifi_job_id"]}
