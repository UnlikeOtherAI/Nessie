import type { PrismaClient } from '@prisma/client'

const ACTIVE_SURFACE_WINDOW_MS = 70_000

type PushSurfacePresencePrisma = Pick<PrismaClient, 'userPushSurfacePresence'>

// Queue payloads are already structural server data. Keep this internal shape
// unbranded so unit fakes can use their existing concise identifiers; the HTTP
// heartbeat boundary remains UUID-validated by @nessie/schemas.
export type PushSurfaceTarget =
  | {
    kind: 'channel'
    channelId: string
    rootMessageId: string | null
    threadId: string
    /**
     * The notification answers the recipient's own live turn, which the agent
     * put in a reply thread. The conversation's main feed shows that reply
     * arriving (the summary bar under the recipient's message), so a client on
     * the feed is watching it as much as one with the thread open.
     */
    watchedFromFeed?: boolean
  }
  | { kind: 'ops_usage' }
  | { kind: 'project_board'; projectId: string }
  | { kind: 'knowledge_space'; spaceId: string }
  | { kind: 'triggers' }

type FindViewersInput = {
  now: Date
  organizationId: string
  recipientIds: string[]
  surface: PushSurfaceTarget
}

const findViewersOfExactSurface = async (
  prisma: PushSurfacePresencePrisma,
  input: FindViewersInput,
): Promise<Set<string>> => {
  if (input.recipientIds.length === 0) {
    return new Set()
  }

  const rows = await prisma.userPushSurfacePresence.findMany({
    where: {
      organizationId: input.organizationId,
      userId: { in: input.recipientIds },
      surfaceKind: input.surface.kind,
      ...(input.surface.kind === 'channel'
        ? {
          channelId: input.surface.channelId,
          knowledgeSpaceId: null,
          projectId: null,
          rootMessageId: input.surface.rootMessageId,
          threadId: input.surface.threadId,
        }
        : input.surface.kind === 'project_board'
          ? {
            channelId: null,
            projectId: input.surface.projectId,
            knowledgeSpaceId: null,
            rootMessageId: null,
            threadId: null,
          }
          : input.surface.kind === 'knowledge_space'
            ? {
              channelId: null,
              projectId: null,
              knowledgeSpaceId: input.surface.spaceId,
              rootMessageId: null,
              threadId: null,
            }
            : { channelId: null, projectId: null, knowledgeSpaceId: null, rootMessageId: null, threadId: null }),
      lastSeenAt: { gte: new Date(input.now.getTime() - ACTIVE_SURFACE_WINDOW_MS) },
    },
    select: { userId: true },
  })

  return new Set(rows.map((row) => row.userId))
}

/**
 * Returns the recipient ids that are already viewing the exact destination of
 * a notification in a visible app/browser session. A stale page heartbeat is
 * deliberately ignored so a backgrounded or closed device still receives the
 * notification.
 *
 * The one widening is `watchedFromFeed`: a reply to the recipient's own turn
 * that landed in a reply thread is also being watched by a client on that
 * conversation's main feed. A different reply thread never counts.
 */
export const findRecipientsViewingPushSurface = async (
  prisma: PushSurfacePresencePrisma,
  input: FindViewersInput,
): Promise<Set<string>> => {
  const { surface } = input
  const viewers = await findViewersOfExactSurface(prisma, input)
  if (surface.kind !== 'channel' || !surface.watchedFromFeed || surface.rootMessageId === null) {
    return viewers
  }
  const onFeed = await findViewersOfExactSurface(prisma, {
    ...input,
    recipientIds: input.recipientIds.filter((id) => !viewers.has(id)),
    surface: { ...surface, rootMessageId: null },
  })
  return new Set([...viewers, ...onFeed])
}
