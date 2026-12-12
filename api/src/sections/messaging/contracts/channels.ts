import {
  AgentIdSchema,
  ChannelDecisionPolicySchema,
  ChannelIdSchema,
  ChannelRecordSchema,
  TeamIdSchema,
  UserIdSchema,
  type ChannelRecord,
  type PersonalAssistantPresenceParticipant,
} from '@nessie/schemas'
import { z } from 'zod'

import { NonEmptyStringSchema, TimestampSchema } from '../../../platform/contracts.js'

export {
  ChannelRecordSchema,
  type ChannelRecord,
  type PersonalAssistantPresenceParticipant,
}

export const SelectableVisibilitySchema = z.enum(['public', 'protected'])
export type SelectableVisibility = z.infer<typeof SelectableVisibilitySchema>

export const UpdateChannelBodySchema = z
  .object({
    label: NonEmptyStringSchema.optional(),
    topic: z.string().max(500).nullable().optional(),
    description: z.string().max(2000).nullable().optional(),
    visibility: SelectableVisibilitySchema.optional(),
    adminOnlyPosting: z.boolean().optional(),
    mandatoryAnnouncements: z.boolean().optional(),
    decisionPolicy: ChannelDecisionPolicySchema.nullable().optional(),
  })
  .refine(
    (body) =>
      body.label !== undefined
      || body.topic !== undefined
      || body.description !== undefined
      || body.visibility !== undefined
      || body.adminOnlyPosting !== undefined
      || body.mandatoryAnnouncements !== undefined
      || body.decisionPolicy !== undefined,
    {
      message: 'At least one channel field is required',
    },
  )
export type UpdateChannelBody = z.infer<typeof UpdateChannelBodySchema>

export const CallParticipantRecordSchema = z.object({
  userId: UserIdSchema,
  displayName: z.string(),
  joinedAt: TimestampSchema,
  leftAt: TimestampSchema.nullable(),
})

export const CallInviteRecordSchema = z.object({
  userId: UserIdSchema,
  displayName: z.string(),
  state: z.enum(['ringing', 'accepted', 'declined', 'missed', 'cancelled']),
  respondedAt: TimestampSchema.nullable(),
})

export const CallRecordSchema = z.object({
  id: z.string().uuid(),
  channelId: ChannelIdSchema,
  channelName: z.string(),
  roomId: z.string().nullable(),
  provider: z.enum(['google_meet', 'jitsi', 'microsoft_teams', 'jitsi_embedded']),
  meetingUri: z.string().url().nullable(),
  status: z.enum(['ringing', 'active', 'ended', 'missed', 'declined', 'cancelled']),
  startedById: UserIdSchema,
  startedByDisplayName: z.string(),
  startedAt: TimestampSchema,
  ringExpiresAt: TimestampSchema.nullable(),
  endedAt: TimestampSchema.nullable(),
  revision: z.number().int().nonnegative(),
  participants: z.array(CallParticipantRecordSchema),
  invites: z.array(CallInviteRecordSchema),
})
export type CallRecord = z.infer<typeof CallRecordSchema>

export const EmptyBodySchema = z.object({})

export const CreateChannelBodySchema = z.object({
  label: NonEmptyStringSchema,
  scope: z.enum(['standalone']).optional(),
  teamId: TeamIdSchema.optional(),
  projectId: z.string().uuid().optional(),
  visibility: SelectableVisibilitySchema.optional(),
})

export const AddChannelMemberBodySchema = z.object({
  userId: UserIdSchema,
})

export const MAX_MENTION_AUDIENCE_USER_IDS = 50

export const ChannelMentionAudienceUserIdsSchema = z
  .array(UserIdSchema)
  .min(1)
  .max(MAX_MENTION_AUDIENCE_USER_IDS)

export const ChannelMentionAudienceRecordSchema = z.object({
  outsiderUserIds: z.array(UserIdSchema),
  viewerCanAddMembers: z.boolean(),
})

export const StartChannelConversationBodySchema = z
  .object({
    agentIds: z.array(AgentIdSchema).optional().default([]),
    userIds: z.array(UserIdSchema).optional().default([]),
  })
  .refine((body) => body.agentIds.length + body.userIds.length > 0, {
    message: 'Choose at least one recipient',
  })
export type StartChannelConversationBody = z.infer<
  typeof StartChannelConversationBodySchema
>
