"""Expenses (T-25): receipt → AI-prefilled claim → cross-approval → optional "paid" record → summaries.

Rules (all enforced here, never only in the UI):
  * Identity is the Entra object id (Staff.user_id). Names are display only.
  * Only the submitter edits, submits, withdraws or discards their own claim.
  * Approve / reject / mark paid: any staff member EXCEPT the submitter (the database repeats this check).
  * Reject needs a reason. "Paid" only records an off-system bank transfer; nothing here moves money.
  * Every change writes fin.expense_events (append-only for the API role).
  * All staff can read all claims: approvals and the company summary need it.

POST  /api/expenses/receipts            multipart file → receipt stored, AI reads it, draft created
POST  /api/expenses                     JSON → draft without a receipt
GET   /api/expenses                     list: scope=mine|to_approve|all, status, category, month, date_from,
                                        date_to, submitter, q, page, size
GET   /api/expenses/summary             totals by month / category / person / status, each with its drilldown filter
GET   /api/expenses/export.csv          same filters as the list
GET   /api/expenses/meta                categories, statuses, who am I
GET   /api/expenses/version             {version, last_change, count}: poll for a live dashboard
GET   /api/expenses/{id}                claim + history + checks + possible duplicates
GET   /api/expenses/{id}/receipt        the original receipt file
PATCH /api/expenses/{id}                edit (draft or rejected, submitter only)
POST  /api/expenses/{id}/{action}       submit | withdraw | discard | approve | reject | paid
GET   /api/people                       staff seen by the system (for filters)
"""
from __future__ import annotations

import base64
import csv
import datetime as dt
import hashlib
import io
import json
import re
import uuid
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from schemas import expense_models as em

from . import clients
from .auth import Staff, require_staff

router = APIRouter(prefix="/api", tags=["expenses"])
PROMPT_VERSION = "rx-v1"
MAX_RECEIPT_BYTES = 10 * 1024 * 1024
RECEIPT_TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
                 ".pdf": "application/pdf"}
RECEIPTS_CONTAINER = "receipts"
CENT = Decimal("0.01")

STATUSES = ("draft", "submitted", "approved", "rejected", "paid", "discarded")
STATUS_LABELS = {"draft": ("Draft", "草稿"), "submitted": ("Awaiting approval", "待审批"),
                 "approved": ("Approved", "已批准"), "rejected": ("Rejected", "已驳回"),
                 "paid": ("Paid", "已付款"), "discarded": ("Discarded", "已作废")}
CATEGORY_LABELS = {
    "travel": ("Travel", "差旅交通"), "accommodation": ("Accommodation", "住宿"),
    "meals_entertainment": ("Meals & entertainment", "餐饮招待"),
    "software_subscription": ("Software & subscriptions", "软件订阅"), "hardware": ("Hardware", "硬件设备"),
    "office_supplies": ("Office supplies", "办公用品"), "telecom": ("Phone & internet", "通讯网络"),
    "professional_services": ("Professional services", "专业服务"), "training": ("Training", "培训"),
    "marketing": ("Marketing", "市场推广"), "vehicle_fuel": ("Vehicle & fuel", "车辆油费"),
    "parking": ("Parking", "停车"), "other": ("Other", "其他"),
}
assert set(CATEGORY_LABELS) == set(em.CATEGORIES)
SPEND_STATUSES = ("submitted", "approved", "paid")       # what "money used" means in the summary
REPORTED_STATUSES = ("submitted", "approved", "rejected", "paid")

# action: (allowed from-statuses, to-status, who may do it)
TRANSITIONS: dict[str, tuple[frozenset[str], str, str]] = {
    "submit":   (frozenset({"draft", "rejected"}), "submitted", "owner"),
    "withdraw": (frozenset({"submitted"}), "draft", "owner"),
    "discard":  (frozenset({"draft", "rejected"}), "discarded", "owner"),
    "approve":  (frozenset({"submitted"}), "approved", "other"),
    "reject":   (frozenset({"submitted"}), "rejected", "other"),
    "paid":     (frozenset({"approved"}), "paid", "other"),
}
EDITABLE = frozenset({"draft", "rejected"})
EDIT_FIELDS = ("merchant", "description", "expense_date", "category", "currency", "amount", "amount_nzd",
               "gst_amount", "payment_method", "notes")


class RuleError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


# ------------------------------------------------------------------------------------ pure rules
def authorize(action: str, actor: str, submitter: str, status: str) -> str:
    """Return the new status, or raise RuleError(403 who / 409 state / 404 unknown action)."""
    if action not in TRANSITIONS:
        raise RuleError(404, f"unknown action {action}")
    allowed_from, to_status, who = TRANSITIONS[action]
    if who == "owner" and actor != submitter:
        raise RuleError(403, "only the person who submitted this claim can do that")
    if who == "other" and actor == submitter:
        raise RuleError(403, "you cannot approve, reject or mark paid your own claim")
    if status not in allowed_from:
        raise RuleError(409, f"cannot {action} a claim that is {status}")
    return to_status


def authorize_edit(actor: str, submitter: str, status: str) -> None:
    if actor != submitter:
        raise RuleError(403, "only the person who submitted this claim can edit it")
    if status not in EDITABLE:
        raise RuleError(409, f"a claim that is {status} cannot be edited")


def authorize_attachment(actor: str, submitter: str, status: str) -> None:
    if actor != submitter:
        raise RuleError(403, "only the submitter can add supporting documents")
    if status == "discarded":
        raise RuleError(409, "supporting documents cannot be added to a discarded claim")


def money(value) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        d = Decimal(str(value)).quantize(CENT, rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError):
        raise RuleError(422, f"not an amount: {value}")
    return d


def missing_for_submit(e: dict) -> list[str]:
    missing = [label for key, label in (("merchant", "merchant"), ("description", "what it was for"),
                                        ("expense_date", "date"), ("category", "category"),
                                        ("amount", "amount"), ("amount_nzd", "amount in NZD"))
               if e.get(key) in (None, "")]
    return missing


def submit_blockers(e: dict, today: dt.date | None = None) -> list[str]:
    today = today or dt.date.today()
    out = [f"missing {m}" for m in missing_for_submit(e)]
    d = e.get("expense_date")
    if isinstance(d, str):
        d = dt.date.fromisoformat(d)
    if d and d > today:
        out.append("date is in the future")
    for key in ("amount", "amount_nzd"):
        if e.get(key) is not None and Decimal(str(e[key])) <= 0:
            out.append(f"{key} must be greater than zero")
    if e.get("category") and e["category"] not in CATEGORY_LABELS:
        out.append("unknown category")
    return out


def dup_key(merchant: str | None, date, amount, currency: str | None) -> str | None:
    if not (merchant and date and amount is not None):
        return None
    date = date.isoformat() if hasattr(date, "isoformat") else str(date)
    norm = " ".join(str(merchant).casefold().split())
    return f"{norm}|{date}|{Decimal(str(amount)).quantize(CENT)}|{currency or 'NZD'}"


def record_checks(e: dict) -> list[dict]:
    """Receipt record-keeping checks (GST maths, NZ taxable-supply tiers) on the claim as it stands now."""
    raw = dict(e.get("extraction") or {})
    raw.update({"kind": raw.get("kind") or "other", "merchant_name": e.get("merchant"),
                "issue_date": e.get("expense_date"), "currency": e.get("currency") or "NZD",
                "total_amount": e.get("amount"), "gst_amount": e.get("gst_amount"),
                "description": e.get("description")})
    x = coerce_extraction(raw)
    checks = [c.model_dump() for c in em.run_checks(x) if c.code != "confidence"]
    if not e.get("receipt_blob"):
        checks.append({"code": "receipt", "level": "warn", "message": "No receipt attached."})
    return checks


def coerce_extraction(raw: dict) -> em.ReceiptExtraction:
    """Validate what the model returned; drop any field that does not fit instead of failing the upload."""
    fields = em.ReceiptExtraction.model_fields
    data = {k: v for k, v in (raw or {}).items() if k in fields}
    if data.get("kind") not in {k.value for k in em.DocumentKind}:
        data["kind"] = "other"
    if not isinstance(data.get("currency"), str) or not re.fullmatch(r"[A-Za-z]{3}", data.get("currency") or ""):
        data["currency"] = "NZD"
    else:
        data["currency"] = data["currency"].upper()
    if data.get("suggested_category") not in em.CATEGORIES:
        data["suggested_category"] = None
    if isinstance(data.get("description"), str):
        data["description"] = data["description"][:200]
    try:
        return em.ReceiptExtraction.model_validate(data)
    except Exception:
        good = {"kind": data["kind"], "currency": data["currency"]}
        for k, v in data.items():
            if k in good:
                continue
            try:
                em.ReceiptExtraction.model_validate({**good, k: v})
                good[k] = v
            except Exception:
                pass
        return em.ReceiptExtraction.model_validate(good)


def build_filters(p: dict, me: str) -> tuple[str, list]:
    """WHERE clause shared by list, summary and CSV so a summary figure always matches its drilldown."""
    where, args = ["e.status <> 'discarded'"], []
    scope = p.get("scope") or "all"
    if scope == "mine":
        where.append("e.submitter = %s"); args.append(me)
    elif scope == "to_approve":
        where.append("e.status = 'submitted' AND e.submitter <> %s"); args.append(me)
    elif scope != "all":
        raise RuleError(422, "scope must be mine, to_approve or all")
    if scope != "mine":
        # other people's drafts are private until submitted
        where.append("(e.status <> 'draft' OR e.submitter = %s)"); args.append(me)
    if p.get("status"):
        sts = [s for s in str(p["status"]).split(",") if s]
        if any(s not in STATUSES for s in sts):
            raise RuleError(422, "unknown status")
        where.append("e.status = ANY(%s)"); args.append(sts)
    if p.get("category"):
        cats = [c for c in str(p["category"]).split(",") if c]
        if any(c not in CATEGORY_LABELS for c in cats):
            raise RuleError(422, "unknown category")
        where.append("e.category = ANY(%s)"); args.append(cats)
    if p.get("month"):
        if not re.fullmatch(r"\d{4}-\d{2}", str(p["month"])):
            raise RuleError(422, "month must be YYYY-MM")
        where.append("to_char(e.expense_date, 'YYYY-MM') = %s"); args.append(p["month"])
    for key, op in (("date_from", ">="), ("date_to", "<=")):
        if p.get(key):
            try:
                args.append(dt.date.fromisoformat(str(p[key])))
            except ValueError:
                raise RuleError(422, f"{key} must be YYYY-MM-DD")
            where.append(f"e.expense_date {op} %s")
    if p.get("submitter"):
        where.append("e.submitter = %s"); args.append(p["submitter"])
    if p.get("q"):
        where.append("(e.merchant ILIKE %s OR e.description ILIKE %s OR e.ref ILIKE %s)")
        like = "%" + str(p["q"]).replace("%", r"\%").replace("_", r"\_") + "%"
        args += [like, like, like]
    return " AND ".join(where), args


def csv_safe(value) -> str:
    s = "" if value is None else str(value)
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s


# ------------------------------------------------------------------------------------ AI reading
def _prompt() -> str:
    for base in (Path(__file__).resolve().parents[1] / "prompts", Path(__file__).resolve().parents[2] / "prompts"):
        p = base / "receipt_extraction.md"
        if p.exists():
            return p.read_text(encoding="utf-8").split("```", 2)[1].strip()
    raise RuntimeError("prompts/receipt_extraction.md not found")


def read_receipt(filename: str, mime: str, data: bytes) -> tuple[em.ReceiptExtraction | None, str | None]:
    """Ask the model to read the receipt. Returns (extraction, None) or (None, reason) — never raises."""
    try:
        cats = "CATEGORIES: " + ", ".join(em.CATEGORIES)
        if mime == "application/pdf":
            from pypdf import PdfReader
            text = "\n".join((pg.extract_text() or "") for pg in PdfReader(io.BytesIO(data)).pages[:3]).strip()
            if len(text) >= 20:
                content = [{"type": "text", "text": f"{cats}\nFile: {filename}\nDocument text:\n{text[:8000]}"}]
            else:   # scanned PDF: let the model look at the file itself
                content = [{"type": "text", "text": f"{cats}\nFile: {filename}"},
                           {"type": "file", "file": {"filename": filename,
                                                     "file_data": "data:application/pdf;base64," + base64.b64encode(data).decode()}}]
        else:
            content = [{"type": "text", "text": f"{cats}\nFile: {filename}"},
                       {"type": "image_url", "image_url": {"url": f"data:{mime};base64," + base64.b64encode(data).decode()}}]
        resp = clients.openai_client().chat.completions.create(
            model=clients.setting("AI_CHAT_DEPLOYMENT"),
            messages=[{"role": "system", "content": _prompt()}, {"role": "user", "content": content}],
            response_format={"type": "json_object"}, max_completion_tokens=4000, reasoning_effort="low")
        raw = json.loads(resp.choices[0].message.content or "{}")
        return coerce_extraction(raw), None
    except Exception as exc:     # the claim can still be filled in by hand
        return None, f"could not read the receipt automatically ({type(exc).__name__})"


# ------------------------------------------------------------------------------------ database
COLS = ("id", "ref", "submitter", "status", "merchant", "description", "expense_date", "category", "currency",
        "amount", "amount_nzd", "gst_amount", "payment_method", "notes", "receipt_blob", "receipt_name",
        "receipt_mime", "receipt_sha256", "dup_key", "extraction", "approver", "decided_at", "reject_reason",
        "paid_by", "paid_at", "paid_reference", "submitted_at", "created_at", "updated_at")
SELECT = ("SELECT " + ", ".join(f"e.{c}" for c in COLS) +
          ", ps.display_name, pa.display_name, pp.display_name FROM fin.expenses e "
          "JOIN fin.people ps ON ps.oid = e.submitter "
          "LEFT JOIN fin.people pa ON pa.oid = e.approver "
          "LEFT JOIN fin.people pp ON pp.oid = e.paid_by ")


def _json(v):
    if isinstance(v, Decimal):
        return str(v.quantize(CENT))
    if isinstance(v, (dt.date, dt.datetime)):
        return v.isoformat()
    if isinstance(v, uuid.UUID):
        return str(v)
    return v


def _row(r, me: str) -> dict:
    e = dict(zip(COLS, r[:len(COLS)]))
    e["submitter_name"], e["approver_name"], e["paid_by_name"] = r[len(COLS):len(COLS) + 3]
    out = {k: _json(v) for k, v in e.items() if k not in ("receipt_blob", "receipt_sha256", "dup_key")}
    out["has_receipt"] = bool(e["receipt_blob"])
    out["status_label"], out["status_label_zh"] = STATUS_LABELS[e["status"]]
    cat = CATEGORY_LABELS.get(e["category"] or "")
    out["category_label"], out["category_label_zh"] = cat if cat else (None, None)
    mine = e["submitter"] == me
    out["mine"] = mine
    out["can"] = {a: _allowed(a, me, e["submitter"], e["status"]) for a in TRANSITIONS}
    out["can"]["edit"] = mine and e["status"] in EDITABLE
    out["can"]["attach"] = mine and e["status"] != "discarded"
    return out


def _allowed(action, me, submitter, status) -> bool:
    try:
        authorize(action, me, submitter, status)
        return True
    except RuleError:
        return False


def touch_person(conn, staff: Staff) -> None:
    conn.execute("INSERT INTO fin.people (oid, display_name, email) VALUES (%s, %s, %s) "
                 "ON CONFLICT (oid) DO UPDATE SET display_name = EXCLUDED.display_name, "
                 "email = coalesce(EXCLUDED.email, fin.people.email), last_seen = now()",
                 (staff.user_id, staff.display_name or staff.name or "", staff.email or None))


def _event(conn, expense_id, actor: str, action: str, from_status, to_status, note: str | None = None) -> None:
    conn.execute("INSERT INTO fin.expense_events (expense_id, actor, action, from_status, to_status, note) "
                 "VALUES (%s,%s,%s,%s,%s,%s)", (expense_id, actor, action, from_status, to_status, note))


def _load(conn, expense_id: str, me: str, lock: bool = False) -> dict:
    try:
        uuid.UUID(str(expense_id))
    except ValueError:
        raise RuleError(404, "claim not found")
    raw = conn.execute(f"SELECT {', '.join(COLS)} FROM fin.expenses WHERE id = %s" + (" FOR UPDATE" if lock else ""),
                       (expense_id,)).fetchone()
    if raw is None:
        raise RuleError(404, "claim not found")
    e = dict(zip(COLS, raw))
    if e["status"] in ("draft", "discarded") and e["submitter"] != me:
        raise RuleError(404, "claim not found")
    return e


def get_one(conn, expense_id: str, me: str) -> dict:
    _load(conn, expense_id, me)
    r = conn.execute(SELECT + "WHERE e.id = %s", (expense_id,)).fetchone()
    out = _row(r, me)
    full = dict(zip(COLS, r[:len(COLS)]))
    out["checks"] = record_checks(full)
    out["submit_blockers"] = submit_blockers(full)
    out["duplicates"] = duplicates(conn, full)
    out["attachments"] = expense_attachments(conn, expense_id)
    out["events"] = [{"action": a, "from_status": f, "to_status": t, "note": n, "at": _json(at),
                      "actor": actor, "actor_name": name}
                     for a, f, t, n, at, actor, name in conn.execute(
                         "SELECT ev.action, ev.from_status, ev.to_status, ev.note, ev.at, ev.actor, p.display_name "
                         "FROM fin.expense_events ev JOIN fin.people p ON p.oid = ev.actor "
                         "WHERE ev.expense_id = %s ORDER BY ev.at, ev.id", (expense_id,)).fetchall()]
    return out


def expense_attachments(conn, expense_id) -> list[dict]:
    rows = conn.execute(
        "SELECT a.id, a.file_name, a.mime, a.size_bytes, a.created_at, a.uploaded_by, p.display_name "
        "FROM fin.expense_attachments a JOIN fin.people p ON p.oid = a.uploaded_by "
        "WHERE a.expense_id = %s ORDER BY a.created_at, a.id", (expense_id,)).fetchall()
    return [{"id": str(i), "file_name": name, "mime": mime, "size_bytes": size,
             "created_at": _json(at), "uploaded_by": actor, "uploaded_by_name": actor_name}
            for i, name, mime, size, at, actor, actor_name in rows]


def add_attachment(conn, staff: Staff, expense_id: str, document: dict) -> dict:
    touch_person(conn, staff)
    with conn.transaction():
        e = _load(conn, expense_id, staff.user_id, lock=True)
        authorize_attachment(staff.user_id, e["submitter"], e["status"])
        attachment_id = document.get("id") or str(uuid.uuid4())
        conn.execute(
            "INSERT INTO fin.expense_attachments "
            "(id, expense_id, uploaded_by, file_name, mime, blob_name, sha256, size_bytes) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
            (attachment_id, expense_id, staff.user_id, document["name"], document["mime"],
             document["blob"], document["sha256"], document["size"]))
        _event(conn, expense_id, staff.user_id, "attachment_added", e["status"], e["status"],
               "supporting document: " + document["name"])
    return next(a for a in expense_attachments(conn, expense_id) if a["id"] == attachment_id)


def duplicates(conn, e: dict) -> list[dict]:
    rows = conn.execute(
        "SELECT x.id, x.ref, x.status, p.display_name, "
        "CASE WHEN x.receipt_sha256 = %s THEN 'same receipt file' ELSE 'same merchant, date and amount' END "
        "FROM fin.expenses x JOIN fin.people p ON p.oid = x.submitter "
        "WHERE x.id <> %s AND x.status <> 'discarded' AND ((%s::text IS NOT NULL AND x.receipt_sha256 = %s) "
        "OR (%s::text IS NOT NULL AND x.dup_key = %s)) ORDER BY x.created_at LIMIT 5",
        (e.get("receipt_sha256"), e["id"], e.get("receipt_sha256"), e.get("receipt_sha256"),
         e.get("dup_key"), e.get("dup_key"))).fetchall()
    return [{"id": str(i), "ref": ref, "status": st, "submitter_name": n, "reason": why} for i, ref, st, n, why in rows]


def create(conn, staff: Staff, fields: dict, receipt: dict | None = None, note: str | None = None) -> str:
    touch_person(conn, staff)
    f = clean_fields(fields)
    expense_id = (receipt or {}).get("id") or str(uuid.uuid4())
    with conn.transaction():
        conn.execute(
            "INSERT INTO fin.expenses (id, ref, submitter, merchant, description, expense_date, category, currency, "
            "amount, amount_nzd, gst_amount, payment_method, notes, receipt_blob, receipt_name, receipt_mime, "
            "receipt_sha256, dup_key, extraction) VALUES (%s, 'E-' || to_char(now(),'YYYY') || '-' || "
            "lpad(nextval('fin.expense_ref_seq')::text, 4, '0'), %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (expense_id, staff.user_id, f.get("merchant"), f.get("description"), f.get("expense_date"),
             f.get("category"), f.get("currency") or "NZD", f.get("amount"), f.get("amount_nzd"), f.get("gst_amount"),
             f.get("payment_method"), f.get("notes"), (receipt or {}).get("blob"), (receipt or {}).get("name"),
             (receipt or {}).get("mime"), (receipt or {}).get("sha256"),
             dup_key(f.get("merchant"), f.get("expense_date"), f.get("amount"), f.get("currency")),
             json.dumps((receipt or {}).get("extraction"), default=str) if receipt and receipt.get("extraction") else None))
        _event(conn, expense_id, staff.user_id, "created", None, "draft", note)
    return expense_id


def clean_fields(fields: dict) -> dict:
    f = {k: fields[k] for k in EDIT_FIELDS if k in fields}
    for k in ("merchant", "description", "payment_method", "notes"):
        if k in f:
            f[k] = (str(f[k]).strip()[:(1000 if k == "notes" else 200)] or None) if f[k] is not None else None
    for k in ("amount", "amount_nzd", "gst_amount"):
        if k in f:
            f[k] = money(f[k])
    if "expense_date" in f and f["expense_date"] not in (None, ""):
        try:
            f["expense_date"] = f["expense_date"] if isinstance(f["expense_date"], dt.date) else dt.date.fromisoformat(str(f["expense_date"]))
        except ValueError:
            raise RuleError(422, "expense_date must be YYYY-MM-DD")
    elif "expense_date" in f:
        f["expense_date"] = None
    if f.get("category") not in (None, "") and f["category"] not in CATEGORY_LABELS:
        raise RuleError(422, "unknown category")
    if "currency" in f:
        cur = str(f["currency"] or "NZD").upper()
        if not re.fullmatch(r"[A-Z]{3}", cur):
            raise RuleError(422, "currency must be a 3-letter code")
        f["currency"] = cur
    if (f.get("currency") or "NZD") == "NZD" and f.get("amount") is not None and "amount_nzd" not in fields:
        f["amount_nzd"] = f["amount"]
    return f


def update(conn, staff: Staff, expense_id: str, fields: dict) -> None:
    touch_person(conn, staff)
    with conn.transaction():
        e = _load(conn, expense_id, staff.user_id, lock=True)
        authorize_edit(staff.user_id, e["submitter"], e["status"])
        f = clean_fields(fields)
        merged = {**e, **f}
        if (merged.get("currency") or "NZD") == "NZD" and merged.get("amount") is not None:
            f["amount_nzd"] = merged["amount_nzd"] = merged["amount"]
        changed = [k for k in f if f[k] != e.get(k)]
        if not changed:
            return
        sets = ", ".join(f"{k} = %s" for k in changed)
        conn.execute(f"UPDATE fin.expenses SET {sets}, dup_key = %s, updated_at = now() WHERE id = %s",
                     [f[k] for k in changed] + [dup_key(merged.get("merchant"), merged.get("expense_date"),
                                                        merged.get("amount"), merged.get("currency")), expense_id])
        _event(conn, expense_id, staff.user_id, "edited", e["status"], e["status"], "changed: " + ", ".join(changed))


def transition(conn, staff: Staff, expense_id: str, action: str, reason: str | None = None,
               reference: str | None = None) -> str:
    touch_person(conn, staff)
    with conn.transaction():
        e = _load(conn, expense_id, staff.user_id, lock=True)
        new = authorize(action, staff.user_id, e["submitter"], e["status"])
        reason = (reason or "").strip()[:500] or None
        sets, args = ["status = %s", "updated_at = now()"], [new]
        if action == "submit":
            blockers = submit_blockers(e)
            if blockers:
                raise RuleError(422, "cannot submit yet: " + "; ".join(blockers))
            sets += ["submitted_at = now()", "approver = NULL", "decided_at = NULL", "reject_reason = NULL"]
        elif action in ("approve", "reject"):
            if action == "reject" and not reason:
                raise RuleError(422, "a reason is required to reject a claim")
            sets += ["approver = %s", "decided_at = now()", "reject_reason = %s"]
            args += [staff.user_id, reason if action == "reject" else None]
        elif action == "paid":
            sets += ["paid_by = %s", "paid_at = now()", "paid_reference = %s"]
            args += [staff.user_id, (reference or "").strip()[:120] or None]
        conn.execute(f"UPDATE fin.expenses SET {', '.join(sets)} WHERE id = %s", args + [expense_id])
        _event(conn, expense_id, staff.user_id, action, e["status"], new,
               reason if action != "paid" else ((reference or "").strip()[:120] or reason))
    return new


def list_claims(conn, staff: Staff, params: dict, page: int = 1, size: int = 25) -> dict:
    touch_person(conn, staff)
    where, args = build_filters(params, staff.user_id)
    total, sum_nzd = conn.execute(f"SELECT count(*), coalesce(sum(e.amount_nzd),0) FROM fin.expenses e WHERE {where}",
                                  args).fetchone()
    rows = conn.execute(SELECT + f"WHERE {where} ORDER BY e.expense_date DESC NULLS FIRST, e.created_at DESC "
                        "LIMIT %s OFFSET %s", args + [size, (page - 1) * size]).fetchall()
    items = [_row(r, staff.user_id) for r in rows]
    if items:
        ids = [item["id"] for item in items]
        marks = ",".join(["%s"] * len(ids))
        attached = conn.execute(
            "SELECT a.expense_id, a.id, a.file_name, a.mime, a.size_bytes, a.created_at, a.uploaded_by, p.display_name "
            "FROM fin.expense_attachments a JOIN fin.people p ON p.oid = a.uploaded_by "
            f"WHERE a.expense_id IN ({marks}) ORDER BY a.created_at, a.id", ids).fetchall()
        by_expense = {str(item["id"]): [] for item in items}
        for expense_id, attachment_id, file_name, mime, size_bytes, created_at, uploaded_by, display_name in attached:
            by_expense[str(expense_id)].append({"id": str(attachment_id), "file_name": file_name, "mime": mime,
                "size_bytes": size_bytes, "created_at": _json(created_at), "uploaded_by": uploaded_by,
                "uploaded_by_name": display_name})
        for item in items:
            item["attachments"] = by_expense[str(item["id"])]
    return {"items": items, "total": total, "sum_nzd": _json(Decimal(sum_nzd)),
            "page": page, "size": size}


def summary(conn, staff: Staff, params: dict) -> dict:
    touch_person(conn, staff)
    base = {k: params[k] for k in ("date_from", "date_to", "submitter", "category", "month") if params.get(k)}
    spend = {**base, "status": params.get("status") or ",".join(SPEND_STATUSES)}
    where, args = build_filters({**spend, "scope": "all"}, staff.user_id)

    def group(expr: str, key: str):
        return conn.execute(f"SELECT {expr} AS k, count(*), coalesce(sum(e.amount_nzd),0), coalesce(sum(e.gst_amount),0) "
                            f"FROM fin.expenses e WHERE {where} GROUP BY 1 ORDER BY 3 DESC", args).fetchall()

    def bucket(k, n, amt, gst, extra: dict):
        return {"key": k, "count": n, "amount_nzd": _json(Decimal(amt)), "gst": _json(Decimal(gst)),
                "filter": {**spend, **extra}}

    n, amt, gst = conn.execute(f"SELECT count(*), coalesce(sum(e.amount_nzd),0), coalesce(sum(e.gst_amount),0) "
                               f"FROM fin.expenses e WHERE {where}", args).fetchone()
    people = dict(conn.execute("SELECT oid, display_name FROM fin.people").fetchall())
    by_month = sorted((bucket(k, *rest, {"month": k}) for k, *rest in group("to_char(e.expense_date,'YYYY-MM')", "month")),
                      key=lambda b: b["key"] or "")
    by_category = [{**bucket(k, *rest, {"category": k}), "label": CATEGORY_LABELS.get(k, (k, k))[0],
                    "label_zh": CATEGORY_LABELS.get(k, (k, k))[1]} for k, *rest in group("e.category", "category")]
    by_person = [{**bucket(k, *rest, {"submitter": k}), "name": people.get(k, "")}
                 for k, *rest in group("e.submitter", "submitter")]
    s_where, s_args = build_filters({**base, "status": ",".join(REPORTED_STATUSES), "scope": "all"}, staff.user_id)
    by_status = [{"key": k, "count": c, "amount_nzd": _json(Decimal(a)), "label": STATUS_LABELS[k][0],
                  "label_zh": STATUS_LABELS[k][1], "filter": {**base, "status": k}}
                 for k, c, a in conn.execute(f"SELECT e.status, count(*), coalesce(sum(e.amount_nzd),0) FROM fin.expenses e "
                                             f"WHERE {s_where} GROUP BY 1", s_args).fetchall()]
    by_status.sort(key=lambda b: REPORTED_STATUSES.index(b["key"]))
    return {"filter": spend, "total": {"count": n, "amount_nzd": _json(Decimal(amt)), "gst": _json(Decimal(gst))},
            "by_month": by_month, "by_category": by_category, "by_person": by_person, "by_status": by_status,
            **version(conn)}


def version(conn) -> dict:
    """Cheap change marker for a live dashboard: every create/edit/transition appends one event."""
    last, n = conn.execute("SELECT max(at), count(*) FROM fin.expense_events").fetchone()
    return {"last_change": _json(last), "count": n, "as_of": _json(dt.datetime.now(dt.timezone.utc)),
            "version": f"{n}:{_json(last) or ''}"}


CSV_COLS = ("ref", "expense_date", "submitter_name", "merchant", "description", "category_label", "currency", "amount",
            "amount_nzd", "gst_amount", "status_label", "approver_name", "decided_at", "reject_reason", "paid_at",
            "paid_reference")


def export_csv(conn, staff: Staff, params: dict) -> str:
    where, args = build_filters(params, staff.user_id)
    rows = conn.execute(SELECT + f"WHERE {where} ORDER BY e.expense_date, e.ref", args).fetchall()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(CSV_COLS)
    for r in rows:
        d = _row(r, staff.user_id)
        w.writerow([csv_safe(d.get(c)) for c in CSV_COLS])
    return "﻿" + buf.getvalue()       # BOM so Excel opens UTF-8 (Chinese text) correctly


# ------------------------------------------------------------------------------------ HTTP
def _http(fn):
    try:
        return fn()
    except RuleError as err:
        raise HTTPException(err.status, err.message)


class Fields(BaseModel):
    merchant: str | None = Field(None, max_length=200)
    description: str | None = Field(None, max_length=200)
    expense_date: dt.date | None = None
    category: str | None = None
    currency: str | None = Field(None, min_length=3, max_length=3)
    amount: Decimal | None = None
    amount_nzd: Decimal | None = None
    gst_amount: Decimal | None = None
    payment_method: str | None = Field(None, max_length=200)
    notes: str | None = Field(None, max_length=1000)


class ActionBody(BaseModel):
    reason: str | None = Field(None, max_length=500)
    reference: str | None = Field(None, max_length=120)


def _params(scope, status, category, month, date_from, date_to, submitter, q) -> dict:
    return {k: v for k, v in dict(scope=scope, status=status, category=category, month=month, date_from=date_from,
                                  date_to=date_to, submitter=submitter, q=q).items() if v}


@router.get("/expenses/meta")
def meta(staff: Staff = Depends(require_staff)) -> dict:
    with clients.pg_connect() as conn:
        touch_person(conn, staff)
    return {"me": {"oid": staff.user_id, "name": staff.display_name or staff.name},
            "categories": [{"key": k, "label": en, "label_zh": zh} for k, (en, zh) in CATEGORY_LABELS.items()],
            "statuses": [{"key": k, "label": en, "label_zh": zh} for k, (en, zh) in STATUS_LABELS.items()],
            "receipt_types": sorted(RECEIPT_TYPES), "max_receipt_mb": MAX_RECEIPT_BYTES // (1024 * 1024)}


@router.get("/people")
def people(staff: Staff = Depends(require_staff)) -> list[dict]:
    with clients.pg_connect() as conn:
        touch_person(conn, staff)
        rows = conn.execute("SELECT oid, display_name, email FROM fin.people ORDER BY display_name").fetchall()
    return [{"oid": o, "name": n, "email": m, "me": o == staff.user_id} for o, n, m in rows]


@router.post("/expenses/receipts", status_code=201)
async def upload_receipt(file: UploadFile = File(...), staff: Staff = Depends(require_staff)) -> dict:
    name = Path(file.filename or "receipt").name[:120]
    ext = Path(name).suffix.lower()
    if ext not in RECEIPT_TYPES:
        raise HTTPException(415, "receipts can be JPG, PNG, WebP or PDF")
    data = await file.read(MAX_RECEIPT_BYTES + 1)
    if len(data) > MAX_RECEIPT_BYTES:
        raise HTTPException(413, f"receipt is larger than {MAX_RECEIPT_BYTES // (1024 * 1024)} MB")
    if not data:
        raise HTTPException(400, "empty file")
    mime = RECEIPT_TYPES[ext]
    expense_id = str(uuid.uuid4())
    blob = f"{dt.date.today():%Y/%m}/{expense_id}/{re.sub(r'[^A-Za-z0-9._-]', '_', name)}"
    extraction, problem = read_receipt(name, mime, data)
    x = extraction.model_dump(mode="json") if extraction else None
    fields = {}
    if extraction:
        fields = {"merchant": extraction.merchant_name, "description": extraction.description,
                  "expense_date": extraction.issue_date if extraction.issue_date and extraction.issue_date <= dt.date.today() else None,
                  "category": extraction.suggested_category, "currency": extraction.currency,
                  "amount": extraction.total_amount, "gst_amount": extraction.gst_amount,
                  "payment_method": extraction.payment_method}
        if extraction.currency != "NZD":
            fields["amount_nzd"] = None        # the submitter enters what it cost in NZD
    clients.blob_service_container(RECEIPTS_CONTAINER).upload_blob(blob, data, overwrite=False,
                                                                   content_settings=clients.content_settings(mime))
    receipt = {"id": expense_id, "blob": blob, "name": name, "mime": mime, "sha256": hashlib.sha256(data).hexdigest(),
               "extraction": x and {**x, "prompt_version": PROMPT_VERSION}}
    try:
        with clients.pg_connect() as conn:
            _http(lambda: create(conn, staff, fields, receipt, note="from receipt " + name))
            out = get_one(conn, expense_id, staff.user_id)
    except Exception:
        try:
            clients.blob_service_container(RECEIPTS_CONTAINER).delete_blob(blob)
        except Exception:
            pass
        raise
    out["reading"] = {"ok": extraction is not None, "problem": problem,
                      "low_confidence": em.low_confidence_fields(extraction) if extraction else []}
    return out


@router.post("/expenses/{expense_id}/attachments", status_code=201)
async def upload_supporting_document(expense_id: str, file: UploadFile = File(...),
                                     staff: Staff = Depends(require_staff)) -> dict:
    name = Path(file.filename or "supporting-document").name[:120]
    ext = Path(name).suffix.lower()
    if ext not in RECEIPT_TYPES:
        raise HTTPException(415, "supporting documents can be JPG, PNG, WebP or PDF")
    data = await file.read(MAX_RECEIPT_BYTES + 1)
    if len(data) > MAX_RECEIPT_BYTES:
        raise HTTPException(413, f"document is larger than {MAX_RECEIPT_BYTES // (1024 * 1024)} MB")
    if not data:
        raise HTTPException(400, "empty file")
    try:
        with clients.pg_connect() as conn:
            e = _http(lambda: _load(conn, expense_id, staff.user_id))
            _http(lambda: authorize_attachment(staff.user_id, e["submitter"], e["status"]))
    except RuleError as exc:
        raise HTTPException(exc.status, exc.message)
    attachment_id = str(uuid.uuid4())
    mime = RECEIPT_TYPES[ext]
    blob = f"{dt.date.today():%Y/%m}/{expense_id}/support/{attachment_id}/{re.sub(r'[^A-Za-z0-9._-]', '_', name)}"
    clients.blob_service_container(RECEIPTS_CONTAINER).upload_blob(blob, data, overwrite=False,
                                                                   content_settings=clients.content_settings(mime))
    try:
        with clients.pg_connect() as conn:
            result = add_attachment(conn, staff, expense_id, {"id": attachment_id, "name": name, "mime": mime,
                "blob": blob, "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)})
    except Exception:
        try:
            clients.blob_service_container(RECEIPTS_CONTAINER).delete_blob(blob)
        except Exception:
            pass
        raise
    return result


@router.post("/expenses", status_code=201)
def create_manual(body: Fields, staff: Staff = Depends(require_staff)) -> dict:
    with clients.pg_connect() as conn:
        expense_id = _http(lambda: create(conn, staff, body.model_dump(exclude_unset=True), note="entered by hand"))
        return get_one(conn, expense_id, staff.user_id)


@router.get("/expenses")
def list_route(scope: str = "all", status: str | None = None, category: str | None = None, month: str | None = None,
               date_from: str | None = None, date_to: str | None = None, submitter: str | None = None,
               q: str | None = Query(None, max_length=100), page: int = Query(1, ge=1),
               size: int = Query(25, ge=1, le=200), staff: Staff = Depends(require_staff)) -> dict:
    p = _params(scope, status, category, month, date_from, date_to, submitter, q)
    with clients.pg_connect() as conn:
        return _http(lambda: list_claims(conn, staff, p, page, size))


@router.get("/expenses/version")
def version_route(staff: Staff = Depends(require_staff)) -> dict:
    """Poll this every ~10 s; refetch /summary or the list only when `version` changes."""
    with clients.pg_connect() as conn:
        return version(conn)


@router.get("/expenses/summary")
def summary_route(status: str | None = None, category: str | None = None, month: str | None = None,
                  date_from: str | None = None, date_to: str | None = None, submitter: str | None = None,
                  staff: Staff = Depends(require_staff)) -> dict:
    p = _params(None, status, category, month, date_from, date_to, submitter, None)
    with clients.pg_connect() as conn:
        return _http(lambda: summary(conn, staff, p))


@router.get("/expenses/export.csv")
def export_route(scope: str = "all", status: str | None = None, category: str | None = None, month: str | None = None,
                 date_from: str | None = None, date_to: str | None = None, submitter: str | None = None,
                 q: str | None = Query(None, max_length=100), staff: Staff = Depends(require_staff)) -> Response:
    p = _params(scope, status, category, month, date_from, date_to, submitter, q)
    with clients.pg_connect() as conn:
        body = _http(lambda: export_csv(conn, staff, p))
    return Response(body, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="innopro-expenses-{dt.date.today()}.csv"'})


@router.get("/expenses/{expense_id}")
def get_route(expense_id: str, staff: Staff = Depends(require_staff)) -> dict:
    with clients.pg_connect() as conn:
        touch_person(conn, staff)
        return _http(lambda: get_one(conn, expense_id, staff.user_id))


@router.get("/expenses/{expense_id}/receipt")
def receipt_route(expense_id: str, staff: Staff = Depends(require_staff)) -> Response:
    with clients.pg_connect() as conn:
        e = _http(lambda: _load(conn, expense_id, staff.user_id))
    if not e["receipt_blob"]:
        raise HTTPException(404, "no receipt attached")
    data = clients.blob_service_container(RECEIPTS_CONTAINER).download_blob(e["receipt_blob"]).readall()
    safe = re.sub(r'[^A-Za-z0-9._-]', '_', e["receipt_name"] or "receipt")
    return Response(data, media_type=e["receipt_mime"] or "application/octet-stream",
                    headers={"Content-Disposition": f'inline; filename="{safe}"',
                             "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"})


@router.get("/expenses/{expense_id}/attachments/{attachment_id}")
def attachment_route(expense_id: str, attachment_id: str, staff: Staff = Depends(require_staff)) -> Response:
    try:
        uuid.UUID(str(attachment_id))
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(404, "supporting document not found")
    with clients.pg_connect() as conn:
        e = _http(lambda: _load(conn, expense_id, staff.user_id))
        row = conn.execute("SELECT blob_name, file_name, mime FROM fin.expense_attachments "
                           "WHERE id = %s AND expense_id = %s", (attachment_id, expense_id)).fetchone()
    if row is None:
        raise HTTPException(404, "supporting document not found")
    data = clients.blob_service_container(RECEIPTS_CONTAINER).download_blob(row[0]).readall()
    safe = re.sub(r'[^A-Za-z0-9._-]', '_', row[1] or "supporting-document")
    return Response(data, media_type=row[2] or "application/octet-stream",
                    headers={"Content-Disposition": f'inline; filename="{safe}"',
                             "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"})


@router.patch("/expenses/{expense_id}")
def patch_route(expense_id: str, body: Fields, staff: Staff = Depends(require_staff)) -> dict:
    with clients.pg_connect() as conn:
        _http(lambda: update(conn, staff, expense_id, body.model_dump(exclude_unset=True)))
        return get_one(conn, expense_id, staff.user_id)


@router.post("/expenses/{expense_id}/{action}")
def action_route(expense_id: str, action: str, body: ActionBody | None = None,
                 staff: Staff = Depends(require_staff)) -> dict:
    body = body or ActionBody()
    with clients.pg_connect() as conn:
        _http(lambda: transition(conn, staff, expense_id, action, body.reason, body.reference))
        return get_one(conn, expense_id, staff.user_id)
