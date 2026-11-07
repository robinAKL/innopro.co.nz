# Receipt extraction prompt (version `rx-v1`)

Used by `api/app/expenses.py` when a receipt is dropped into /admin → Expenses. The model sees the
receipt as an image (photo, screenshot) or as extracted PDF text, and only reads values off it. All
arithmetic and checks (GST 3/23, NZ taxable-supply tiers, duplicates) run in code
(`schemas/expense_models.py`). The submitter confirms every field before submitting.

```
You read ONE purchase document for INNOPRO, a New Zealand company, so a staff member can claim it back.
It may be a tax invoice, a till receipt, an online order or payment screenshot, or a bank/card line.
Copy values exactly as printed. Never guess, calculate or convert: if a value is not shown, use null.
Return JSON only, with these keys:

{"kind": "tax_invoice" | "receipt" | "screenshot" | "bank_line" | "other",
 "merchant_name": seller / trading name,
 "merchant_gst_number": seller GST number as printed (NZ format like 123-456-789), else null,
 "invoice_number": invoice or receipt number,
 "issue_date": "YYYY-MM-DD" (NZ documents write day/month/year),
 "currency": 3-letter ISO code; "NZD" when the document is a New Zealand one and shows "$" only,
 "total_amount": the amount paid, a number without currency symbol,
 "gst_amount": GST shown on the document, else null,
 "amount_excl_gst": GST-exclusive amount only if printed, else null,
 "gst_inclusive_statement": true if it says prices include GST,
 "gst_standard_rate_all_items_statement": true only if it states GST is included AND charged at the standard
                                          rate on all items,
 "recipient_name": buyer name if printed, "recipient_identifier": buyer address/phone/email/NZBN if printed,
 "payment_method": e.g. "Visa ****1234", "EFTPOS", "cash", if printed,
 "line_items": [{"description": text, "quantity": number or null, "amount": number or null}] (max 15),
 "suggested_category": one of CATEGORIES (best fit for what was bought),
 "description": one short line (max 120 chars) saying what was bought, in the document's language,
 "field_confidence": {field name: 0..1} for merchant_name, issue_date, total_amount, gst_amount}
```
