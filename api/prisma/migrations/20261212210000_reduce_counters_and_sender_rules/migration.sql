BEGIN;

-- The deploy manifest drains old readers and writers before the cutover.
LOCK TABLE push_registration_generations, knowledge_change_journal_floor,
    email_trusted_senders, email_blocked_senders, budget_reservations,
    personal_agent_core_overlays, billing_attention_reconciliations
    IN ACCESS EXCLUSIVE MODE;

-- No current writer uses either table. Never discard historical data if an
-- older installation still has reservations or personal document mappings.
DO $$
BEGIN
    IF EXISTS (SELECT FROM budget_reservations) THEN
        RAISE EXCEPTION 'Historical budget_reservations require review before retirement';
    END IF;
    IF EXISTS (SELECT FROM personal_agent_core_overlays) THEN
        RAISE EXCEPTION 'Historical personal_agent_core_overlays require review before retirement';
    END IF;
    IF EXISTS (SELECT FROM push_registration_generations WHERE id <> 1) THEN
        RAISE EXCEPTION 'Unexpected push registration generation key';
    END IF;
END $$;

CREATE TABLE system_counters (
    name TEXT PRIMARY KEY CHECK (name IN ('push_registration', 'knowledge_floor')),
    value BIGINT NOT NULL CHECK (value >= 0),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
) WITH (fillfactor = 70);

INSERT INTO system_counters (name, value)
SELECT 'push_registration', value FROM push_registration_generations;
INSERT INTO system_counters (name, value, updated_at)
SELECT 'knowledge_floor', floor_seq, updated_at FROM knowledge_change_journal_floor;

CREATE TABLE email_sender_rules (
    mailbox_id UUID NOT NULL REFERENCES agent_mailboxes(id) ON DELETE CASCADE,
    address TEXT NOT NULL,
    blocked BOOLEAN NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (mailbox_id, address)
);

-- Concurrent writes to the old lists could put a rule on both. Keep the
-- explicit block and its timestamp, matching inbound screening precedence.
INSERT INTO email_sender_rules (mailbox_id, address, blocked, created_at)
SELECT mailbox_id, address, true, created_at FROM email_blocked_senders;
INSERT INTO email_sender_rules (mailbox_id, address, blocked, created_at)
SELECT mailbox_id, address, false, created_at FROM email_trusted_senders
ON CONFLICT (mailbox_id, address) DO NOTHING;

DROP TABLE push_registration_generations, knowledge_change_journal_floor,
    email_trusted_senders, email_blocked_senders, budget_reservations, personal_agent_core_overlays;

-- Only the obsolete per-team generation is retired. The active organisation
-- generation, alerts and credit records are independent of this fence.
DROP TABLE billing_attention_reconciliations;
DROP TYPE "InferenceStageRole";

-- Each key already has an identical unique btree, including column order.
DROP INDEX knowledge_pages_published_version_id_idx,
    plan_steps_plan_id_sequence_idx,
    voice_transcript_batches_voice_session_id_batch_number_idx;

COMMIT;
