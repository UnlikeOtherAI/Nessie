-- Read-only: every thread an owner table claims carries the work_kind that owner implies
-- (docs/plans/2026-12-17-agent-conversation-organisation.md → Data). Safe to run on any database.
-- Each row is one owner table; mismatched must be 0.
BEGIN READ ONLY;
SELECT 'agent_ticket_work' AS owner, 'ticket' AS expected,
       COUNT(*) FILTER (WHERE t.work_kind IS DISTINCT FROM 'ticket') AS mismatched,
       COUNT(*) AS owned
  FROM threads t
 WHERE EXISTS (SELECT 1 FROM agent_ticket_work w WHERE w.thread_id = t.id)
UNION ALL
SELECT 'agent_trigger_subject_threads', 'event',
       COUNT(*) FILTER (WHERE t.work_kind IS DISTINCT FROM 'event'),
       COUNT(*)
  FROM threads t
 WHERE EXISTS (SELECT 1 FROM agent_trigger_subject_threads s WHERE s.thread_id = t.id);
ROLLBACK;
