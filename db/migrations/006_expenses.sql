-- 006 · Expenses (T-25): receipts → AI-prefilled claim → cross-approval → optional "paid" record.
-- Identity is the Entra object id (oid). No names or emails are seeded here: fin.people fills itself
-- the first time each staff member calls the API.
-- Rules enforced in the API and, where it matters, here: an approver/rejecter/payer is never the submitter;
-- the event log is append-only for the API role (no UPDATE/DELETE grant).
CREATE SCHEMA IF NOT EXISTS fin;

CREATE TABLE IF NOT EXISTS fin.people (
    oid          text PRIMARY KEY,
    display_name text NOT NULL DEFAULT '',
    email        text,
    first_seen   timestamptz NOT NULL DEFAULT now(),
    last_seen    timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS fin.expense_ref_seq;

CREATE TABLE IF NOT EXISTS fin.expenses (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ref            text NOT NULL UNIQUE,                 -- E-2026-0007, for humans and bank references
    submitter      text NOT NULL REFERENCES fin.people(oid),
    status         text NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft','submitted','approved','rejected','paid','discarded')),
    merchant       text,
    description    text,
    expense_date   date,
    category       text,
    currency       char(3) NOT NULL DEFAULT 'NZD',
    amount         numeric(12,2),                        -- as printed, in `currency` (GST-inclusive in NZ)
    amount_nzd     numeric(12,2),                        -- what it cost in NZD; = amount when currency is NZD
    gst_amount     numeric(12,2),
    payment_method text,
    notes          text,
    receipt_blob   text,
    receipt_name   text,
    receipt_mime   text,
    receipt_sha256 char(64),
    dup_key        text,                                 -- merchant|date|total|currency (second-level dedupe)
    extraction     jsonb,                                -- what the model read off the receipt
    approver       text REFERENCES fin.people(oid),      -- who approved or rejected
    decided_at     timestamptz,
    reject_reason  text,
    paid_by        text REFERENCES fin.people(oid),
    paid_at        timestamptz,
    paid_reference text,
    submitted_at   timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT expenses_amounts_positive CHECK (coalesce(amount, 1) > 0 AND coalesce(amount_nzd, 1) > 0),
    CONSTRAINT expenses_no_self_approval CHECK (approver IS NULL OR approver <> submitter),
    CONSTRAINT expenses_no_self_payment  CHECK (paid_by  IS NULL OR paid_by  <> submitter),
    CONSTRAINT expenses_reject_has_reason CHECK (status <> 'rejected' OR length(btrim(coalesce(reject_reason,''))) > 0)
);
CREATE INDEX IF NOT EXISTS expenses_submitter_idx ON fin.expenses (submitter, created_at DESC);
CREATE INDEX IF NOT EXISTS expenses_status_idx    ON fin.expenses (status, expense_date);
CREATE INDEX IF NOT EXISTS expenses_sha_idx       ON fin.expenses (receipt_sha256);
CREATE INDEX IF NOT EXISTS expenses_dup_idx       ON fin.expenses (dup_key);

CREATE TABLE IF NOT EXISTS fin.expense_events (
    id          bigserial PRIMARY KEY,
    expense_id  uuid NOT NULL REFERENCES fin.expenses(id),
    actor       text NOT NULL REFERENCES fin.people(oid),
    action      text NOT NULL,                           -- created, edited, submitted, withdrawn, approved, ...
    from_status text,
    to_status   text,
    note        text,
    at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS expense_events_expense_idx ON fin.expense_events (expense_id, at);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'innopro-api') THEN
        GRANT USAGE ON SCHEMA fin TO "innopro-api";
        GRANT SELECT, INSERT, UPDATE ON fin.people, fin.expenses TO "innopro-api";
        GRANT SELECT, INSERT ON fin.expense_events TO "innopro-api";           -- append-only
        GRANT USAGE ON SEQUENCE fin.expense_ref_seq, fin.expense_events_id_seq TO "innopro-api";
    END IF;
END $$;
