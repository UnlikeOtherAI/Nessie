import { ChannelIdSchema, UserIdSchema } from './ids.js'
import { TimestampSchema } from './schema-primitives.js'
import { z } from 'zod'

export const CallParticipantRecordSchema = z.object({
  userId: UserIdSchema,
  displayName: z.string().nullable(),
  joinedAt: TimestampSchema,
  leftAt: TimestampSchema.nullable(),
})
export type CallParticipantRecord = z.infer<typeof CallParticipantRecordSchema>

export const CallInviteRecordSchema = z.object({
  userId: UserIdSchema,
  displayName: z.string().nullable(),
  state: z.enum(['ringing', 'accepted', 'declined', 'missed', 'cancelled']),
  respondedAt: TimestampSchema.nullable(),
})
export type CallInviteRecord = z.infer<typeof CallInviteRecordSchema>

export const CallRecordSchema = z.object({
  id: z.string().uuid(),
  channelId: ChannelIdSchema,
  channelName: z.string(),
  roomId: z.string().nullable(),
  provider: z.enum(['google_meet', 'jitsi', 'microsoft_teams', 'jitsi_embedded']),
  meetingUri: z.string().url().nullable(),
  status: z.enum(['ringing', 'active', 'ended', 'missed', 'declined', 'cancelled']),
  startedById: UserIdSchema,
  startedByDisplayName: z.string().nullable(),
  startedAt: TimestampSchema,
  ringExpiresAt: TimestampSchema.nullable(),
  endedAt: TimestampSchema.nullable(),
  revision: z.number().int().nonnegative(),
  participants: z.array(CallParticipantRecordSchema),
  invites: z.array(CallInviteRecordSchema),
})
export type CallRecord = z.infer<typeof CallRecordSchema>
