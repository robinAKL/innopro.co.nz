-- 008 · Mail (T-37): an append-only record of every message sent from the workspace.
-- Mail content itself is never stored here; it stays in Exchange Online and is read live through Graph.
CREATE SCHEMA IF NOT EXISTS mail;

CREATE TABLE IF NOT EXISTS mail.sent_log (
    id            bigserial PRIMARY KEY,
    actor         text        NOT NULL,                 -- Entra object id of the signed-in staff member
    mailbox       text        NOT NULL,                 -- address the message was sent from
    mode          text        NOT NULL CHECK (mode IN ('new','reply','replyAll','forward')),
    in_reply_to   text,                                 -- Graph id of the message replied to / forwarded
    to_addresses  text[]      NOT NULL DEFAULT '{}',
    cc_addresses  text[]      NOT NULL DEFAULT '{}',
    subject       text        NOT NULL DEFAULT '',
    attachments   jsonb       NOT NULL DEFAULT '[]',    -- [{name, size, content_type}]
    ai_drafted    boolean     NOT NULL DEFAULT false,
    sent_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sent_log_mailbox_idx ON mail.sent_log (mailbox, sent_at DESC);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'innopro-api') THEN
        GRANT USAGE ON SCHEMA mail TO "innopro-api";
        GRANT SELECT, INSERT ON mail.sent_log TO "innopro-api";                  -- append-only
        GRANT USAGE ON SEQUENCE mail.sent_log_id_seq TO "innopro-api";
    END IF;
END $$;
