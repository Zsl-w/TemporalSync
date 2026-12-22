"""TemporalSync high-fidelity translation worker (BabelDOC).

Endpoints (all except /healthz require `Authorization: Bearer <ticket>`):
  POST /v1/jobs              multipart: pdf (file), glossary (JSON string, optional)
  GET  /v1/jobs/{job_id}     -> {jobId, status, progress, stage, error?}
  GET  /v1/jobs/{job_id}/pdf -> translated monolingual PDF
  GET  /healthz
"""

from __future__ import annotations

import asyncio
import csv
import hashlib
import io
import json
import os
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any

from fastapi import Body, Depends, FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from library_store import LibraryStore, LibraryValidationError
from status import read_status, update_status
from ticket import is_usable_secret, verify_ticket

PIPELINE_VERSION = "babeldoc-0.8.2-mono-v3"
HERE = Path(__file__).resolve().parent


def env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


SECRET = env("HIFI_WORKER_SECRET")
DATA_DIR = Path(env("HIFI_DATA_DIR", str(HERE / "data"))).resolve()
MAX_PDF_BYTES = int(env("HIFI_MAX_PDF_MB", "80")) * 1024 * 1024
MAX_CONCURRENT = max(1, int(env("HIFI_MAX_CONCURRENT_JOBS", "1")))
JOB_TIMEOUT_SEC = int(env("HIFI_JOB_TIMEOUT_SEC", "2400"))
KEEP_DAYS = int(env("HIFI_KEEP_DAYS", "45"))
ALLOWED_ORIGINS = [o.strip().rstrip("/") for o in env("HIFI_ALLOWED_ORIGINS").split(",") if o.strip()]
JOB_ID_RE = re.compile(r"^[a-f0-9]{64}$")
MAX_GLOSSARY_ENTRIES = 400
MAX_TERM_LEN = 160

if not is_usable_secret(SECRET):
    raise SystemExit("HIFI_WORKER_SECRET must be set (>= 32 characters).")

DATA_DIR.mkdir(parents=True, exist_ok=True)
library_store = LibraryStore(DATA_DIR / "library", MAX_PDF_BYTES)
app = FastAPI(title="TemporalSync BabelDOC worker", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)

_semaphore = asyncio.Semaphore(MAX_CONCURRENT)
_active: dict[str, asyncio.Task[None]] = {}


def require_ticket(authorization: str = Header(default="")) -> None:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not verify_ticket(token.strip(), SECRET):
        raise HTTPException(status_code=401, detail="Invalid or expired ticket.")


def job_dir_for(job_id: str) -> Path:
    if not JOB_ID_RE.match(job_id):
        raise HTTPException(status_code=400, detail="Invalid job id.")
    return DATA_DIR / job_id


def public_status(job_id: str, data: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {
        "jobId": job_id,
        "status": data.get("status", "error"),
        "progress": data.get("progress", 0),
        "stage": data.get("stage", ""),
    }
    if data.get("error"):
        out["error"] = str(data["error"])[:500]
    if data.get("seconds"):
        out["seconds"] = data["seconds"]
    return out


def parse_glossary(raw: str) -> list[tuple[str, str]]:
    if not raw.strip():
        return []
    try:
        items = json.loads(raw)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Glossary must be JSON.") from exc
    if not isinstance(items, list):
        raise HTTPException(status_code=400, detail="Glossary must be a JSON array.")
    pairs: dict[str, str] = {}
    for item in items[:MAX_GLOSSARY_ENTRIES]:
        if not isinstance(item, dict):
            continue
        source, target = item.get("source"), item.get("target")
        if not isinstance(source, str) or not isinstance(target, str):
            continue
        source, target = source.strip(), target.strip()
        if 0 < len(source) <= MAX_TERM_LEN and 0 < len(target) <= MAX_TERM_LEN:
            pairs[source] = target
    return sorted(pairs.items())


async def read_pdf_upload(upload: UploadFile) -> bytes:
    buf = io.BytesIO()
    while True:
        chunk = await upload.read(1024 * 1024)
        if not chunk:
            break
        buf.write(chunk)
        if buf.tell() > MAX_PDF_BYTES:
            raise HTTPException(status_code=413, detail="PDF is too large.")
    data = buf.getvalue()
    if not data.lstrip()[:5].startswith(b"%PDF-"):
        raise HTTPException(status_code=400, detail="File is not a PDF.")
    return data


async def run_job(job_id: str, job_dir: Path) -> None:
    try:
        async with _semaphore:
            update_status(job_dir, status="running", stage="Starting", progress=1)
            with (job_dir / "log.txt").open("ab") as log:
                proc = await asyncio.create_subprocess_exec(
                    sys.executable,
                    str(HERE / "run_job.py"),
                    str(job_dir),
                    cwd=str(HERE),
                    stdout=log,
                    stderr=log,
                    env={**os.environ, "PYTHONUNBUFFERED": "1"},
                )
                try:
                    await asyncio.wait_for(proc.wait(), timeout=JOB_TIMEOUT_SEC)
                except asyncio.TimeoutError:
                    proc.kill()
                    await proc.wait()
                    update_status(job_dir, status="error", error="Translation timed out.")
                    return
            data = read_status(job_dir) or {}
            if proc.returncode != 0 and data.get("status") != "error":
                update_status(job_dir, status="error", error=f"Worker process exited with code {proc.returncode}.")
            elif proc.returncode == 0 and not (job_dir / "output.pdf").is_file():
                update_status(job_dir, status="error", error="Translated PDF is missing.")
    finally:
        _active.pop(job_id, None)


def cleanup_old_jobs() -> None:
    cutoff = time.time() - KEEP_DAYS * 86400
    protected_jobs = library_store.get_referenced_hifi_job_ids()
    for child in DATA_DIR.iterdir():
        if child.is_dir() and JOB_ID_RE.match(child.name):
            try:
                if child.stat().st_mtime < cutoff and child.name not in protected_jobs:
                    shutil.rmtree(child, ignore_errors=True)
                    continue
                data = read_status(child)
                # A job still marked queued/running at startup was interrupted by a restart.
                if data and data.get("status") in ("queued", "running"):
                    update_status(child, status="error", error="Interrupted by worker restart. Please retry.")
            except OSError:
                continue


@app.on_event("startup")
async def on_startup() -> None:
    cleanup_old_jobs()


@app.get("/healthz")
async def healthz() -> dict[str, Any]:
    return {"ok": True, "pipeline": PIPELINE_VERSION, "active": len(_active)}


@app.post("/v1/jobs", dependencies=[Depends(require_ticket)])
async def create_job(
    pdf: UploadFile = File(...),
    glossary: str = Form(default=""),
    force: bool = Form(default=False),
    scope: str = Form(default="body"),
) -> JSONResponse:
    scope = scope.strip().lower()
    if scope not in ("body", "full"):
        raise HTTPException(status_code=400, detail="Invalid scope; expected 'body' or 'full'.")
    data = await read_pdf_upload(pdf)
    terms = parse_glossary(glossary)
    digest = hashlib.sha256()
    digest.update(PIPELINE_VERSION.encode())
    digest.update(scope.encode())
    digest.update(env("DEEPSEEK_MODEL", "deepseek-chat").encode())
    digest.update(json.dumps(terms, ensure_ascii=False).encode("utf-8"))
    digest.update(data)
    job_id = digest.hexdigest()
    job_dir = DATA_DIR / job_id

    existing = read_status(job_dir) if job_dir.is_dir() else None
    if not force and existing and existing.get("status") == "done" and (job_dir / "output.pdf").is_file():
        os.utime(job_dir)
        return JSONResponse(public_status(job_id, existing))
    if job_id in _active:
        return JSONResponse(public_status(job_id, existing or {"status": "queued"}), status_code=202)

    job_dir.mkdir(parents=True, exist_ok=True)
    stale_output = job_dir / "output.pdf"
    if stale_output.exists():
        stale_output.unlink()
    (job_dir / "input.pdf").write_bytes(data)
    (job_dir / "options.json").write_text(json.dumps({"scope": scope}), encoding="utf-8")
    glossary_file = job_dir / "glossary.csv"
    if terms:
        with glossary_file.open("w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(["source", "target", "tgt_lng"])
            for source, target in terms:
                writer.writerow([source, target, "zh"])
    elif glossary_file.exists():
        glossary_file.unlink()
    status = update_status(job_dir, status="queued", stage="Queued", progress=0, createdAt=int(time.time() * 1000))
    _active[job_id] = asyncio.create_task(run_job(job_id, job_dir))
    return JSONResponse(public_status(job_id, status), status_code=202)


@app.get("/v1/jobs/{job_id}", dependencies=[Depends(require_ticket)])
async def get_job(job_id: str) -> dict[str, Any]:
    job_dir = job_dir_for(job_id)
    data = read_status(job_dir)
    if not data:
        raise HTTPException(status_code=404, detail="Job not found.")
    return public_status(job_id, data)


@app.get("/v1/jobs/{job_id}/pdf", dependencies=[Depends(require_ticket)])
async def get_job_pdf(job_id: str) -> FileResponse:
    job_dir = job_dir_for(job_id)
    output = job_dir / "output.pdf"
    if not output.is_file():
        raise HTTPException(status_code=404, detail="Translated PDF is not ready.")
    return FileResponse(
        output,
        media_type="application/pdf",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


# ---------------------------------------------------------------------------
# Multi-device Paper Library Sync Routes
# ---------------------------------------------------------------------------


@app.get("/v1/library/snapshot", dependencies=[Depends(require_ticket)])
async def library_snapshot() -> dict[str, Any]:
    return library_store.get_snapshot()


@app.post("/v1/library/batch", dependencies=[Depends(require_ticket)])
async def library_batch(payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    papers = payload.get("papers") if isinstance(payload, dict) else []
    collections = payload.get("collections") if isinstance(payload, dict) else []
    if not isinstance(papers, list) or not isinstance(collections, list):
        raise HTTPException(status_code=400, detail="Expected papers and collections arrays.")
    try:
        return library_store.apply_batch(papers, collections)
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/v1/library/papers/{paper_id}", dependencies=[Depends(require_ticket)])
async def library_upsert_paper(paper_id: str, payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    try:
        return library_store.upsert_paper(paper_id, payload)
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/v1/library/papers/{paper_id}", dependencies=[Depends(require_ticket)])
async def library_delete_paper(paper_id: str, deletedAt: str | None = Query(default=None)) -> dict[str, Any]:
    try:
        return library_store.delete_paper(paper_id, deleted_at=deletedAt)
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/v1/library/papers/{paper_id}/pdf", dependencies=[Depends(require_ticket)])
async def library_upload_paper_pdf(paper_id: str, pdf: UploadFile = File(...)) -> dict[str, Any]:
    data = await read_pdf_upload(pdf)
    try:
        size = library_store.save_paper_pdf(paper_id, data)
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True, "paperId": paper_id, "sizeBytes": size}


@app.get("/v1/library/papers/{paper_id}/pdf", dependencies=[Depends(require_ticket)])
async def library_download_paper_pdf(paper_id: str) -> FileResponse:
    try:
        path = library_store.get_paper_pdf_path(paper_id)
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not path:
        raise HTTPException(status_code=404, detail="Original PDF not found on server.")
    return FileResponse(
        path,
        media_type="application/pdf",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@app.get("/v1/library/papers/{paper_id}/annotations", dependencies=[Depends(require_ticket)])
async def library_get_annotations(paper_id: str) -> dict[str, Any]:
    try:
        return library_store.get_annotations(paper_id)
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/v1/library/papers/{paper_id}/annotations", dependencies=[Depends(require_ticket)])
async def library_put_annotations(paper_id: str, payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    annotations = payload.get("annotations") if isinstance(payload, dict) else None
    updated_at = payload.get("updatedAt") if isinstance(payload, dict) else None
    if not isinstance(annotations, list):
        raise HTTPException(status_code=400, detail="Expected annotations array.")
    try:
        return library_store.put_annotations(
            paper_id,
            annotations,
            updated_at=updated_at if isinstance(updated_at, str) else None,
        )
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/v1/library/collections/{collection_id}", dependencies=[Depends(require_ticket)])
async def library_upsert_collection(collection_id: str, payload: dict[str, Any] = Body(...)) -> dict[str, Any]:
    try:
        return library_store.upsert_collection(collection_id, payload)
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.delete("/v1/library/collections/{collection_id}", dependencies=[Depends(require_ticket)])
async def library_delete_collection(
    collection_id: str,
    deletedAt: str | None = Query(default=None),
) -> dict[str, Any]:
    try:
        return library_store.delete_collection(collection_id, deleted_at=deletedAt)
    except LibraryValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
