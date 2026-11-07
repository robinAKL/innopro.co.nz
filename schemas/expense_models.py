"""Expense document extraction (receipts, tax invoices, screenshots) — Pydantic v2.

Flow: upload -> Blob (private) -> extractor (Document Intelligence prebuilt receipt/invoice, or a
multimodal model with this JSON schema for screenshots) -> ReceiptExtraction -> deterministic checks
below -> form pre-filled -> submitter confirms -> approval workflow.
The model only reads values off the document. All arithmetic (GST, FX, totals) is done here in code.
"""
from __future__ import annotations

import hashlib
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

NZ_GST_RATE = Decimal("0.15")
GST_FRACTION = Decimal(3) / Decimal(23)      # GST portion of a GST-inclusive NZ price
CENT = Decimal("0.01")


class DocumentKind(str, Enum):
    tax_invoice = "tax_invoice"
    receipt = "receipt"
    screenshot = "screenshot"          # app order / online checkout / transfer screenshot
    bank_line = "bank_line"            # statement or card line, no itemised detail
    other = "other"


CATEGORIES = [
    "travel", "accommodation", "meals_entertainment", "software_subscription", "hardware",
    "office_supplies", "telecom", "professional_services", "training", "marketing", "vehicle_fuel",
    "parking", "other",
]


class LineItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str
    quantity: Optional[Decimal] = None
    amount: Optional[Decimal] = None


class ReceiptExtraction(BaseModel):
    """Exactly what the extractor returns. Every field is optional except kind; confidence per field."""
    model_config = ConfigDict(extra="forbid")
    kind: DocumentKind
    merchant_name: Optional[str] = None
    merchant_gst_number: Optional[str] = None
    invoice_number: Optional[str] = None
    issue_date: Optional[date] = None
    currency: str = Field("NZD", min_length=3, max_length=3)
    total_amount: Optional[Decimal] = Field(None, description="Amount paid, as printed (GST-inclusive in NZ).")
    gst_amount: Optional[Decimal] = Field(None, description="GST as printed; null if not shown.")
    amount_excl_gst: Optional[Decimal] = Field(None, description="GST-exclusive amount, only if printed.")
    gst_inclusive_statement: Optional[bool] = Field(
        None, description="True if the document says prices include GST (e.g. 'incl. GST'). Informational only.")
    gst_standard_rate_all_items_statement: Optional[bool] = Field(
        None, description="True only if the document states GST is included AND charged at the standard rate "
                          "on all listed goods/services (the full IR320 payment-information option 1 statement).")
    recipient_name: Optional[str] = None
    recipient_identifier: Optional[str] = Field(
        None, description="Buyer identifier as printed: address, phone, email, NZBN, trading name or website.")
    payment_method: Optional[str] = None
    line_items: list[LineItem] = []
    suggested_category: Optional[Literal[tuple(CATEGORIES)]] = None  # type: ignore[valid-type]
    description: Optional[str] = Field(None, max_length=200)
    field_confidence: dict[str, float] = Field(default_factory=dict)


class CheckResult(BaseModel):
    code: str
    level: Literal["ok", "info", "warn", "block"]
    message: str


def expected_gst(total_incl: Decimal) -> Decimal:
    return (total_incl * GST_FRACTION).quantize(CENT, rounding=ROUND_HALF_UP)


def check_gst(x: ReceiptExtraction, tolerance: Decimal = Decimal("0.02")) -> CheckResult:
    if x.currency != "NZD":
        return CheckResult(code="gst", level="info", message="Foreign currency: NZ GST not applicable.")
    if x.total_amount is None:
        return CheckResult(code="gst", level="warn", message="Total missing: enter it before submitting.")
    if x.gst_amount is None:
        return CheckResult(code="gst", level="info",
                           message=f"No GST shown. If GST-inclusive, GST would be {expected_gst(x.total_amount)}.")
    exp = expected_gst(x.total_amount)
    if abs(exp - x.gst_amount) <= tolerance:
        return CheckResult(code="gst", level="ok", message=f"GST {x.gst_amount} matches 3/23 of total.")
    return CheckResult(code="gst", level="warn",
                       message=f"GST {x.gst_amount} differs from 3/23 of total ({exp}); check zero-rated or mixed items.")


TSI_DISCLAIMER = ("Record-keeping prompt based on Inland Revenue IR320 taxable-supply-information tiers; "
                  "not tax advice — the accountant confirms GST claims.")


def _has_description(x: ReceiptExtraction) -> bool:
    return bool(x.description) or any(li.description for li in x.line_items)


def check_taxable_supply_info(x: ReceiptExtraction) -> CheckResult:
    """Completeness prompts for NZ taxable supply information (TSI), by GST-inclusive value:

    * <= $200:        seller name, date, description of goods/services, consideration (total).
    * > $200–$1,000:  seller name + seller GST number, date, description, and payment information as
                      EITHER total incl. GST + a statement that GST is included and charged at the standard
                      rate on all listed items (a bare 'incl. GST' label is NOT enough),
                      OR amount excl. GST + GST amount + total incl. GST.
    * > $1,000:       all of the above plus recipient name and a recipient identifier
                      (address, phone, email, NZBN, trading name or website).

    Non-authoritative: complete tier -> 'ok', incomplete -> 'warn', never 'block'; see TSI_DISCLAIMER.
    Source: IRD IR320 TSI table.
    """
    if x.currency != "NZD":
        return CheckResult(code="tsi", level="info", message="Foreign-currency purchase: NZ TSI tiers not applied.")
    if x.total_amount is None:
        return CheckResult(code="tsi", level="warn", message="Total missing; cannot assess record completeness. " + TSI_DISCLAIMER)

    missing: list[str] = []
    if not x.merchant_name:
        missing.append("seller name")
    if not x.issue_date:
        missing.append("date")
    if not _has_description(x):
        missing.append("description of goods/services")

    if x.total_amount > 200:
        if not x.merchant_gst_number:
            missing.append("seller GST number")
        set_a = bool(x.gst_standard_rate_all_items_statement)
        set_b = x.amount_excl_gst is not None and x.gst_amount is not None
        if not (set_a or set_b):
            missing.append("payment info (total incl. GST + statement that GST is included at the standard rate "
                           "on all items, or excl. amount + GST + total)")
    if x.total_amount > 1000:
        if not x.recipient_name:
            missing.append("recipient name")
        if not x.recipient_identifier:
            missing.append("recipient identifier (address/phone/email/NZBN/trading name/website)")

    tier = "<=200" if x.total_amount <= 200 else ("200-1000" if x.total_amount <= 1000 else ">1000")
    if missing:
        return CheckResult(code="tsi", level="warn",
                           message=f"[{tier}] Document may be missing: " + "; ".join(missing) + ". " + TSI_DISCLAIMER)
    return CheckResult(code="tsi", level="ok", message=f"[{tier}] Expected record details present. " + TSI_DISCLAIMER)


def low_confidence_fields(x: ReceiptExtraction, threshold: float = 0.8) -> list[str]:
    return sorted(k for k, v in x.field_confidence.items() if v < threshold)


def file_hash(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def duplicate_key(x: ReceiptExtraction) -> Optional[str]:
    """Second-level dedupe when the same purchase arrives as a different file (photo vs PDF)."""
    if not (x.merchant_name and x.issue_date and x.total_amount is not None):
        return None
    norm = " ".join(x.merchant_name.casefold().split())
    return f"{norm}|{x.issue_date.isoformat()}|{x.total_amount.quantize(CENT)}|{x.currency}"


def run_checks(x: ReceiptExtraction) -> list[CheckResult]:
    out = [check_gst(x), check_taxable_supply_info(x)]
    low = low_confidence_fields(x)
    if low:
        out.append(CheckResult(code="confidence", level="warn", message="Please confirm: " + ", ".join(low)))
    if x.issue_date and x.issue_date > date.today():
        out.append(CheckResult(code="date", level="block", message="Date is in the future."))
    if x.total_amount is not None and x.total_amount <= 0:
        out.append(CheckResult(code="amount", level="block", message="Amount must be greater than zero."))
    return out
