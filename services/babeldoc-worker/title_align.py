"""Post-process BabelDOC output to remove spurious 2em first-line indents on flush-left titles."""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

_TM_RE = re.compile(
    rb"(BT\s+\S+\s+([0-9]+(?:\.[0-9]+)?)\s+Tf\s+1\s+0\s+0\s+1\s+)(-?[0-9]+(?:\.[0-9]+)?)\s+(-?[0-9]+(?:\.[0-9]+)?)\s+Tm"
)


def _line_stats(line: dict[str, Any]) -> tuple[float, float, float, float, float, float] | None:
    spans = [s for s in line.get("spans", []) if s.get("text", "").strip()]
    if not spans:
        return None
    x0, y0, x1, y1 = (float(v) for v in line["bbox"])
    sizes = [float(s.get("size", 0)) for s in spans if float(s.get("size", 0)) > 0]
    if not sizes:
        return None
    avg_size = max(sizes)
    first_origin = spans[0].get("origin")
    origin_y = float(first_origin[1]) if first_origin and len(first_origin) >= 2 else y1
    return x0, y0, x1, y1, avg_size, origin_y


def _collect_large_line_runs(page: Any, min_size: float = 13.0) -> list[list[tuple[float, float, float, float, float, float]]]:
    """Collect consecutive runs of same-size large lines (>= min_size) sorted by reading order,
    even when PyMuPDF splits lines across separate blocks or merges badges into the same block."""
    large_lines: list[tuple[float, float, float, float, float, float]] = []
    page_dict = page.get_text("dict")
    for blk in page_dict.get("blocks", []):
        if blk.get("type") != 0:
            continue
        for line in blk.get("lines", []):
            st = _line_stats(line)
            if st and st[4] >= min_size:
                large_lines.append(st)
    large_lines.sort(key=lambda ln: (ln[1], ln[0]))

    runs: list[list[tuple[float, float, float, float, float, float]]] = []
    current: list[tuple[float, float, float, float, float, float]] = []
    for st in large_lines:
        if not current:
            current = [st]
            continue
        prev = current[-1]
        same_size = abs(st[4] - prev[4]) <= 2.0
        vertical_gap = st[1] - prev[1]
        close_vertically = -4.0 <= vertical_gap <= prev[4] * 2.2
        if same_size and close_vertically:
            current.append(st)
        else:
            if len(current) >= 2:
                runs.append(current)
            current = [st]
    if len(current) >= 2:
        runs.append(current)
    return runs


def _overlaps_flush_left_original_title(
    orig_runs: list[list[tuple[float, float, float, float, float, float]]],
    t_l0: tuple[float, float, float, float, float, float],
    t_l1: tuple[float, float, float, float, float, float],
) -> bool:
    t_top = min(t_l0[1], t_l1[1])
    t_bot = max(t_l0[3], t_l1[3])
    for run in orig_runs:
        ol0, ol1 = run[0], run[1]
        r_top = min(ln[1] for ln in run)
        r_bot = max(ln[3] for ln in run)
        if r_bot < t_top - 12 or r_top > t_bot + 12:
            continue
        # Original title must be flush-left on its first two lines and aligned with translated line 2.
        if abs(ol0[0] - ol1[0]) <= 3.0 and abs(ol0[0] - t_l1[0]) <= 15.0:
            return True
    return False


def _find_spurious_indents(orig_page: Any, out_page: Any) -> list[dict[str, float]]:
    """Return list of {dx, sz0, stream_x0, stream_y} fixes for one page."""
    fixes: list[dict[str, float]] = []
    crop = out_page.cropbox
    media = out_page.mediabox
    orig_runs = _collect_large_line_runs(orig_page, min_size=12.0)
    out_runs = _collect_large_line_runs(out_page, min_size=13.0)

    for run in out_runs:
        l0, l1 = run[0], run[1]
        sz0 = l0[4]
        dx = l0[0] - l1[0]
        if not (1.4 * sz0 <= dx <= 2.6 * sz0):
            continue
        if not _overlaps_flush_left_original_title(orig_runs, l0, l1):
            continue
        stream_x0 = l0[0] + float(crop.x0)
        stream_y = float(media.y1) - (l0[5] + float(crop.y0))
        fixes.append({
            "dx": dx,
            "sz0": sz0,
            "stream_x0": stream_x0,
            "stream_y": stream_y,
            "orig_l1_x0": l1[0],
            "orig_l0_y0": l0[1],
        })
    return fixes


def fix_spurious_title_indents(input_pdf: Path, output_pdf: Path) -> int:
    """Shift flush-left title first lines back left when BabelDOC adds a spurious ~2em indent.

    Returns the number of title lines adjusted. On any error, leaves `output_pdf` untouched.
    """
    import pymupdf

    tmp_path = output_pdf.with_suffix(output_pdf.suffix + ".align.tmp")
    total_fixed = 0
    try:
        orig_doc = pymupdf.open(str(input_pdf))
        out_doc = pymupdf.open(str(output_pdf))
        try:
            pages_to_scan = min(2, len(orig_doc), len(out_doc))
            for page_idx in range(pages_to_scan):
                orig_page = orig_doc[page_idx]
                out_page = out_doc[page_idx]
                fixes = _find_spurious_indents(orig_page, out_page)
                if not fixes:
                    continue

                for xref in out_page.get_contents():
                    stream = out_doc.xref_stream(xref)
                    if not stream:
                        continue
                    changed_here = 0

                    def _shift(match: re.Match[bytes]) -> bytes:
                        nonlocal changed_here
                        prefix = match.group(1)
                        tf_size = float(match.group(2))
                        tm_x = float(match.group(3))
                        tm_y = float(match.group(4))
                        for fx in fixes:
                            if (
                                abs(tf_size - fx["sz0"]) <= 0.6
                                and abs(tm_y - fx["stream_y"]) <= 3.0
                                and tm_x >= fx["stream_x0"] - 4.0
                            ):
                                changed_here += 1
                                new_x = tm_x - fx["dx"]
                                return f"{prefix.decode('latin1')}{new_x:.6f} {match.group(4).decode('latin1')} Tm".encode("latin1")
                        return match.group(0)

                    updated = _TM_RE.sub(_shift, stream)
                    if changed_here > 0:
                        out_doc.update_stream(xref, updated)
                        total_fixed += len(fixes)
                        logger.info(
                            "Fixed spurious title indent on p.%d (%d glyph placements shifted)",
                            page_idx + 1,
                            changed_here,
                        )

            if total_fixed == 0:
                return 0

            out_doc.save(str(tmp_path), garbage=0, deflate=True)
        finally:
            orig_doc.close()
            out_doc.close()

        # Verify the saved PDF opens cleanly and line 0 now aligns with line 1.
        check_orig = pymupdf.open(str(input_pdf))
        check_new = pymupdf.open(str(tmp_path))
        try:
            if len(check_new) != len(check_orig):
                raise ValueError("page count mismatch after title alignment")
            remaining = _find_spurious_indents(check_orig[0], check_new[0])
            if remaining:
                logger.warning("Title alignment left %d indent(s); keeping original output.", len(remaining))
                tmp_path.unlink(missing_ok=True)
                return 0
        finally:
            check_orig.close()
            check_new.close()

        os.replace(tmp_path, output_pdf)
        return total_fixed
    except Exception:
        logger.exception("fix_spurious_title_indents failed; keeping original PDF.")
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        return 0
