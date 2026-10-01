import type { Prisma } from '@prisma/client'
import { buildAccessibleThreadWhere, type AgentVisibilityScope } from '@nessie/team-admin'

/**
 * Agent projections carry data learned in a conversation. A private or
 * protected source channel therefore needs the reader's live ChannelMember
 * row, even when this person is an organization owner or owns the agent.
 *
 * This is deliberately narrower than ordinary channel administration: only
 * disclosure-bearing agent reads turn off the owner-wide channel shortcut.
 */
export const buildDisclosureReadableThreadWhere = async (
  visibility?: AgentVisibilityScope,
): Promise<Prisma.ThreadWhereInput> =>
  visibility
    ? { AND: [
        await buildAccessibleThreadWhere(visibility),
        { channel: { OR: [
          { type: 'standard', systemChannelType: null, visibility: 'public' },
          { members: { some: { userId: visibility.userId } } },
        ] } },
      ] }
    : {}

export const buildAccessibleRunWhere = async (
  visibility?: AgentVisibilityScope,
): Promise<Prisma.RunWhereInput> =>
  visibility ? { thread: await buildDisclosureReadableThreadWhere(visibility) } : {}

export const toTimestamp = (value: Date | null | undefined): string | undefined =>
  value ? value.toISOString() : undefined
