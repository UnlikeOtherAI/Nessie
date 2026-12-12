import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { matchesActorAuthorityReference,
  type RunAutoContinuationJobPayload } from '@nessie/schemas'
import { HumanAuthorityDeferredError } from '../human-authority.js'

type Database = PrismaClient | Prisma.TransactionClient
type StoredSource = { agentId: string; threadId: string; channelId: string; organizationId: string;
  authorizationOrigin: Prisma.JsonValue | null; authorityCapturePending: boolean;
  principalUserId: string | null; replyPlacement: string | null }

/** Validate only immutable source/routing metadata, before any checkpoint or run publication. */
export const assertContinuationSource = async (
  prisma: Database, continuation: RunAutoContinuationJobPayload, lock = false,
): Promise<void> => {
  const { source, stoppedRun } = continuation
  const actor = source.actorContext
  if (source.runId !== stoppedRun.id || source.agentId !== stoppedRun.agentId
    || source.threadId !== stoppedRun.threadId || actor.tenant.organizationId !== stoppedRun.organizationId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  const rows = await prisma.$queryRaw<StoredSource[]>(Prisma.sql`
    SELECT r.agent_id AS "agentId", r.thread_id AS "threadId", t.channel_id AS "channelId",
      c.organization_id AS "organizationId", r.authorization_origin AS "authorizationOrigin",
      r.authority_capture_pending AS "authorityCapturePending",
      r.principal_user_id AS "principalUserId", r.reply_placement AS "replyPlacement"
    FROM runs r JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
    JOIN run_checkpoints cp ON cp.run_id = r.id AND cp.agent_id = r.agent_id
      AND cp.thread_id = r.thread_id AND cp.organization_id = c.organization_id
    WHERE r.id = ${stoppedRun.id}::uuid AND cp.id = ${continuation.checkpointId}::uuid
    ${lock ? Prisma.sql`FOR SHARE OF r, t, c FOR UPDATE OF cp` : Prisma.empty}
  `)
  const row = rows[0]
  if (rows.length !== 1 || !row || row.agentId !== stoppedRun.agentId || row.threadId !== stoppedRun.threadId
    || row.channelId !== stoppedRun.channelId || row.organizationId !== stoppedRun.organizationId
    || row.principalUserId !== stoppedRun.principalUserId || row.replyPlacement !== stoppedRun.replyPlacement
    || row.authorityCapturePending || row.authorizationOrigin === null
    || !matchesActorAuthorityReference(row.authorizationOrigin, actor)) throw new HumanAuthorityDeferredError('denied')
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!teamId || await resolveChannelOwningTeamId(prisma, {
    channelId: row.channelId, organizationId: row.organizationId,
  }) !== teamId) throw new HumanAuthorityDeferredError('denied')
}
