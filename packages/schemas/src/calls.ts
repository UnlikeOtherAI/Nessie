import { z } from 'zod'
import { ChannelIdSchema, UserIdSchema } from '@nessie/executor-protocol/ids'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

export const CallParticipantRecordSchema = z.object({
  userId: UserIdSchema,
  displayName: z.string().nullable(),
  joinedAt: TimestampSchema,
  leftAt: TimestampSchema.nullable(),
})

export const CallInviteRecordSchema = z.object({
  userId: UserIdSchema,
  displayName: z.string().nullable(),
  state: z.enum(['ringing', 'accepted', 'declined', 'missed', 'cancelled']),
  respondedAt: TimestampSchema.nullable(),
})

export const CallRecordSchema = z.object({
  id: z.string().uuid(),
  channelId: ChannelIdSchema,
  channelName: z.string(),
  roomId: z.string().nullable(),
  provider: z.enum(['google_meet', 'jitsi', 'microsoft_teams', 'jitsi_embedded']),
  meetingUri: z.string().url().refine(value => new URL(value).protocol === 'https:').nullable(),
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

