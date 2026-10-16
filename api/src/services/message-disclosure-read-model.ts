import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveDisclosureViewer, resolveLiveEntitlements, viewerSatisfiesBasisSql,
  type DisclosureViewer, type ResolveLiveEntitlementsDeps, type UoaOrgMeRequestScope } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { evaluateMessagesReadAccess } from './message-read-access.js'

const GRANT_CANDIDATE_BATCH_SIZE = 200

/** Request-only proof and provider transport; neither replaces canonical authority. */
export type MessageDisclosureReadAuthority = {
  uoaIdentity?: UoaSessionIdentity
  uoaReadScope?: UoaOrgMeRequestScope
  uoaEntitlementsDeps?: ResolveLiveEntitlementsDeps
}

/**
 * Request-local disclosure for aggregate readers. Ordinary and directly held
 * histories stay in PostgreSQL. Only otherwise-withheld rows with a possibly
 * active grant enter the existing runtime grant resolver, in bounded batches.
 * No body, profile, permission cache or second grant policy is materialised.
 * Exact totals still require aggregate work over the matching history, and
 * live grants require work proportional to the grant-bearing exceptions.
 *
 * `scope` is built from already entitled root/thread ids; its message alias is m.
 */
export const resolveMessageDisclosureReadModel = async (
  prisma: PrismaClient,
  input: MessageDisclosureReadAuthority & {
    organizationId: string
    teamId: string
    userId: string
    scope: Prisma.Sql
  },
): Promise<{ readable: Prisma.Sql; viewer: DisclosureViewer }> => {
  const requiredScopes = await prisma.$queryRaw<Array<{ scopeType: string; scopeId: string }>>(Prisma.sql`
    SELECT DISTINCT b.scope_type AS "scopeType", b.scope_id AS "scopeId"
    FROM message_basis_scopes b JOIN messages m ON m.id = b.message_id
    WHERE ${input.scope}
  `)
  const liveEntitlements = await resolveLiveEntitlements(prisma, {
    organizationId: input.organizationId, userId: input.userId,
    uoaIdentity: input.uoaIdentity, uoaReadScope: input.uoaReadScope,
  }, input.uoaEntitlementsDeps)
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    requiredScopes, teamId: input.teamId, liveEntitlements,
  })
  const direct = viewerSatisfiesBasisSql(viewer, Prisma.sql`m.id`)
  if (viewer.kind !== 'user') return { readable: Prisma.sql`FALSE`, viewer }

  const viewerChannelIds = viewer.scopes.filter((scope) => scope.scopeType === 'channel')
    .map((scope) => scope.scopeId)
  const audience = viewerChannelIds.length > 0
    ? Prisma.sql`g.audience_id IN (${Prisma.join(viewerChannelIds.map((id) => Prisma.sql`${id}::uuid`))}) OR`
    : Prisma.empty
  const grantedIds: string[] = []
  let after: string | undefined
  for (;;) {
    const candidates = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT m.id FROM messages m JOIN threads t ON t.id = m.thread_id
      JOIN channels c ON c.id = t.channel_id
      WHERE ${input.scope} AND NOT (${direct})
        ${after ? Prisma.sql`AND m.id > ${after}::uuid` : Prisma.empty}
        AND (
          EXISTS (SELECT 1 FROM disclosure_grants g
            WHERE g.message_id = m.id AND g.organization_id = ${input.organizationId}::uuid
              AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > NOW())
              AND ((g.audience_kind = 'user' AND g.audience_id = ${input.userId}::uuid)
                OR (g.audience_kind = 'channel' AND (${audience}
                  (g.audience_id = c.id AND c.visibility = 'public')))))
          OR EXISTS (SELECT 1 FROM scope_disclosure_grants g
            WHERE g.agent_id = m.agent_id AND g.destination_channel_id = t.channel_id
              AND g.organization_id = ${input.organizationId}::uuid AND g.revoked_at IS NULL
              AND (g.expires_at IS NULL OR g.expires_at > NOW()))
        )
      ORDER BY m.id LIMIT ${GRANT_CANDIDATE_BATCH_SIZE}
    `)
    if (candidates.length === 0) break
    const messages = await prisma.message.findMany({
      where: { id: { in: candidates.map((candidate) => candidate.id) } },
      select: {
        id: true, agentId: true,
        basisScopes: { select: { scopeType: true, scopeId: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
        thread: { select: { channelId: true } },
      },
    })
    const access = await evaluateMessagesReadAccess(prisma, {
      messages: messages.map((message) => ({ channelId: message.thread.channelId, message })),
      organizationId: input.organizationId, viewer,
    })
    for (const message of messages) {
      if (access.get(message.id)?.readable) grantedIds.push(message.id)
    }
    if (candidates.length < GRANT_CANDIDATE_BATCH_SIZE) break
    after = candidates.at(-1)!.id
  }
  return {
    readable: grantedIds.length > 0
      ? Prisma.sql`(${direct} OR m.id = ANY(${grantedIds}::uuid[]))`
      : direct,
    viewer,
  }
}
