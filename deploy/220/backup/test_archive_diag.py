"""Kiểm thử lưu trữ chẩn đoán:  python3 -m unittest discover -s deploy/220/backup -p 'test_archive_diag.py'  (không cần root)."""
import datetime
import gzip
import hashlib
import os
import stat
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location("archive_diag", os.path.join(HERE, "archive-diag.py"))
A = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(A)

TODAY = datetime.date(2026, 10, 24)


def write(path, text):
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.src = os.path.join(self.tmp.name, "diag")
        self.dest = os.path.join(self.tmp.name, "archive")
        os.makedirs(self.src)
        self.body = '{"uid":"a"}\n{"uid":"b"}\n'
        write(os.path.join(self.src, "2026-10-01.jsonl"), self.body)
        write(os.path.join(self.src, "2026-10-22.jsonl"), "x\n")   # đúng hạn mức min-age=2
        write(os.path.join(self.src, "2026-10-23.jsonl"), "y\n")   # quá mới
        write(os.path.join(self.src, "2026-10-24.jsonl"), "z\n")   # hôm nay
        write(os.path.join(self.src, "users-seen.json"), "{}")
        write(os.path.join(self.src, "notes.txt"), "n")

    def tearDown(self):
        self.tmp.cleanup()

    def test_archives_complete_days_only_and_never_touches_source(self):
        before = sorted(os.listdir(self.src))
        r = A.run(self.src, self.dest, 2, today=TODAY)
        self.assertEqual(r["saved"], ["2026-10-01.jsonl", "2026-10-22.jsonl"])
        self.assertEqual(r["failed"], [])
        self.assertEqual(sorted(os.listdir(self.src)), before)       # nguồn nguyên vẹn
        gz = os.path.join(self.dest, "2026-10-01.jsonl.gz")
        with gzip.open(gz, "rt", encoding="utf-8") as f:
            self.assertEqual(f.read(), self.body)
        self.assertEqual(stat.S_IMODE(os.stat(gz).st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(os.stat(self.dest).st_mode), 0o700)
        sha, lines, size = A.read_sidecar(gz + ".sha256")
        self.assertEqual((sha, lines, size), (hashlib.sha256(self.body.encode()).hexdigest(), 2, len(self.body)))
        self.assertFalse([n for n in os.listdir(self.dest) if n.startswith(".tmp")])

    def test_rerun_skips_unchanged_and_resaves_changed(self):
        A.run(self.src, self.dest, 2, today=TODAY)
        r = A.run(self.src, self.dest, 2, today=TODAY)
        self.assertEqual((r["saved"], len(r["skipped"])), ([], 2))
        write(os.path.join(self.src, "2026-10-01.jsonl"), self.body + '{"uid":"c"}\n')
        r = A.run(self.src, self.dest, 2, today=TODAY)
        self.assertEqual(r["saved"], ["2026-10-01.jsonl"])
        with gzip.open(os.path.join(self.dest, "2026-10-01.jsonl.gz"), "rt", encoding="utf-8") as f:
            self.assertEqual(f.read().count("\n"), 3)

    def test_dry_run_writes_nothing(self):
        r = A.run(self.src, self.dest, 2, dry_run=True, today=TODAY)
        self.assertEqual(r["saved"], ["2026-10-01.jsonl", "2026-10-22.jsonl"])
        self.assertFalse(os.path.exists(self.dest))

    def test_main_rejects_zero_min_age(self):
        self.assertEqual(A.main(["--src", self.src, "--dest", self.dest, "--min-age-days", "0"]), 2)
        self.assertEqual(A.main(["--src", os.path.join(self.tmp.name, "none"), "--dest", self.dest]), 2)


if __name__ == "__main__":
    unittest.main()
