import {
  AgentMenuRecordSchema, AgentRecordSchema, ChannelRecordSchema, ExecutorRecordResponseSchema, UserRecordSchema,
  type ChannelRecord,
} from '@nessie/schemas'
import type { z } from 'zod'

/** Only enough to draw a computer doorway; credentials, access and readings stay live. */
export const ExecutorNavigationSchema = ExecutorRecordResponseSchema.pick({
  id: true, label: true, status: true, updatedAt: true,
})

/** Client-only display metadata. Permission and membership records remain live. */
export const ChannelNavigationSchema = ChannelRecordSchema.innerType().pick({
  id: true, label: true, type: true, visibility: true, organizationId: true,
  scope: true, projectId: true, projectName: true, teamId: true, teamName: true,
  defaultThreadId: true, systemChannelType: true, dmUserId: true, isGroupDm: true,
  unreadCount: true, lastMessageAt: true, archivedAt: true, createdAt: true, updatedAt: true,
})

export const AgentNavigationSchema = AgentMenuRecordSchema.extend({
  homeChannelId: AgentRecordSchema.shape.homeChannelId,
})
export type AgentNavigationRecord = z.infer<typeof AgentNavigationSchema>

/** UOA owns these profiles; a scoped local display hint is never a directory authority. */
export const UserNavigationSchema = UserRecordSchema.pick({
  id: true, displayName: true, avatarUrl: true, avatarAttachmentId: true,
})
export type UserNavigationRecord = z.infer<typeof UserNavigationSchema>

/**
 * Only the navigation view consumes this shape. Never put it under channels.all:
 * cached labels cannot enable posting or management before the canonical read.
 */
export const channelNavigationDisplay = (
  record: z.infer<typeof ChannelNavigationSchema>,
): ChannelRecord => ({
  ...record,
  viewerCanManage: false,
  viewerCanManageAgents: false,
  viewerIsMember: false,
  viewerCanPost: false,
  viewerCanConfigureAnnouncements: false,
})
