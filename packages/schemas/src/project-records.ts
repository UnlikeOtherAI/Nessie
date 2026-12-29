import {
  OrganizationIdSchema,
  ProjectIdSchema,
  TeamIdSchema,
  UserIdSchema,
} from '@nessie/executor-protocol/ids'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { z } from 'zod'

/**
 * Another team a project's boards are shared with, or that shares a board with
 * this one: its UnlikeOtherAI id and its public picture. No name travels:
 * UnlikeOtherAI owns team names, so a client names the team from the teams its
 * own person is in and says "Another team" otherwise.
 */
export const ProjectSharedTeamSchema = z.object({
  externalTeamId: NonEmptyStringSchema,
  avatarImageUrl: z.string().url().nullable(),
}).strict()
export type ProjectSharedTeam = z.infer<typeof ProjectSharedTeamSchema>

/**
 * A project and a team, produced by `@nessie/team-admin` for both
 * `POST /api/v1/tasks/projects` / `POST /api/v1/identity/teams` and the Agent Designer's
 * `project_create` / `team_create` tools — so, like `ChannelRecord`, the shape
 * has to live where both processes can see it.
 */
export const ProjectRecordSchema = z.object({
  archivedAt: TimestampSchema.nullable().optional(),
  id: ProjectIdSchema,
  name: NonEmptyStringSchema,
  avatarEmoji: z.string().min(1).max(32).nullable(),
  avatarAttachmentId: z.string().uuid().nullable(),
  // What its ticket keys start with, "ERP" in "ERP-42". Optional on the wire
  // so an older API build that omits it still parses.
  abbreviation: z.string().optional(),
  // The teams its boards are shared with. Absent when the reader is not told.
  sharedTeams: ProjectSharedTeamSchema.array().optional(),
  // Optional on the wire so an older API build that omits it still parses.
  description: z.string().nullable().optional(),
  organizationId: OrganizationIdSchema,
  teamId: TeamIdSchema.optional(),
  // Optional on the wire so an older API build that omits it still parses.
  // Present for projects read through routes that know the viewer.
  visibility: z.enum(['public', 'protected']).optional(),
  // Optional on the wire: true when the project mirrors a sign-in provider team.
  membershipManagedBySso: z.boolean().optional(),
  // Optional on the wire: true when the viewer may modify this project.
  viewerCanWrite: z.boolean().optional(),
  // Viewer-specific reads separate permission to restore from editing an archived project.
  viewerCanManageArchive: z.boolean().optional(),
  memberCount: z.number().int().nonnegative(),
  teamCount: z.number().int().nonnegative().optional(),
  channelCount: z.number().int().nonnegative().optional(),
  createdAt: TimestampSchema,
})
export type ProjectRecord = z.infer<typeof ProjectRecordSchema>

/**
 * A person in a project, as somebody outside it may see them: who they are,
 * and nothing about what they do there.
 */
export const ProjectDirectoryMemberSchema = z.object({
  userId: UserIdSchema,
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  avatarAttachmentId: z.string().uuid().nullable(),
})
export type ProjectDirectoryMember = z.infer<typeof ProjectDirectoryMemberSchema>

/**
 * One row of `GET /api/v1/tasks/projects/directory` — every project in the organisation,
 * shaped by role (`docs/standards/team-model.md` → "What a person outside a
 * project may see").
 *
 * - `limited`: somebody outside the project. Its name, description and members
 *   and **nothing else** — no counts, avatar, boards, tasks, fields, sources,
 *   iterations, channels, settings or watchers. `.strict()` so a field added to
 *   the reader cannot reach an outsider without this schema changing too.
 * - `full`: a member of the project, or an organisation owner or admin, who may
 *   open it and gets the ordinary project record alongside.
 */
export const ProjectDirectoryEntrySchema = z.discriminatedUnion('access', [
  z.object({
    access: z.literal('limited'),
    id: ProjectIdSchema,
    name: NonEmptyStringSchema,
    description: z.string().nullable(),
    visibility: z.enum(['public', 'protected']),
    members: z.array(ProjectDirectoryMemberSchema),
  }).strict(),
  z.object({
    access: z.literal('full'),
    id: ProjectIdSchema,
    name: NonEmptyStringSchema,
    description: z.string().nullable(),
    visibility: z.enum(['public', 'protected']),
    members: z.array(ProjectDirectoryMemberSchema),
    project: ProjectRecordSchema,
    viewerIsMember: z.boolean(),
  }).strict(),
])
export type ProjectDirectoryEntry = z.infer<typeof ProjectDirectoryEntrySchema>
