import { Prisma, type PrismaClient, type Agent, type Run, type ToolCall } from '@prisma/client'
import { agentReadSqlWhere, channelOwningTeamIdSql } from '@nessie/db'
import { decodePrismaJsonRow, type RunDerivedReadSource } from '@nessie/runtime'
import { agentActivityChannelWhere, type AgentEntitlementScope, buildDisclosureReadableThreadWhere } from '@nessie/team-admin'
import type { AgentMessageDisclosureCandidate, DisclosureAgentVisibilityScope } from './agent-read-disclosure.js'
import { buildAccessibleRunWhere } from './agent-read-primitives.js'
import { ACTIVE_RUN_STATUSES } from './run-access.js'
import { agentPageRunSourceSql, type AgentPageSourceMailbox } from './agent-page-run-source-sql.js'

type ActivityRun = Pick<Run, 'id' | 'createdAt' | 'status'> & {
  agentId: string | null; thread: { channelId: string }
  toolCalls: Array<Pick<ToolCall, 'endedAt' | 'startedAt' | 'toolName'>>
  owningTeamId: string | null; basisScopes: Array<{ scopeType: string; scopeId: string }> }
type StatusMessage = AgentMessageDisclosureCandidate & { createdAt: Date }
type Child = Pick<Agent, 'id' | 'status'> & { task: { id: string; runId: string | null };
  source: (RunDerivedReadSource & { mailboxFacts: AgentPageSourceMailbox | null }) | null;
  basisScopes: Array<{ scopeType: string; scopeId: string }> }
export type AgentPageActivityFacts = {
  recordMessage: { createdAt: Date } | null; recordRun: ActivityRun | null
  message: StatusMessage | null; run: ActivityRun | null; children: Child[]
}

/** Each newest-one is its own indexed LIMIT 1 probe, in one statement.
 * Record activity and status intentionally retain their different audiences.
 */
export const readAgentPageActivityFacts = async (prisma: PrismaClient, agentId: string,
  scope: AgentEntitlementScope, visibility: DisclosureAgentVisibilityScope): Promise<AgentPageActivityFacts> => {
  const channel = agentActivityChannelWhere(scope)
  const recordMessage = agentReadSqlWhere('Message', 'm', { agentId, thread: { channel } })
  const recordRun = agentReadSqlWhere('Run', 'r', { agentId, thread: { channel } })
  const statusMessage = agentReadSqlWhere('Message', 'm', { agentId,
    thread: buildDisclosureReadableThreadWhere(visibility) })
  const statusRun = agentReadSqlWhere('Run', 'r', { agentId, ...buildAccessibleRunWhere(visibility),
    status: { in: ACTIVE_RUN_STATUSES } })
  const task = agentReadSqlWhere('Task', 't', { run: buildAccessibleRunWhere(visibility) })
  const owningTeam = (threadId: Prisma.Sql) => Prisma.sql`(SELECT ${channelOwningTeamIdSql(Prisma.raw('c'))}
    FROM threads source_thread JOIN channels c ON c.id = source_thread.channel_id WHERE source_thread.id = ${threadId})`
  const runJson = (rootOnly: boolean) => Prisma.sql`jsonb_build_object('id', r.id, 'createdAt', r.created_at,
    'agentId', r.agent_id, 'thread', jsonb_build_object('channelId',
      (SELECT rt.channel_id FROM threads rt WHERE rt.id = r.thread_id)),
    'owningTeamId', ${owningTeam(Prisma.raw('r.thread_id'))},
    'basisScopes', COALESCE((SELECT jsonb_agg(jsonb_build_object('scopeType', b.scope_type, 'scopeId', b.scope_id))
      FROM run_basis_scopes b WHERE b.run_id = r.id), '[]'::jsonb),
    'status', r.status, 'toolCalls', COALESCE((SELECT jsonb_agg(jsonb_build_object('endedAt', c.ended_at,
      'startedAt', c.started_at, 'toolName', c.tool_name)) FROM (
      SELECT tc.ended_at, tc.started_at, tc.tool_name FROM tool_calls tc
      WHERE tc.run_id = r.id ${rootOnly ? Prisma.sql`AND tc.parent_tool_call_id IS NULL` : Prisma.empty}
      ORDER BY tc.started_at DESC LIMIT 1) c), '[]'::jsonb))`
  const rows = await prisma.$queryRaw<AgentPageActivityFacts[]>(Prisma.sql`
    SELECT (SELECT jsonb_build_object('createdAt', m.created_at) FROM messages m WHERE ${recordMessage}
      ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS "recordMessage",
      (SELECT ${runJson(false)} FROM runs r WHERE ${recordRun} ORDER BY r.created_at DESC LIMIT 1) AS "recordRun",
      (SELECT jsonb_build_object('id', m.id, 'agentId', m.agent_id, 'createdAt', m.created_at,
        'owningTeamId', ${owningTeam(Prisma.raw('m.thread_id'))},
        'basisScopes', COALESCE((SELECT jsonb_agg(jsonb_build_object('scopeType', b.scope_type, 'scopeId', b.scope_id))
          FROM message_basis_scopes b WHERE b.message_id = m.id), '[]'::jsonb),
        'disclosureSources', COALESCE((SELECT jsonb_agg(jsonb_build_object('sourceAuthorUserId', l.source_author_user_id,
          'sourceChannelId', l.source_channel_id)) FROM message_disclosure_sources l WHERE l.message_id = m.id), '[]'::jsonb),
        'thread', jsonb_build_object('channelId', (SELECT t.channel_id FROM threads t WHERE t.id = m.thread_id)))
        FROM messages m WHERE ${statusMessage} ORDER BY m.created_at DESC LIMIT 1) AS message,
      (SELECT ${runJson(true)} FROM runs r WHERE ${statusRun} ORDER BY r.created_at DESC LIMIT 1) AS run,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'status', a.status,
        'task', jsonb_build_object('id', latest.id, 'runId', latest.run_id),
        'source', ${agentPageRunSourceSql(visibility)},
        'basisScopes', COALESCE((SELECT jsonb_agg(jsonb_build_object('scopeType', b.scope_type, 'scopeId', b.scope_id))
          FROM run_basis_scopes b WHERE b.run_id = latest.run_id), '[]'::jsonb)) ORDER BY a.id) FROM agents a
        CROSS JOIN LATERAL (SELECT t.id, t.run_id FROM tasks t WHERE t.agent_id = a.id AND ${task}
          ORDER BY t.created_at DESC LIMIT 1) latest
        WHERE a.parent_agent_id = ${agentId}::uuid AND a.organization_id = ${scope.organizationId}::uuid),
        '[]'::jsonb) AS children
  `)
  const row = rows[0]!
  const date = (value: Date) => new Date(value instanceof Date ? value.getTime() : String(value))
  const run = (value: ActivityRun | null): ActivityRun | null => value ? { ...value,
    createdAt: date(value.createdAt), toolCalls: value.toolCalls.map(tool => ({ ...tool,
      startedAt: date(tool.startedAt), endedAt: tool.endedAt ? date(tool.endedAt) : null })) } : null
  return { ...row, recordRun: run(row.recordRun), run: run(row.run),
    children: row.children.map(child => {
      const facts = child.source?.mailboxFacts
      return { ...child, source: child.source ? { ...child.source, mailboxFacts: facts ? { ...facts,
        agent: decodePrismaJsonRow<Agent>('Agent', facts.agent)!,
        mailbox: decodePrismaJsonRow<AgentPageSourceMailbox['mailbox']>('AgentMailbox', facts.mailbox)!,
      } : null } : null }
    }),
    recordMessage: row.recordMessage ? { createdAt: date(row.recordMessage.createdAt) } : null,
    message: row.message ? { ...row.message, createdAt: date(row.message.createdAt) } : null }
}
