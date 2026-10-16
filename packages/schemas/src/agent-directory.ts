import { z } from 'zod'
import { AgentRecordSchema } from './agent-record.js'

/** Ordinary live status and system configuration identity share the same wire distinction. */
const directoryFields = {
  teamId: true, id: true, name: true, role: true, status: true,
  ownerUserId: true, owner: true, agentKind: true, systemManaged: true, systemSlug: true,
  dmAddressable: true, visibility: true, homeChannelId: true, surfacePolicy: true, delegationMode: true,
  currentRunId: true, currentToolName: true, currentToolStartedAt: true, lastActivityAt: true,
  parentAgentId: true, provider: true, model: true, modelSubscriptionId: true, localInferenceBindingId: true,
  todosEnabled: true, browserEnabled: true, avatarAttachmentId: true, avatarBackgroundColor: true,
  createdAt: true, updatedAt: true, channelIds: true,
} as const
export const AgentDirectoryRecordSchema = z.discriminatedUnion('systemManaged', [
  AgentRecordSchema.options[0].pick(directoryFields),
  AgentRecordSchema.options[1].pick(directoryFields),
])
export type AgentDirectoryRecord = z.infer<typeof AgentDirectoryRecordSchema>
