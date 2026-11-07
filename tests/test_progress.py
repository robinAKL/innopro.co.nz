"""Offline tests for intake progress (T-20): stages reported by process_document and the ETA shown.
Run: python tests/test_progress.py   (no Azure access needed)"""
import sys
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "api"))

from app import clients, extract, knowledge, kx  # noqa: E402
from app.intake import progress_view  # noqa: E402


def test_no_eta_before_two_chunks():
    v = progress_view({"stage": "extracting", "chunks_total": 20, "chunks_done": 1, "extract_started": 100.0}, 130.0)
    assert v["percent"] == 5 and "eta_seconds" not in v


def test_eta_is_a_range_from_measured_rate():
    # 4 chunks in 40 s → 10 s/chunk; 16 left → 160 s + 10 s saving allowance = 170 s → 0.8×–1.4×
    v = progress_view({"stage": "extracting", "chunks_total": 20, "chunks_done": 4, "extract_started": 0.0,
                       "units_found": 9}, 40.0)
    assert v["percent"] == 20 and v["eta_seconds"] == [136, 238] and v["units_found"] == 9
    assert "extract_started" not in v


def test_other_stages_have_no_percent():
    assert "percent" not in progress_view({"stage": "reading"}, 0)
    assert "percent" not in progress_view({"stage": "embedding", "chunks_total": 5}, 0)
    assert progress_view({"stage": "saving", "chunks_total": 5, "chunks_done": 5}, 0)["percent"] == 100
    assert progress_view(None, 0) is None


class FakeConn:
    def __init__(self):
        self.sql = []

    def execute(self, sql, params=None):
        self.sql.append(sql)
        if sql.startswith("SELECT v.blob_path"):
            return SimpleNamespace(fetchone=lambda: ("ZZ-E2E-001/d/v1/a.txt", 1, "ZZ-E2E-001", None, "pending"))
        if "RETURNING id" in sql:
            return SimpleNamespace(fetchone=lambda: (f"chunk-{len(self.sql)}",))
        if sql.startswith("SELECT id FROM kb.spaces"):
            return SimpleNamespace(fetchone=lambda: ("space-id",))
        return SimpleNamespace(fetchone=lambda: None)

    @contextmanager
    def transaction(self):
        yield

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_process_document_reports_each_stage():
    text = "\n\n".join(f"Paragraph {i}. " + "Orders over 50 units need manager approval. " * 30 for i in range(12))
    fakes = {
        "pg_connect": lambda: FakeConn(),
        "blob_container": lambda: SimpleNamespace(download_blob=lambda p: SimpleNamespace(readall=lambda: text.encode())),
        "embed": lambda texts: [[0.0] * 3 for _ in texts],
        "openai_client": lambda: None,
        "setting": lambda name: "test",
    }
    saved = {k: getattr(clients, k) for k in fakes}
    saved_kx = kx.extract_chunk
    for k, v in fakes.items():
        setattr(clients, k, v)
    kx.extract_chunk = lambda *a, **kw: SimpleNamespace(kept=[], dropped={})
    states = []
    try:
        report = knowledge.process_document("d", progress=states.append)
    finally:
        for k, v in saved.items():
            setattr(clients, k, v)
        kx.extract_chunk = saved_kx
    stages = [s["stage"] for s in states]
    assert stages[:3] == ["reading", "embedding", "extracting"] and stages[-1] == "saving", stages
    extracting = [s for s in states if s["stage"] == "extracting"]
    total = extracting[0]["chunks_total"]
    assert total == report["chunks_sent_to_extraction"] > 1
    assert [s["chunks_done"] for s in extracting] == list(range(total + 1))


def test_progress_callback_errors_do_not_stop_processing():
    def broken(state):
        raise RuntimeError("db down")
    fakes = {"pg_connect": lambda: FakeConn(),
             "blob_container": lambda: SimpleNamespace(download_blob=lambda p: SimpleNamespace(readall=lambda: b"short text")),
             "embed": lambda texts: [[0.0] * 3 for _ in texts], "openai_client": lambda: None, "setting": lambda n: "test"}
    saved = {k: getattr(clients, k) for k in fakes}
    saved_kx = kx.extract_chunk
    for k, v in fakes.items():
        setattr(clients, k, v)
    kx.extract_chunk = lambda *a, **kw: SimpleNamespace(kept=[], dropped={})
    try:
        assert knowledge.process_document("d", progress=broken)["status"] == "parsed"
    finally:
        for k, v in saved.items():
            setattr(clients, k, v)
        kx.extract_chunk = saved_kx


if __name__ == "__main__":
    assert extract  # the extractor is exercised through process_document
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
        print("ok", t.__name__)
    print(f"{len(tests)} passed")
