"""Run one BabelDOC translation job in an isolated process.

Usage: python run_job.py <job_dir>

Reads <job_dir>/input.pdf (and optional glossary.csv), writes progress to
<job_dir>/status.json and the translated monolingual PDF to <job_dir>/output.pdf.
Credentials come from the environment and are never written to disk or logs.
"""

from __future__ import annotations

import asyncio
import json
import logging
import multiprocessing as mp
import os
import shutil
import sys
import time
from pathlib import Path

from selective_filter import SelectiveOpenAITranslator, build_skip_plan
from status import update_status
from title_align import fix_spurious_title_indents


def _env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).strip()


def _quiet_noisy_loggers() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    for name in ("httpx", "httpcore", "openai", "pdfminer", "peewee"):
        lg = logging.getLogger(name)
        lg.disabled = True
        lg.propagate = False


async def run(job_dir: Path) -> int:
    import babeldoc.format.pdf.high_level as high_level
    from babeldoc.docvision.doclayout import DocLayoutModel
    from babeldoc.format.pdf.translation_config import TranslationConfig, WatermarkOutputMode
    from babeldoc.glossary import Glossary
    from babeldoc.translator.translator import OpenAITranslator, set_translate_rate_limiter

    api_key = _env("DEEPSEEK_API_KEY")
    if not api_key:
        update_status(job_dir, status="error", error="Worker is missing DEEPSEEK_API_KEY.")
        return 2

    qps = max(1, min(int(_env("HIFI_QPS", "8") or 8), 32))
    scope = "body"
    options_path = job_dir / "options.json"
    if options_path.is_file():
        try:
            loaded_opts = json.loads(options_path.read_text(encoding="utf-8"))
            if isinstance(loaded_opts, dict) and loaded_opts.get("scope") in ("body", "full"):
                scope = loaded_opts["scope"]
        except (OSError, ValueError):
            pass

    update_status(job_dir, status="running", stage="Loading layout model", progress=1)

    high_level.init()
    input_pdf = job_dir / "input.pdf"
    skip_plan = None
    if scope == "body":
        skip_plan = build_skip_plan(input_pdf)
        translator = SelectiveOpenAITranslator(
            lang_in="en",
            lang_out="zh",
            model=_env("DEEPSEEK_MODEL", "deepseek-chat"),
            base_url=_env("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1"),
            api_key=api_key,
            ignore_cache=False,
            skip_plan=skip_plan,
        )
    else:
        translator = OpenAITranslator(
            lang_in="en",
            lang_out="zh",
            model=_env("DEEPSEEK_MODEL", "deepseek-chat"),
            base_url=_env("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1"),
            api_key=api_key,
            ignore_cache=False,
        )
    set_translate_rate_limiter(qps)
    doc_layout_model = DocLayoutModel.load_onnx()

    glossaries = []
    glossary_path = job_dir / "glossary.csv"
    if glossary_path.is_file():
        glossary = Glossary.from_csv(glossary_path, "zh")
        if glossary.entries:
            glossaries.append(glossary)

    out_dir = job_dir / "out"
    work_dir = job_dir / "work"
    out_dir.mkdir(exist_ok=True)
    work_dir.mkdir(exist_ok=True)

    max_pages_per_part = max(0, int(_env("HIFI_MAX_PAGES_PER_PART", "0") or 0))
    split_strategy = (
        TranslationConfig.create_max_pages_per_part_split_strategy(max_pages_per_part)
        if max_pages_per_part > 0
        else None
    )

    config = TranslationConfig(
        input_file=str(input_pdf),
        pages=skip_plan.pages_spec if skip_plan is not None else None,
        output_dir=str(out_dir),
        working_dir=str(work_dir),
        translator=translator,
        lang_in="en",
        lang_out="zh",
        doc_layout_model=doc_layout_model,
        no_dual=True,
        no_mono=False,
        qps=qps,
        use_rich_pbar=False,
        watermark_output_mode=WatermarkOutputMode.NoWatermark,
        split_strategy=split_strategy,
        only_include_translated_page=False,
        disable_same_text_fallback=(scope == "body"),
        glossaries=glossaries,
        auto_extract_glossary=True,
        save_auto_extracted_glossary=False,
        primary_font_family="serif",
    )
    init_font_mapper = getattr(doc_layout_model, "init_font_mapper", None)
    if callable(init_font_mapper):
        init_font_mapper(config)

    last_write = 0.0
    async for event in high_level.async_translate(config):
        kind = event.get("type")
        if kind in ("progress_start", "progress_update", "progress_end"):
            now = time.monotonic()
            if now - last_write >= 1.0 or kind != "progress_update":
                last_write = now
                progress = float(event.get("overall_progress") or 0)
                update_status(
                    job_dir,
                    status="running",
                    stage=str(event.get("stage") or "Translating")[:80],
                    progress=round(max(1.0, min(progress, 99.0)), 1),
                )
        elif kind == "error":
            update_status(job_dir, status="error", error=str(event.get("error") or "BabelDOC failed")[:500])
            return 1
        elif kind == "finish":
            result = event["translate_result"]
            produced = getattr(result, "no_watermark_mono_pdf_path", None) or result.mono_pdf_path
            if not produced or not Path(produced).is_file():
                update_status(job_dir, status="error", error="BabelDOC finished without a translated PDF.")
                return 1
            tmp = job_dir / "output.pdf.tmp"
            shutil.copyfile(produced, tmp)
            fix_spurious_title_indents(input_pdf, tmp)
            os.replace(tmp, job_dir / "output.pdf")
            shutil.rmtree(work_dir, ignore_errors=True)
            shutil.rmtree(out_dir, ignore_errors=True)
            update_status(
                job_dir,
                status="done",
                stage="Done",
                progress=100,
                seconds=round(float(getattr(result, "total_seconds", 0) or 0), 1),
            )
            return 0

    update_status(job_dir, status="error", error="BabelDOC stopped without a result.")
    return 1


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: run_job.py <job_dir>", file=sys.stderr)
        return 64
    job_dir = Path(sys.argv[1]).resolve()
    if not (job_dir / "input.pdf").is_file():
        print("input.pdf missing", file=sys.stderr)
        return 66
    _quiet_noisy_loggers()
    try:
        return asyncio.run(run(job_dir))
    except Exception as exc:  # noqa: BLE001 - surface a short message to the client, details stay in log.txt
        logging.exception("job failed")
        update_status(job_dir, status="error", error=f"{type(exc).__name__}: {str(exc)[:300]}")
        return 1


if __name__ == "__main__":
    mp.set_start_method("spawn" if sys.platform in ("darwin", "win32") else "forkserver")
    sys.exit(main())
