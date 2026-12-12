BEGIN;

-- A device handoff needs a unique increasing value, even across accounts.
-- A journal prune needs a transactional maximum tied to its DELETE.
LOCK TABLE system_counters IN ACCESS EXCLUSIVE MODE;
CREATE SEQUENCE push_registration_generation AS BIGINT MINVALUE 0 START 1 CACHE 1;
SELECT setval('push_registration_generation',
    COALESCE((SELECT value FROM system_counters WHERE name = 'push_registration'), 0), true);

CREATE TABLE knowledge_change_journal_floor (
    id INTEGER PRIMARY KEY DEFAULT 1,
    floor_seq BIGINT NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL,
    CONSTRAINT knowledge_change_journal_floor_seq_check CHECK (floor_seq >= 0),
    CONSTRAINT knowledge_change_journal_floor_single_row_check CHECK (id = 1)
);
INSERT INTO knowledge_change_journal_floor (floor_seq, updated_at)
SELECT value, updated_at FROM system_counters WHERE name = 'knowledge_floor';
DROP TABLE system_counters;

COMMIT;
