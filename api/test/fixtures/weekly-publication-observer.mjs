import { createPgPool } from '@nessie/runtime'

// Keep observations on their own read-only connection to the scenario database.
export function observeWeeklyPublication(t, databaseUrl) {
  const pool = createPgPool({ connectionString: databaseUrl, options: '-c default_transaction_read_only=on' }, { max: 1 })
  t.after(() => pool.end())
  const rows = async (query, id) => (await pool.query(query, [id])).rows
  const commitTime = `to_char(pg_xact_commit_timestamp(xmin) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
  return {
    runIds: threadId => rows(`SELECT id FROM runs WHERE thread_id = $1 ORDER BY id`, threadId),
    publicationCommits: threadId => rows(`SELECT id, ${commitTime} AS "committedAt"
      FROM messages WHERE thread_id = $1 ORDER BY id`, threadId),
    grantCommit: id => rows(`SELECT withdrawn_at AS "withdrawnAt", ${commitTime} AS "committedAt"
      FROM weekly_projection_grants WHERE id = $1`, id),
    blockers: pid => rows(`SELECT pid, query, wait_event AS "waitEvent", clock_timestamp()::text AS "observedAt"
      FROM pg_stat_activity WHERE datname = current_database()
        AND wait_event_type = 'Lock' AND $1 = ANY(pg_blocking_pids(pid))`, pid),
    messages: threadId => rows(`SELECT id, root_message_id AS "rootMessageId", user_id AS "userId",
      agent_id AS "agentId", content FROM messages WHERE thread_id = $1 ORDER BY id`, threadId),
    comments: taskId => rows(`SELECT id, author_user_id AS "userId", author_agent_id AS "agentId", body
      FROM task_comments WHERE task_id = $1 ORDER BY id`, taskId),
    fullComments: taskId => rows('SELECT * FROM task_comments WHERE task_id = $1 ORDER BY id', taskId),
    programCredential: async id => (await rows('SELECT id, user_id, scopes::text[] AS scopes, revoked_at FROM agent_access_credentials WHERE id = $1', id))[0],
    grants: triggerId => rows(`SELECT id, granted_at AT TIME ZONE 'UTC' AS "grantedAt", withdrawn_at AT TIME ZONE 'UTC' AS "withdrawnAt",
      pg_xact_commit_timestamp(xmin) AS "withdrawalCommittedAt" FROM weekly_projection_grants WHERE trigger_id = $1`, triggerId),
  }
}

// Six axes from docs/testing/agent-permissions/inventory.json. A paired program acts as its member.
export const weeklyReuseKeys = {
  cyRead: ['01.12', 'http', 'destination-member', 'read-released-copy-after-grant-withdrawal', 'retrieval', 'destination-channel'],
  pairedRead: ['01.12', 'mcp', 'destination-member', 'read-released-copy-after-grant-withdrawal', 'retrieval', 'destination-channel'],
  fernRead: ['01.13', 'agent-tool', 'destination-agent', 'read-released-copy-after-grant-withdrawal', 'retrieval', 'destination-channel'],
  cy: ['01.12', 'http', 'destination-member', 'reuse-released-integer', 'reuse', 'destination-channel'],
  paired: ['01.12', 'mcp', 'destination-member', 'reuse-released-integer', 'reuse', 'destination-channel'],
  fern: ['01.13', 'agent-tool', 'destination-agent', 'reuse-released-integer', 'reuse', 'destination-channel'],
  departedCy: ['01.12', 'http', 'destination-member', 'reuse-released-copy-after-membership-change', 'reuse', 'destination-channel'],
  departedPairedCy: ['01.12', 'mcp', 'destination-member', 'reuse-released-copy-after-membership-change', 'reuse', 'destination-channel'],
  retainedFern: ['01.13', 'agent-tool', 'destination-agent', 'read-copy-after-membership-change', 'retrieval', 'destination-channel'],
}
