"""Turn an uploaded file into located text segments, then into retrieval chunks.

Every segment keeps a human-readable locator ("p3", "slide 4", "§ Pricing ¶2", "L10-L24", "rows 2-41")
so citations can point back to the exact place in the source.
"""
from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass

ALLOWED = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".csv": "text/csv",
}
MAX_BYTES = 25 * 1024 * 1024


@dataclass
class Segment:
    locator: str
    text: str


@dataclass
class Chunk:
    ordinal: int
    locator: str
    content: str


class UnsupportedFile(ValueError):
    pass


def extension(filename: str) -> str:
    m = re.search(r"(\.[A-Za-z0-9]+)$", filename or "")
    ext = (m.group(1) if m else "").lower()
    if ext not in ALLOWED:
        raise UnsupportedFile(f"unsupported file type {ext or '(none)'}; allowed: {', '.join(sorted(ALLOWED))}")
    return ext


def _clean(text: str) -> str:
    text = text.replace("\x00", " ").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t ]+", " ", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def extract_segments(filename: str, data: bytes) -> list[Segment]:
    ext = extension(filename)
    if ext == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(data))
        return [Segment(f"p{i}", t) for i, page in enumerate(reader.pages, 1)
                if (t := _clean(page.extract_text() or ""))]
    if ext == ".pptx":
        from pptx import Presentation
        out = []
        for i, slide in enumerate(Presentation(io.BytesIO(data)).slides, 1):
            parts = []
            for shape in slide.shapes:
                if getattr(shape, "has_text_frame", False) and shape.has_text_frame:
                    parts.append(shape.text_frame.text)
                if getattr(shape, "has_table", False) and shape.has_table:
                    for row in shape.table.rows:
                        parts.append(" | ".join(c.text for c in row.cells))
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
                notes = slide.notes_slide.notes_text_frame.text
                if notes.strip():
                    parts.append("Notes: " + notes)
            if (t := _clean("\n".join(parts))):
                out.append(Segment(f"slide {i}", t))
        return out
    if ext == ".docx":
        import docx
        doc = docx.Document(io.BytesIO(data))
        out, heading, para_no, buf = [], "", 0, []

        def flush():
            if buf:
                out.append(Segment(f"§ {heading} ¶{para_no - len(buf) + 1}-{para_no}" if heading
                                   else f"¶{para_no - len(buf) + 1}-{para_no}", _clean("\n".join(buf))))
                buf.clear()

        for p in doc.paragraphs:
            if not p.text.strip():
                continue
            if p.style is not None and p.style.name.lower().startswith("heading"):
                flush()
                heading, para_no = p.text.strip()[:60], 0
                continue
            para_no += 1
            buf.append(p.text)
            if sum(len(b) for b in buf) > 1500:
                flush()
        flush()
        for ti, table in enumerate(doc.tables, 1):
            rows = [" | ".join(c.text for c in r.cells) for r in table.rows]
            if (t := _clean("\n".join(rows))):
                out.append(Segment(f"table {ti}", t))
        return out
    text = data.decode("utf-8-sig", errors="replace")
    if ext == ".csv":
        rows = list(csv.reader(io.StringIO(text)))
        out = []
        for start in range(0, len(rows), 40):
            block = rows[start:start + 40]
            if (t := _clean("\n".join(", ".join(r) for r in block))):
                out.append(Segment(f"rows {start + 1}-{start + len(block)}", t))
        return out
    lines = text.split("\n")
    out = []
    for start in range(0, len(lines), 30):
        block = lines[start:start + 30]
        if (t := _clean("\n".join(block))):
            out.append(Segment(f"L{start + 1}-L{start + len(block)}", t))
    return out


def chunk_segments(segments: list[Segment], target: int = 1400, overlap: int = 150) -> list[Chunk]:
    """Pack segments into ~target-char chunks. A long segment is split with overlap; locators are kept."""
    chunks: list[Chunk] = []
    cur_text, cur_locs = "", []

    def emit(text: str, locs: list[str]):
        loc = locs[0] if len(locs) == 1 else f"{locs[0]} – {locs[-1]}"
        chunks.append(Chunk(len(chunks), loc, text.strip()))

    for seg in segments:
        if len(seg.text) > target:
            if cur_text:
                emit(cur_text, cur_locs)
                cur_text, cur_locs = "", []
            start = 0
            while start < len(seg.text):
                end = min(len(seg.text), start + target)
                if end < len(seg.text):                      # prefer to break on a sentence/line end
                    cut = max(seg.text.rfind("\n", start, end), seg.text.rfind(". ", start, end))
                    if cut > start + target // 2:
                        end = cut + 1
                emit(seg.text[start:end], [seg.locator])
                if end >= len(seg.text):
                    break
                start = max(end - overlap, start + 1)
            continue
        if cur_text and len(cur_text) + len(seg.text) + 2 > target:
            emit(cur_text, cur_locs)
            cur_text, cur_locs = "", []
        cur_text = (cur_text + "\n\n" + seg.text) if cur_text else seg.text
        cur_locs.append(seg.locator)
    if cur_text:
        emit(cur_text, cur_locs)
    return chunks
