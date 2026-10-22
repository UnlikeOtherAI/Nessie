import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { matchesActorAuthorityReference, type RunExecuteJobPayload } from '@nessie/schemas'
import { consumePreparedWorkerAuthority, createWorkerHumanAuthority,
  HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps } from '../human-authority.js'

type Database = PrismaClient | Prisma.TransactionClient

/** Queue JSON carries references only. Each replay prepares the completed run's exact original anew. */
export const prepareCompletionFollowupAuthority = async (
  deps: WorkerHumanAuthorityDeps, source: RunExecuteJobPayload,
) => {
  const original = structuredClone(source)
  const assertSource = async (db: Database) => {
    const rows = await db.$queryRaw<Array<{ agentId: string; threadId: string; channelId: string;
      organizationId: string; authorizationOrigin: Prisma.JsonValue | null; authorityCapturePending: boolean;
      status: string; externalOrgId: string | null }>>(Prisma.sql`
      SELECT r.agent_id AS "agentId", r.thread_id AS "threadId", t.channel_id AS "channelId",
        c.organization_id AS "organizationId", r.authorization_origin AS "authorizationOrigin",
        r.authority_capture_pending AS "authorityCapturePending", r.status::text AS status,
        o.external_org_id AS "externalOrgId"
      FROM runs r JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
      JOIN organizations o ON o.id = c.organization_id
      JOIN tasks task ON task.run_id = r.id AND task.organization_id = c.organization_id
        AND task.agent_id = r.agent_id
      WHERE r.id = ${original.runId}::uuid AND task.id = ${original.taskId}::uuid
      FOR SHARE OF r, t, c, task
    `)
    const row = rows[0]
    const actor = original.actorContext
    if (rows.length !== 1 || !row || row.status !== 'completed' || row.authorityCapturePending
      || row.authorizationOrigin === null || !matchesActorAuthorityReference(row.authorizationOrigin, actor)
      || row.agentId !== original.agentId || row.threadId !== original.threadId
      || row.organizationId !== actor.tenant.organizationId
      || actor.tenant.channelId && actor.tenant.channelId !== row.channelId
      || actor.actionContext.channelId && actor.actionContext.channelId !== row.channelId
      || actor.actionContext.threadId && actor.actionContext.threadId !== row.threadId
      || actor.actionContext.agentId && actor.actionContext.agentId !== row.agentId) {
      throw new HumanAuthorityDeferredError('denied')
    }
    const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
    if (!teamId || await resolveChannelOwningTeamId(db, {
      organizationId: row.organizationId, channelId: row.channelId,
    }) !== teamId) throw new HumanAuthorityDeferredError('denied')
    return Boolean(row.externalOrgId)
  }
  const boundOrganization = await assertSource(deps.prisma)
  if (!deps.humanAuthorityAdmission && (boundOrganization || original.actorContext.actionContext.uoaIdentity
    || original.actorContext.actionContext.authorizerOrigin?.uoaIdentity)) {
    throw new HumanAuthorityDeferredError('unavailable')
  }
  // This is the sole HTTP-capable preparation, always outside effect transactions.
  const prepared = await createWorkerHumanAuthority(deps, original.actorContext)()
  const assertCurrent = async (db: Database = deps.prisma) => {
    await assertSource(db)
    await consumePreparedWorkerAuthority(db, original.actorContext, prepared)
  }
  await assertCurrent()
  return { source: original, assertCurrent }
}
