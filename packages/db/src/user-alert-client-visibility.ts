import type { Prisma } from '@prisma/client'

/** Pauses that represent an unattended client conversation. */
export const CLIENTS_ATTENTION_PAUSE_REASONS = {
  agent_needs_help: ['agent'],
  auto_replies_paused: ['limit', 'authority'],
} as const satisfies Record<'agent_needs_help' | 'auto_replies_paused', readonly string[]>

/** A durable alert is visible only while its matching pause has no assignee. */
export const clientsConversationStillPaused = (
  reason: keyof typeof CLIENTS_ATTENTION_PAUSE_REASONS,
): Prisma.UserAlertWhereInput => ({
  metadata: { path: ['reason'], equals: reason },
  commsConversation: {
    is: {
      assignedUserId: null,
      automationPausedAt: { not: null },
      automationPausedReason: { in: [...CLIENTS_ATTENTION_PAUSE_REASONS[reason]] },
    },
  },
})
