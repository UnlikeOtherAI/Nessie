import { z } from 'zod'
import { ProjectDirectoryEntrySchema, ProjectRecordSchema } from './project-records.js'
import { AgentRecordSchema, ChannelRecordSchema } from './team-records.js'
import { BoardRecordSchema } from './boards.js'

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

/** A project is product data; optional future profile/authority fields are not automatically eligible. */
export const SavedProjectRecordSchema = ProjectRecordSchema.pick({
  archivedAt: true, id: true, name: true, avatarEmoji: true, avatarAttachmentId: true,
  abbreviation: true, description: true, organizationId: true, visibility: true,
  memberCount: true, teamCount: true, channelCount: true, createdAt: true,
})
const SavedBoardColumnSchema = BoardRecordSchema.shape.columns.element.pick({
  id: true, boardId: true, name: true, iconEmoji: true, systemNameKey: true,
  category: true, position: true, sourceStateRetired: true,
}).extend({ stateBindings: BoardRecordSchema.shape.columns.element.shape.stateBindings.element.pick({
  sourceId: true, externalStateId: true,
}).strip().array() })
export const SavedBoardDefinitionSchema = BoardRecordSchema.pick({
  managedSourceId: true, id: true, projectId: true, name: true, systemNameKey: true,
  iconEmoji: true, isDefault: true, archivedAt: true, position: true,
}).extend({ filter: BoardRecordSchema.shape.filter.pick({ sources: true, field: true }),
  columns: SavedBoardColumnSchema.array() })
