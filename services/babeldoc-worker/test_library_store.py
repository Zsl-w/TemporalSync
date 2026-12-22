"""Unit tests for services/babeldoc-worker/library_store.py."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from library_store import LibraryStore, LibraryValidationError  # noqa: E402


class LibraryStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.store = LibraryStore(Path(self._tmp.name) / "library", max_pdf_bytes=1024 * 1024)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_lww_upsert_and_hifi_protection(self) -> None:
        job_id = "a" * 64
        self.store.upsert_paper(
            "p1",
            {
                "id": "p1",
                "title": "Old Title",
                "authors": [],
                "hifiJobId": job_id,
                "updatedAt": "2026-12-20T10:00:00Z",
                "extractedPages": [{"pageNumber": 1, "text": "huge"}],
            },
        )
        # Older write must not overwrite newer record
        kept = self.store.upsert_paper(
            "p1",
            {
                "id": "p1",
                "title": "Stale Title",
                "updatedAt": "2026-12-19T10:00:00Z",
            },
        )
        self.assertEqual(kept["title"], "Old Title")
        self.assertNotIn("extractedPages", kept)
        self.assertEqual(self.store.get_referenced_hifi_job_ids(), {job_id})

        # Newer write wins
        updated = self.store.upsert_paper(
            "p1",
            {
                "id": "p1",
                "title": "New Title",
                "hifiJobId": job_id,
                "updatedAt": "2026-12-22T10:00:00Z",
            },
        )
        self.assertEqual(updated["title"], "New Title")

    def test_pdf_save_validation_and_delete_cleanup(self) -> None:
        self.store.upsert_paper("p2", {"id": "p2", "title": "Paper 2", "updatedAt": "2026-12-20T00:00:00Z"})
        with self.assertRaises(LibraryValidationError):
            self.store.save_paper_pdf("p2", b"not a pdf")

        size = self.store.save_paper_pdf("p2", b"%PDF-1.7\nhello")
        self.assertGreater(size, 5)
        self.assertIsNotNone(self.store.get_paper_pdf_path("p2"))

        self.store.put_annotations("p2", [{"id": "ann1", "page": 1}], updated_at="2026-12-21T00:00:00Z")
        self.assertEqual(len(self.store.get_annotations("p2")["annotations"]), 1)

        tomb = self.store.delete_paper("p2", deleted_at="2026-12-22T00:00:00Z")
        self.assertEqual(tomb["deletedAt"], "2026-12-22T00:00:00Z")
        self.assertIsNone(self.store.get_paper_pdf_path("p2"))
        self.assertEqual(self.store.get_annotations("p2")["annotations"], [])

    def test_path_traversal_rejected(self) -> None:
        with self.assertRaises(LibraryValidationError):
            self.store.upsert_paper("../evil", {"title": "bad"})
        with self.assertRaises(LibraryValidationError):
            self.store.get_paper_pdf_path("a/b")
        with self.assertRaises(LibraryValidationError):
            self.store.upsert_collection("..secret", {"name": "bad"})

    def test_batch_and_collections(self) -> None:
        res = self.store.apply_batch(
            papers=[{"id": "p3", "title": "P3", "collectionIds": ["c1"], "updatedAt": "2026-12-22T01:00:00Z"}],
            collections=[{"id": "c1", "name": "MS", "color": "cobalt", "updatedAt": "2026-12-22T01:00:00Z"}],
        )
        self.assertEqual(len(res["papers"]), 1)
        self.assertEqual(len(res["collections"]), 1)
        snap = self.store.get_snapshot()
        self.assertEqual(len(snap["papers"]), 1)
        self.assertEqual(len(snap["collections"]), 1)


if __name__ == "__main__":
    unittest.main()
