import { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, type RunMemoryConsolidateJobPayload } from '@nessie/schemas'
import { lockPracticeMemory, recallLedgerDbOf, rememberRequestHash, type ConsolidationThreadMessage } from '@nessie/memory'
import { assertHumanRunScope, consumePreparedWorkerAuthority, type WorkerHumanAuthorityDeps } from './human-authority.js'
import { createNestedRunAuthority } from './execute/nested-manual-authority.js'
import { isClientsReplyRun } from './execute/clients-reply-setup.js'
import { confinedInternalEventRun } from './execute/internal-event-run-setup.js'

const denied = () => new Error('Practice source unavailable.')

type SnapshotMessage = Pick<ConsolidationThreadMessage, 'id' | 'content' | 'edited_at'>
export const practiceSourceDigest = (messages: SnapshotMessage[]) => rememberRequestHash(
  messages.map(m => [m.id, m.content, m.edited_at ? new Date(m.edited_at).toISOString() : null])
    .sort(([a], [b]) => String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0),
)

/** Prepare the original principal outside the transaction. Never substitute a later login. */
export const withPracticeSource = async <T>(deps: WorkerHumanAuthorityDeps, payload: RunMemoryConsolidateJobPayload,
  messages: ConsolidationThreadMessage[], write: (tx: Prisma.TransactionClient) => Promise<T>,
  publishing = false): Promise<T> => {
  const { prisma } = deps
  const { runId, source: s } = payload
  const run = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: {
    authorizationOrigin: true, triggerMessageId: true, authorityCapturePending: true,
  } })
  const original = run.authorizationOrigin ? JSON.stringify(run.authorizationOrigin) : null
  const actor = run.authorizationOrigin === null ? null : AuthorizedActionContextSchema.parse(run.authorizationOrigin)
  if (!messages.length || !messages.some(message => message.id === run.triggerMessageId)
    || messages.some(message =>
      message.privateConversationSources?.some(source => source.sourceChannelId !== s.channelId))) {
    throw denied()
  }
  if (actor) {
    if (run.authorityCapturePending || actor.tenant.teamId !== s.teamId
      || actor.tenant.organizationId !== s.organizationId
      || (actor.actionContext.effectiveUserId ?? actor.actor.actorId) !== s.userId
      || isClientsReplyRun(actor) || confinedInternalEventRun(actor)
      || actor.actionContext.uoaIdentity?.subject !== payload.uoaIdentity?.subject) throw denied()
    await assertHumanRunScope(prisma, runId, actor)
  } else if (payload.uoaIdentity || !messages.some(message => message.id === run.triggerMessageId
    && message.role === 'user' && message.user_id === s.userId && !message.agent_id)) throw denied()

  const prepared = actor ? await createNestedRunAuthority(deps, actor, runId)() : null
  const entitlements = prepared?.status === 'allowed' ? prepared.entitlements : null
  const hosted = entitlements?.kind === 'uoa'
  if (hosted && !entitlements.teamIds.includes(s.teamId)) throw denied()
  return prisma.$transaction(async tx => {
    if (publishing) await lockPracticeMemory(recallLedgerDbOf(tx), s.teamId)
    // Lock positive grants and every message read by the model until the write commits.
    const grant = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM runs r JOIN threads th ON th.id = r.thread_id
      JOIN channels c ON c.id = th.channel_id
      JOIN projects p ON p.id = c.project_id
      JOIN teams t ON t.id = ${s.teamId}::uuid AND (p.team_id = t.id OR (p.team_id IS NULL AND t.project_id = p.id))
      JOIN organizations o ON o.id = c.organization_id AND o.id = p.organization_id
      JOIN agents a ON a.id = r.agent_id AND a.organization_id = o.id AND (a.team_id IS NULL OR a.team_id = t.id)
      JOIN agent_bindings b ON b.agent_id = a.id AND b.channel_id = c.id
      JOIN tasks task ON task.run_id = r.id AND task.id = ${s.taskId}::uuid AND task.organization_id = o.id
      WHERE r.id = ${runId}::uuid AND r.status = 'completed' AND r.trigger_message_id = ${run.triggerMessageId}::uuid
        AND r.authorization_origin IS NOT DISTINCT FROM ${original}::jsonb
        AND r.thread_id = ${s.threadId}::uuid AND a.id = ${s.agentId}::uuid
        AND c.id = ${s.channelId}::uuid AND o.id = ${s.organizationId}::uuid
        AND c.deleted_at IS NULL AND c.archived_at IS NULL AND p.deleted_at IS NULL AND p.archived_at IS NULL
        AND a.deleted_at IS NULL AND a.memory_enabled AND a.visibility = 'team' AND a.agent_kind = 'shared'
        AND (c.visibility = 'public' OR EXISTS (SELECT 1 FROM channel_members cm
          WHERE cm.channel_id = c.id AND cm.user_id = ${s.userId}::uuid FOR SHARE))
        AND ${hosted ? Prisma.sql`o.external_org_id = ${payload.uoaIdentity?.organizationId ?? null}
          AND t.external_team_id = ${payload.uoaIdentity?.teamId ?? null} AND t.external_org_id = o.external_org_id`
        : Prisma.sql`o.external_org_id IS NULL AND t.external_team_id IS NULL AND EXISTS (
          SELECT 1 FROM team_members tm JOIN organization_members om ON om.user_id = tm.user_id
          WHERE tm.team_id = t.id AND tm.user_id = ${s.userId}::uuid
            AND om.organization_id = o.id AND om.deactivated_at IS NULL FOR SHARE)`}
        AND NOT EXISTS (SELECT 1 FROM runs x WHERE x.thread_id = th.id AND x.personal_inference_snapshot IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM safeguarding_cases sc WHERE sc.thread_id = th.id AND sc.withheld)
        AND NOT EXISTS (SELECT 1 FROM thoughts f WHERE f.organization_id = o.id
          AND (f.metadata->>'memory_source_forgotten' = 'true' OR f.metadata->>'remember_admission' = 'forgotten')
          AND (f.metadata->>'source_run_id' = r.id::text OR f.metadata->'memory_forgotten_run_ids' ? r.id::text
            OR f.metadata->'source_message_ids' ?| ARRAY[${Prisma.join(messages.map(m => m.id))}]::text[]
            OR f.metadata->>'source_message_id' IN (${Prisma.join(messages.map(m => m.id))})))
        FOR SHARE`
    if (!grant.length) throw denied()
    const rows = await tx.$queryRaw<SnapshotMessage[]>`
      SELECT m.id, m.content, m.edited_at FROM messages m WHERE m.thread_id = ${s.threadId}::uuid
        AND m.id IN (${Prisma.join(messages.map(m => Prisma.sql`${m.id}::uuid`))})
        AND m.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM message_basis_scopes x WHERE x.message_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM message_disclosure_sources x WHERE x.message_id = m.id
          AND x.source_channel_id <> ${s.channelId}::uuid)
        FOR SHARE`
    if (practiceSourceDigest(rows) !== practiceSourceDigest(messages)) {
      throw denied()
    }
    if (actor && prepared) await consumePreparedWorkerAuthority(tx, actor, prepared)
    return write(tx)
  }, { isolationLevel: 'ReadCommitted' })
}
