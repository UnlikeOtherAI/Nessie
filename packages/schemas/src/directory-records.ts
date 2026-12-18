import { z } from 'zod'

import { ChannelIdSchema, UserIdSchema } from '@nessie/executor-protocol/ids'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * The people directory and the reader's own favourites, as `GET /api/v1/identity/users`
 * and `GET /api/v1/messaging/favorites` answer them.
 *
 * They live here rather than beside their routes because two sides read them:
 * the API shapes its answers with them, and the admin validates the copy of
 * those answers it saves for its next start (`read-cache-policy.ts`) — the
 * Channels sidebar's Direct messages and Starred sections are built from them.
 */

export const UserActiveStatusSchema = z.object({
  id: z.string().uuid(),
  label: NonEmptyStringSchema,
  emoji: z.string().nullable(),
  activeNow: z.boolean(),
})

export const UserRecordSchema = z.object({
  uoaSub: z.string().min(1).optional(),
  id: UserIdSchema,
  email: z.string().email().nullable(),
  displayName: NonEmptyStringSchema.nullable(),
  role: NonEmptyStringSchema,
  // A guest of the team: somebody from outside, in only their projects
  // (docs/standards/project-guests.md). Absent for everybody else.
  guest: z.literal(true).optional(),
  // ISO timestamp when this org membership was deactivated, or null/absent when
  // active. Deactivated members keep their row + history but lose access.
  deactivatedAt: TimestampSchema.nullable().optional(),
  channelIds: z.array(ChannelIdSchema),
  activeStatus: UserActiveStatusSchema.nullable().optional(),
  // Avatar sources so member/people lists can render real profile pictures
  // (same precedence as MessageAuthor: UnlikeOtherAI > custom attachment >
  // provider picture > initials).
  avatarUrl: z.string().nullish(),
  avatarAttachmentId: z.string().uuid().nullish(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})

export const FavoriteTargetTypeSchema = z.enum(['agent', 'channel', 'user'])

export const FavoriteRecordSchema = z.object({
  createdAt: TimestampSchema,
  targetId: z.string().uuid(),
  targetType: FavoriteTargetTypeSchema,
})
