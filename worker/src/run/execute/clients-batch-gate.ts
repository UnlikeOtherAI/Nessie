import type { PrismaClient } from '@prisma/client'
import { CLIENTS_BATCH_PROPOSE_TOOL_ID } from '@nessie/schemas'
import type { AgentClientChannel } from '@nessie/team-admin'

import { clientsReplyApprover } from './clients-send-gate.js'

/**
 * The gate for an agent's outreach batch (docs/standards/outreach.md → "Agent
 * tools"). A batch is approved once, on the one `clients.batch.send` card the
 * tool itself opens, by somebody who manages the channel: the live requester
 * when they manage it, else the channel's first live manager. Nothing else
 * ever asks about the call, so the hook owns the tool and never escalates it
 * into a second, generic approval; standing send-as-you consent never applies
 * either, because nobody's own account is used.
 */
export const buildClientsBatchApprovalHook = () =>
  async (input: { toolName: string; args: Record<string, unknown> }) =>
    input.toolName === CLIENTS_BATCH_PROPOSE_TOOL_ID ? { escalate: false } : null

/** Who approves a batch on this channel; null when nobody who manages it is live. */
export const clientsBatchApprover = (
  prisma: PrismaClient,
  input: { channel: AgentClientChannel; requesterUserId: string | null },
): Promise<string | null> => clientsReplyApprover(prisma, {
  managersOnly: true,
  requesterUserId: input.requesterUserId,
  target: {
    assignedUserId: null,
    endpoint: { id: input.channel.endpointId, label: input.channel.label, monitorUserId: input.channel.monitorUserId,
      organizationId: input.channel.organizationId, provider: input.channel.provider,
      roomChannelId: input.channel.roomChannelId, teamId: input.channel.teamId },
  },
})
