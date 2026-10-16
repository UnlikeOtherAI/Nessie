import { z } from 'zod'
import { AgentRecordSchema } from './team-records.js'

/** Entitled identity, placement and live status; configuration has a separate owning read. */
export const AgentDirectoryRecordSchema = AgentRecordSchema.pick({
  teamId: true, id: true, name: true, role: true, status: true,
  ownerUserId: true, owner: true, agentKind: true, systemManaged: true, systemSlug: true,
  dmAddressable: true, visibility: true, homeChannelId: true, surfacePolicy: true, delegationMode: true,
  currentRunId: true, currentToolName: true, currentToolStartedAt: true, lastActivityAt: true,
  parentAgentId: true, provider: true, model: true, modelSubscriptionId: true, localInferenceBindingId: true,
  todosEnabled: true, browserEnabled: true, avatarAttachmentId: true, avatarBackgroundColor: true,
  createdAt: true, updatedAt: true, channelIds: true,
})
export type AgentDirectoryRecord = z.infer<typeof AgentDirectoryRecordSchema>
