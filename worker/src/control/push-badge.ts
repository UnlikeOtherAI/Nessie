import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { requireAdmittedTeamScope, TeamScopeError, visibleUserAlertWhere, type AdmittedAuthControl } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { messageReadStateJoins, unreadMessagePredicate } from '@nessie/team-admin'

type UnreadMessageRow = { unread_count: bigint | number }

// The native badge is one total across Channels, Projects, and Knowledge. It
// deliberately reuses the same message-read and alert-visibility predicates
// as the app surfaces, so a lock-screen delivery never overwrites the icon
// with a partial subtotal.
export type PushBadgePrisma = Pick<PrismaClient, '$queryRaw' | 'userAlert'>

const unreadMessageCount = async (
  prisma: PushBadgePrisma,
  input: { organizationId: string; userId: string },
): Promise<number> => {
  const rows = await prisma.$queryRaw<UnreadMessageRow[]>(Prisma.sql`
    SELECT COUNT(m.id) AS unread_count
    FROM "messages" m
    JOIN "threads" t ON t.id = m.thread_id
    JOIN "channels" c ON c.id = t.channel_id
    LEFT JOIN "channel_members" cm
      ON cm.channel_id = c.id
      AND cm.user_id = ${input.userId}::uuid
    ${messageReadStateJoins(input.userId)}
    WHERE c.organization_id = ${input.organizationId}::uuid
      AND c.archived_at IS NULL
      AND (c.visibility = 'public' OR cm.id IS NOT NULL)
      AND ${unreadMessagePredicate(input.userId)}
  `)
  const count = rows[0]?.unread_count ?? 0
  return typeof count === 'bigint' ? Number(count) : count
}

export const loadPushBadgeCount = async (
  prisma: PushBadgePrisma,
  input: { organizationId: string; userId: string; authority?: AdmittedAuthControl },
): Promise<number> => {
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== input.organizationId || scope.principalKind !== 'user'
    || scope.principalId !== input.userId) throw new TeamScopeError('A badge requires its original recipient.')
  const original = await freshTeamAuthority()
  const [messages, attention] = await Promise.all([
    unreadMessageCount(prisma, input),
    prisma.userAlert.count({
      where: {
        ...visibleUserAlertWhere({ organizationId: scope.organizationId,
          userId: scope.principalId, authority: original.control }),
        kind: { in: ['task_assigned', 'knowledge_published'] },
        readAt: null,
      },
    }),
  ])
  const after = await freshTeamAuthority()
  if (after.organizationRole !== original.organizationRole || after.teamRole !== original.teamRole) {
    throw new TeamScopeError('The original badge reader role changed.')
  }
  return Math.max(0, Math.floor(messages + attention))
}
