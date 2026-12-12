import type { PrismaClient } from '@prisma/client'
import { CLIENTS_TEXT_TOOL_ID } from '@nessie/runtime'
import { listAgentClientChannels } from '@nessie/team-admin'

import { clientsReplyApprover } from './clients-send-gate.js'
import type { RunContext } from './types.js'

export const CLIENTS_TEXT_GATE_REASON = 'An agent is texting a customer who has not written to the channel, so a '
  + 'person approves the first text.'

/**
 * The `structuralGate` hook for `clients_text`: a first text to a customer always waits for a person, whatever
 * the agent's role on the channel, since no customer's message asked for it. Asked of the run's requester when
 * they look after the channel, else its monitor, else a manager. Every other tool returns null.
 */
export const buildClientsTextApprovalHook = (
  prisma: PrismaClient,
  context: RunContext,
  run: { requesterUserId: string | null; teamId: string },
) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== CLIENTS_TEXT_TOOL_ID) return null
    const channels = (await listAgentClientChannels(prisma, {
      organizationId: context.channel.organizationId, agentId: context.agent.id, teamId: run.teamId,
    })).filter((channel) => channel.provider === 'sms' && channel.mode !== 'read')
    const named = typeof input.args.endpointId === 'string' ? input.args.endpointId : null
    const channel = named ? channels.find((row) => row.endpointId === named)
      : channels.length === 1 ? channels[0] : null
    // No channel to send from: the tool refuses it, so there is nothing to approve.
    if (!channel) return { escalate: false }
    return {
      escalate: true,
      reason: CLIENTS_TEXT_GATE_REASON,
      // The channel only: the number and the words are read from the frozen invocation, not copied here.
      contextExtra: { commsEndpointId: channel.endpointId, clientsChannel: `${channel.label} on SMS` },
      requiredApproverUserId: await clientsReplyApprover(prisma, { requesterUserId: run.requesterUserId, target: {
        assignedUserId: null,
        endpoint: { id: channel.endpointId, organizationId: channel.organizationId, teamId: channel.teamId,
          label: channel.label, provider: channel.provider, monitorUserId: channel.monitorUserId,
          roomChannelId: channel.roomChannelId },
      } }),
    }
  }
