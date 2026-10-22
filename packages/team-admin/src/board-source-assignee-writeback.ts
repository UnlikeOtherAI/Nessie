import type { PrismaClient } from '@prisma/client'
import type { BoardSourceWriteBackError } from './board-source-writeback.js'

const PROVIDER_NAMES: Record<string, string> = {
  jira: 'Jira',
  linear: 'Linear',
  trello: 'Trello',
  github: 'GitHub',
}

export const providerName = (provider: string): string => PROVIDER_NAMES[provider] ?? provider

/**
 * The external user id a Nessie assignee writes back as. `null` clears the
 * assignment upstream; a refusal names the remedy, because "it silently did not
 * assign anybody" is the worst of the three outcomes.
 */
export const resolveOutboundAssignee = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    provider: string
    externalTenantKey: string
    userId: string | null
    agentId: string | null
    displayName: string | null
  },
): Promise<string | null | BoardSourceWriteBackError> => {
  if (!input.userId && !input.agentId) return null
  const link = await prisma.boardSourceIdentityLink.findFirst({
    where: {
      organizationId: input.organizationId,
      provider: input.provider as 'jira' | 'linear' | 'trello' | 'github',
      externalTenantKey: input.externalTenantKey,
      ...(input.userId ? { userId: input.userId } : { agentId: input.agentId }),
    },
    select: { externalUserId: true },
  })
  if (link) return link.externalUserId
  return {
    error: 'ASSIGNEE_NOT_LINKED',
    detail: `${input.displayName ?? 'That assignee'} is not linked to a ${providerName(input.provider)} account. Link them in Settings → Sources → People.`,
  }
}
