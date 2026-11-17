import { Prisma } from '@prisma/client'
import { agentReadSqlWhere } from '@nessie/db'
import { runDerivedSourceWhere } from '@nessie/runtime'
import type { DisclosureAgentVisibilityScope } from './agent-read-disclosure.js'

/** The same source predicate and selected fields as canUserReadRunDerivedRecord.
 * The correlated run id comes from the latest visible child task, never a whole task history.
 */
export const agentPageRunSourceSql = (visibility: DisclosureAgentVisibilityScope) => {
  const readable = agentReadSqlWhere('Run', 'source_run', runDerivedSourceWhere(visibility))
  return Prisma.sql`(SELECT jsonb_build_object('id', source_run.id, 'agentId', source_run.agent_id,
    'thread', jsonb_build_object('channelId', st.channel_id,
      'channel', jsonb_build_object('systemChannelType', sc.system_channel_type,
        'agentMailbox', (SELECT jsonb_build_object('id', mb.id, 'teamId', mb.team_id)
          FROM agent_mailboxes mb WHERE mb.channel_id = sc.id)),
      'emailConversation', (SELECT jsonb_build_object('id', ec.id) FROM email_conversations ec
        WHERE ec.thread_id = st.id)),
    'triggerMessage', (SELECT jsonb_build_object('id', tm.id,
      'basisScopes', COALESCE((SELECT jsonb_agg(jsonb_build_object('scopeType', b.scope_type, 'scopeId', b.scope_id))
        FROM message_basis_scopes b WHERE b.message_id = tm.id), '[]'::jsonb),
      'disclosureSources', COALESCE((SELECT jsonb_agg(jsonb_build_object('sourceAuthorUserId', l.source_author_user_id,
        'sourceChannelId', l.source_channel_id)) FROM message_disclosure_sources l WHERE l.message_id = tm.id), '[]'::jsonb))
      FROM messages tm WHERE tm.id = source_run.trigger_message_id))
    FROM runs source_run JOIN threads st ON st.id = source_run.thread_id JOIN channels sc ON sc.id = st.channel_id
    WHERE source_run.id = latest.run_id AND ${readable})`
}
