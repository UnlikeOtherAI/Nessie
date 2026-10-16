import { z } from 'zod'
import { AgentRecordSchema, ChannelRecordSchema, ProjectDirectoryEntrySchema } from './team-records.js'

/** Navigation metadata only. Full records, profiles and permissions stay live. */
export const AgentMenuRecordSchema = AgentRecordSchema.pick({
  id: true, name: true, role: true, agentKind: true, systemManaged: true, systemSlug: true,
  avatarAttachmentId: true, avatarBackgroundColor: true, channelIds: true,
  provider: true, localInferenceBindingId: true,
})
export type AgentMenuRecord = z.infer<typeof AgentMenuRecordSchema>

/** A DM's product binding, never its human-readable (possibly human) label. */
export const AgentDmNavigationRecordSchema = ChannelRecordSchema.innerType().pick({
  id: true, type: true, systemChannelType: true, isGroupDm: true,
  lastMessageAt: true, unreadCount: true,
})
export type AgentDmNavigationRecord = z.infer<typeof AgentDmNavigationRecordSchema>

/** Product directory rows can paint before live access and people resolve. */
export const SavedProjectDirectoryEntrySchema = ProjectDirectoryEntrySchema.options[0].pick({
  id: true, name: true, description: true, visibility: true,
}).strip()
export type SavedProjectDirectoryEntry = z.infer<typeof SavedProjectDirectoryEntrySchema>
export type ProjectDirectoryDisplayEntry = z.infer<typeof ProjectDirectoryEntrySchema> | SavedProjectDirectoryEntry
