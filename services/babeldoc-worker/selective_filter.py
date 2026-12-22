"""Selective translation filter for body-only mode.

Scans the input PDF with PyMuPDF to build a SkipPlan covering ONLY:
  - Terminal backmatter sections (References / Bibliography / Works Cited)
  - Non-terminal backmatter sections (Acknowledgments, Funding, Disclosures,
    Author Contributions, Competing Interests, Ethics, Publication History, etc.)
  - Page-1 metadata above Abstract (journal badges, authors, correspondence, DOI)
    and Page-1 bottom affiliation/copyright footers
  - Running page headers and footers

Never skips body prose based on placeholder counts or comma/name density.
When paired with BabelDOC's `disable_same_text_fallback=True`, returning an item's
verbatim input from `SelectiveOpenAITranslator` preserves the original PDF glyphs
and exact coordinates untouched while spending zero LLM tokens on skipped content.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from babeldoc.translator.translator import OpenAITranslator

logger = logging.getLogger(__name__)

_TAG_RE = re.compile(r"<style[^>]*>|</style>|\{v\d+\}|</?[a-zA-Z0-9_]+[^>]*>")
_SPACE_RE = re.compile(r"\s+")
_NORM_RE = re.compile(r"[^a-z0-9\u4e00-\u9fff]+")
_HEADING_PREFIX_RE = re.compile(r"^(?:\d+(?:\.\d+)*|[IVXivx]{1,4})[.)]?\s+")
_BATCH_RE = re.compile(r"^(.*?## Here is the input:\s*)(\[.*\])\s*$", re.S)
_SINGLE_RE = re.compile(r"Now translate the following text:\s*(.*)\Z", re.S)
_FENCE_RE = re.compile(r"^\s*```(?:json)?\s*(.*?)\s*```\s*$", re.S)

TERMINAL_BACKMATTER_HEADINGS = frozenset({
    "references",
    "reference",
    "bibliography",
    "works cited",
    "literature cited",
})

NON_TERMINAL_BACKMATTER_HEADINGS = frozenset({
    "acknowledgments",
    "acknowledgements",
    "acknowledgment",
    "acknowledgement",
    "study funding",
    "funding",
    "funding sources",
    "funding statement",
    "financial support",
    "financial disclosures",
    "financial disclosure",
    "disclosure",
    "disclosures",
    "conflict of interest",
    "conflicts of interest",
    "competing interests",
    "competing financial interests",
    "declaration of competing interest",
    "declaration of interests",
    "declarations",
    "author contributions",
    "authors contributions",
    "author s contributions",
    "credit authorship contribution statement",
    "contributors",
    "ethics statement",
    "ethics approval",
    "ethics declarations",
    "institutional review board",
    "informed consent",
    "publisher s note",
    "publishers note",
    "publication history",
    "article history",
    "article information",
    "author information",
    "additional information",
})

MAIN_BODY_HEADINGS = frozenset({
    "abstract",
    "introduction",
    "background",
    "background and objectives",
    "methods",
    "materials and methods",
    "patients and methods",
    "participants",
    "study design",
    "results",
    "discussion",
    "conclusion",
    "conclusions",
    "limitations",
    "glossary",
    "summary",
    "overview",
    "related work",
    "experiments",
    "evaluation",
    "model architecture",
})

ABSTRACT_START_HEADINGS = frozenset({
    "abstract",
    "summary",
    "introduction",
    "background",
    "background and objectives",
})

JOURNAL_BADGE_PHRASES = frozenset({
    "research article",
    "original article",
    "open access",
    "review article",
    "clinical trial",
    "short communication",
    "letter",
    "case report",
    "brief report",
    "research article open access",
    "original article open access",
    "review article open access",
})

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_DOI_URL_RE = re.compile(r"^(?:https?://(?:dx\.)?doi\.org/|doi\s*:\s*)\S+$", re.I)
_REF_ENTRY_RE = re.compile(r"^\d{1,3}[.)]\s+[A-Z][a-zA-Z\-']+\s+[A-Z]{1,3}[,.].*(?:19|20)\d{2}\b")
_METADATA_LINE_RE = re.compile(
    r"(?:this is an open access article|creative commons attribution|copyright\s*©|all rights reserved|"
    r"go to \S+ for full disclosures|^\s*(?:received|accepted|published|correspondence|corresponding author)\s*:)",
    re.I,
)
_AFFILIATION_HINT_RE = re.compile(
    r"(?:department of|division of|school of|faculty of|institute of|university of|"
    r"hospital|medical center|medical centre|college of|laboratory of|center for|centre for|"
    r"open access article|creative commons|copyright\s*©)",
    re.I,
)
_JOURNAL_CITE_RE = re.compile(r"\bdoi\s*:\s*10\.\d{4,}/", re.I)


def _strip_tags(text: str) -> str:
    cleaned = _TAG_RE.sub(" ", text)
    return _SPACE_RE.sub(" ", cleaned).strip()


def _normalize(text: str) -> str:
    return _NORM_RE.sub("", text.lower())


def _canonical_heading(text: str) -> str | None:
    stripped = _SPACE_RE.sub(" ", text).strip()
    if not stripped or len(stripped) > 80:
        return None
    stripped = stripped.rstrip(":：.")
    stripped = _HEADING_PREFIX_RE.sub("", stripped)
    norm = _SPACE_RE.sub(" ", re.sub(r"[^a-zA-Z\s]+", " ", stripped)).strip().lower()
    return norm or None


def _is_terminal_heading(text: str) -> bool:
    h = _canonical_heading(text)
    return h in TERMINAL_BACKMATTER_HEADINGS if h else False


def _is_non_terminal_backmatter_heading(text: str) -> bool:
    h = _canonical_heading(text)
    return h in NON_TERMINAL_BACKMATTER_HEADINGS if h else False


def _is_main_body_heading(text: str) -> bool:
    h = _canonical_heading(text)
    return h in MAIN_BODY_HEADINGS if h else False


def _is_journal_badge(text: str) -> bool:
    norm = _SPACE_RE.sub(" ", re.sub(r"[^a-zA-Z\s]+", " ", text)).strip().lower()
    return norm in JOURNAL_BADGE_PHRASES


def _is_correspondence_label(text: str) -> bool:
    return _canonical_heading(text) == "correspondence"


def _format_page_ranges(pages: list[int]) -> str | None:
    if not pages:
        return None
    ordered = sorted(set(pages))
    ranges: list[str] = []
    start = prev = ordered[0]
    for p in ordered[1:]:
        if p == prev + 1:
            prev = p
            continue
        ranges.append(f"{start}-{prev}" if start != prev else str(start))
        start = prev = p
    ranges.append(f"{start}-{prev}" if start != prev else str(start))
    return ",".join(ranges)


def _sort_blocks_reading_order(blocks: list[dict[str, Any]], page_w: float) -> list[dict[str, Any]]:
    if not blocks:
        return []
    left = [b for b in blocks if b["x1"] <= page_w * 0.54]
    right = [b for b in blocks if b["x0"] >= page_w * 0.46]
    if len(left) < 2 or len(right) < 2:
        return sorted(blocks, key=lambda b: (round(b["y0"], 1), round(b["x0"], 1)))

    wide = [b for b in blocks if b["x0"] < page_w * 0.46 and b["x1"] > page_w * 0.54]
    wide_sorted = sorted(wide, key=lambda b: b["y0"])

    ordered: list[dict[str, Any]] = []
    band_starts = [-1e9] + [b["y1"] for b in wide_sorted]
    band_ends = [b["y0"] for b in wide_sorted] + [1e9]
    used: set[int] = set()

    for idx, (y_min, y_max) in enumerate(zip(band_starts, band_ends)):
        col_left = sorted(
            [b for b in left if b["id"] not in used and y_min - 2 <= b["y0"] < y_max],
            key=lambda b: (b["y0"], b["x0"]),
        )
        col_right = sorted(
            [b for b in right if b["id"] not in used and y_min - 2 <= b["y0"] < y_max],
            key=lambda b: (b["y0"], b["x0"]),
        )
        for b in col_left:
            used.add(b["id"])
            ordered.append(b)
        for b in col_right:
            used.add(b["id"])
            ordered.append(b)
        if idx < len(wide_sorted):
            wb = wide_sorted[idx]
            if wb["id"] not in used:
                used.add(wb["id"])
                ordered.append(wb)

    for b in sorted(blocks, key=lambda x: (x["y0"], x["x0"])):
        if b["id"] not in used:
            ordered.append(b)
    return ordered


def _extract_page_blocks(page: Any) -> list[dict[str, Any]]:
    raw = page.get_text("dict")
    blocks: list[dict[str, Any]] = []
    bid = 0
    for blk in raw.get("blocks", []):
        if blk.get("type") != 0:
            continue
        lines = blk.get("lines", [])
        if not lines:
            continue
        line_texts: list[str] = []
        sizes: list[float] = []
        for ln in lines:
            spans = ln.get("spans", [])
            txt = "".join(s.get("text", "") for s in spans).strip()
            if txt:
                line_texts.append(txt)
            for s in spans:
                stxt = s.get("text", "").strip()
                if stxt:
                    sizes.append(float(s.get("size", 0)))
        full_text = _SPACE_RE.sub(" ", " ".join(line_texts)).strip()
        if not full_text:
            continue
        x0, y0, x1, y1 = (float(v) for v in blk["bbox"])
        blocks.append({
            "id": bid,
            "x0": x0,
            "y0": y0,
            "x1": x1,
            "y1": y1,
            "text": full_text,
            "lines": line_texts,
            "first_line": line_texts[0] if line_texts else full_text,
            "max_size": max(sizes) if sizes else 0.0,
            "median_size": sorted(sizes)[len(sizes) // 2] if sizes else 0.0,
        })
        bid += 1
    return blocks


@dataclass
class SkipPlan:
    total_pages: int
    pages_to_translate: list[int]
    pages_spec: str | None
    skip_texts_norm: set[str] = field(default_factory=set)
    skip_prefixes: list[str] = field(default_factory=list)


def _record_skip(plan: SkipPlan, text: str) -> None:
    norm = _normalize(text)
    if len(norm) < 12:
        return
    plan.skip_texts_norm.add(norm)
    if len(norm) >= 48:
        plan.skip_prefixes.append(norm[:48])


def _record_skip_block(plan: SkipPlan, block: dict[str, Any], include_lines: bool = False) -> None:
    _record_skip(plan, block["text"])
    if include_lines:
        for ln in block.get("lines", []):
            _record_skip(plan, ln)


def _find_p1_boundaries(blocks: list[dict[str, Any]], page_h: float) -> tuple[int | None, float, float]:
    """Return (title_block_id, title_y1, body_start_y0) on Page 1."""
    title_id: int | None = None
    title_y1 = 0.0
    top_candidates = [b for b in blocks if b["y0"] < page_h * 0.45]
    if top_candidates:
        best = max(top_candidates, key=lambda b: (round(b["max_size"], 1), len(b["text"])))
        if best["max_size"] >= 13.0:
            title_id = best["id"]
            title_y1 = best["y1"]

    body_start_y0 = page_h * 0.45
    for b in sorted(blocks, key=lambda x: x["y0"]):
        if b["id"] == title_id or b["y0"] < title_y1 - 4:
            continue
        h = _canonical_heading(b["text"])
        h_first = _canonical_heading(b["first_line"])
        if (h and h in ABSTRACT_START_HEADINGS) or (h_first and h_first in ABSTRACT_START_HEADINGS):
            body_start_y0 = b["y0"]
            break
        if (
            len(b["text"]) >= 240
            and b["text"].count(". ") >= 2
            and not _EMAIL_RE.search(b["text"])
            and not _JOURNAL_CITE_RE.search(b["text"])
            and not _AFFILIATION_HINT_RE.search(b["text"])
        ):
            body_start_y0 = b["y0"]
            break

    return title_id, title_y1, body_start_y0


def build_skip_plan(pdf_path: Path) -> SkipPlan:
    import pymupdf

    doc = pymupdf.open(str(pdf_path))
    try:
        total_pages = len(doc)
        plan = SkipPlan(
            total_pages=total_pages,
            pages_to_translate=[],
            pages_spec=None,
        )
        if total_pages == 0:
            return plan

        ref_min_page = max(2, total_pages // 2)
        in_terminal_backmatter = False
        in_skipped_section = False

        p1_blocks_raw = _extract_page_blocks(doc[0])
        p1_page_h = float(doc[0].rect.height)
        p1_title_id, p1_title_y1, p1_body_start_y0 = _find_p1_boundaries(p1_blocks_raw, p1_page_h)

        for page_idx in range(total_pages):
            page_num = page_idx + 1
            page = doc[page_idx]
            page_w = float(page.rect.width)
            page_h = float(page.rect.height)
            blocks = _extract_page_blocks(page) if page_idx > 0 else p1_blocks_raw
            ordered = _sort_blocks_reading_order(blocks, page_w)

            all_sizes = sorted(
                b["median_size"] for b in ordered if len(b["text"]) >= 40 and b["median_size"] > 0
            )
            page_body_size = all_sizes[len(all_sizes) // 2] if all_sizes else 10.0

            page_has_translatable = False

            for b in ordered:
                text = b["text"]
                first_line = b["first_line"]
                is_p1_title = page_idx == 0 and b["id"] == p1_title_id
                is_margin = (b["y1"] <= page_h * 0.045 or b["y0"] >= page_h * 0.95) and len(text) <= 220

                if is_p1_title:
                    page_has_translatable = True
                    continue

                if in_terminal_backmatter:
                    _record_skip(plan, text)
                    continue

                # Page 1 metadata: strictly above Abstract/body start, OR small footer affiliations/copyright.
                if page_idx == 0:
                    if b["y0"] < p1_body_start_y0 - 2 and not _is_main_body_heading(first_line):
                        if _is_journal_badge(text) or b["y0"] >= p1_title_y1 - 6:
                            _record_skip_block(plan, b, include_lines=True)
                            continue
                    if (
                        b["y0"] >= page_h * 0.68
                        and b["median_size"] <= page_body_size * 0.92
                        and _AFFILIATION_HINT_RE.search(text)
                    ):
                        _record_skip_block(plan, b, include_lines=True)
                        continue
                    if _METADATA_LINE_RE.search(text) and len(text) <= 600:
                        _record_skip(plan, text)
                        continue
                    if is_margin:
                        _record_skip(plan, text)
                        continue
                    if len(_normalize(text)) >= 6:
                        page_has_translatable = True
                    continue

                # Pages 2..N
                if page_num >= ref_min_page and (
                    _is_terminal_heading(text) or (_is_terminal_heading(first_line) and len(first_line) <= 40)
                ):
                    in_terminal_backmatter = True
                    _record_skip(plan, text)
                    continue

                if _is_non_terminal_backmatter_heading(text):
                    in_skipped_section = True
                    _record_skip(plan, text)
                    continue

                if _is_main_body_heading(text) or (_is_main_body_heading(first_line) and len(first_line) <= 45):
                    in_skipped_section = False
                    page_has_translatable = True
                    continue

                if _is_non_terminal_backmatter_heading(first_line) and len(first_line) <= 45:
                    in_skipped_section = True
                    _record_skip(plan, text)
                    continue

                if in_skipped_section:
                    _record_skip(plan, text)
                    continue

                if is_margin:
                    _record_skip(plan, text)
                    continue

                if _METADATA_LINE_RE.search(text) and len(text) <= 500:
                    _record_skip(plan, text)
                    continue

                if _REF_ENTRY_RE.match(text) and page_num >= ref_min_page:
                    _record_skip(plan, text)
                    continue

                if len(_normalize(text)) >= 6:
                    page_has_translatable = True

            if page_has_translatable:
                plan.pages_to_translate.append(page_num)

        if not plan.pages_to_translate:
            plan.pages_to_translate = [1]

        plan.pages_spec = (
            None
            if len(plan.pages_to_translate) == total_pages
            else _format_page_ranges(plan.pages_to_translate)
        )
        plan.skip_prefixes = list(dict.fromkeys(plan.skip_prefixes))
        logger.info(
            "SkipPlan: %d/%d pages selected (spec=%s), %d skip texts, %d skip prefixes",
            len(plan.pages_to_translate),
            total_pages,
            plan.pages_spec,
            len(plan.skip_texts_norm),
            len(plan.skip_prefixes),
        )
        return plan
    finally:
        doc.close()


def should_skip_item(
    raw_input: str,
    layout_label: str | None,
    skip_plan: SkipPlan | None,
) -> bool:
    if skip_plan is None:
        return False
    plain = _strip_tags(raw_input)
    if not plain:
        return False

    if layout_label == "abandon":
        return True

    if layout_label == "title":
        return (
            _is_terminal_heading(plain)
            or _is_non_terminal_backmatter_heading(plain)
            or _is_correspondence_label(plain)
            or _is_journal_badge(plain)
        )

    if _is_journal_badge(plain):
        return True
    if _is_terminal_heading(plain) or _is_non_terminal_backmatter_heading(plain):
        return True
    if _DOI_URL_RE.match(plain):
        return True
    if _JOURNAL_CITE_RE.search(plain) and len(plain) <= 240:
        return True
    if _EMAIL_RE.search(plain) and len(plain) <= 200:
        return True
    if _METADATA_LINE_RE.search(plain) and len(plain) <= 500:
        return True
    if _REF_ENTRY_RE.match(plain):
        return True

    norm = _normalize(plain)
    if len(norm) >= 12:
        if norm in skip_plan.skip_texts_norm:
            return True
        if len(norm) >= 18:
            for skipped in skip_plan.skip_texts_norm:
                if len(skipped) >= 18 and (norm in skipped or skipped in norm):
                    return True
        if len(norm) >= 48:
            prefix = norm[:48]
            for sp in skip_plan.skip_prefixes:
                if prefix == sp:
                    return True
            head, tail = norm[:24], norm[-24:]
            for skipped in skip_plan.skip_texts_norm:
                if len(skipped) >= 48 and (head in skipped or tail in skipped):
                    return True
    return False


def _parse_json_list(raw: str) -> list[dict[str, Any]] | None:
    candidate = raw.strip()
    fence = _FENCE_RE.match(candidate)
    if fence:
        candidate = fence.group(1).strip()
    try:
        data = json.loads(candidate)
    except ValueError:
        return None
    if not isinstance(data, list):
        return None
    if not all(isinstance(x, dict) and "id" in x and "output" in x for x in data):
        return None
    return data


class SelectiveOpenAITranslator(OpenAITranslator):
    """Wraps OpenAITranslator to pass skipped non-body items through verbatim."""

    def __init__(self, *args: Any, skip_plan: SkipPlan | None = None, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._skip_plan = skip_plan

    def llm_translate(
        self,
        text: str | None,
        ignore_cache: bool = False,
        rate_limit_params: dict[str, Any] | None = None,
    ) -> str:
        """Intercept skipped items BEFORE BabelDOC's cache lookup so prior full-mode
        cache entries cannot leak translations into body-only output, and skipped
        outputs never pollute the shared cache used by full mode."""
        if text is None or self._skip_plan is None:
            return super().llm_translate(text, ignore_cache=ignore_cache, rate_limit_params=rate_limit_params)

        batch_match = _BATCH_RE.match(text)
        if batch_match:
            prefix_prompt, json_str = batch_match.group(1), batch_match.group(2)
            try:
                items = json.loads(json_str)
            except ValueError:
                return super().llm_translate(text, ignore_cache=ignore_cache, rate_limit_params=rate_limit_params)
            if not isinstance(items, list):
                return super().llm_translate(text, ignore_cache=ignore_cache, rate_limit_params=rate_limit_params)

            kept: list[dict[str, Any]] = []
            skipped_by_id: dict[Any, str] = {}
            for it in items:
                if not isinstance(it, dict) or "id" not in it or "input" not in it:
                    return super().llm_translate(text, ignore_cache=ignore_cache, rate_limit_params=rate_limit_params)
                if should_skip_item(str(it["input"]), it.get("layout_label"), self._skip_plan):
                    skipped_by_id[it["id"]] = str(it["input"])
                else:
                    kept.append(it)

            if not kept:
                return json.dumps(
                    [{"id": it["id"], "output": it["input"]} for it in items],
                    ensure_ascii=False,
                )
            if not skipped_by_id:
                return super().llm_translate(text, ignore_cache=ignore_cache, rate_limit_params=rate_limit_params)

            filtered_prompt = f"{prefix_prompt}{json.dumps(kept, ensure_ascii=False, indent=2)}"
            raw_resp = super().llm_translate(
                filtered_prompt,
                ignore_cache=ignore_cache,
                rate_limit_params=rate_limit_params,
            )
            parsed = _parse_json_list(raw_resp)
            if parsed is None:
                logger.warning("Selective translator failed to parse partial JSON; falling back to full batch.")
                return super().llm_translate(text, ignore_cache=ignore_cache, rate_limit_params=rate_limit_params)

            translated_by_id = {entry["id"]: entry["output"] for entry in parsed}
            merged: list[dict[str, Any]] = []
            for it in items:
                item_id = it["id"]
                if item_id in skipped_by_id:
                    merged.append({"id": item_id, "output": skipped_by_id[item_id]})
                elif item_id in translated_by_id:
                    merged.append({"id": item_id, "output": translated_by_id[item_id]})
                else:
                    merged.append({"id": item_id, "output": it["input"]})
            return json.dumps(merged, ensure_ascii=False)

        single_match = _SINGLE_RE.search(text)
        if single_match:
            src = single_match.group(1).strip()
            if should_skip_item(src, None, self._skip_plan):
                return src

        return super().llm_translate(text, ignore_cache=ignore_cache, rate_limit_params=rate_limit_params)
