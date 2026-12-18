import { z } from 'zod'

/**
 * Project guests: people from outside invited to chosen projects of a team
 * (docs/plans/2026-12-17-project-guests). UnlikeOtherAI holds who they are and
 * their `guest` standing; Nessie holds only which projects they are in.
 */

/** A project a guest is in, or is invited to. */
export type GuestProjectRef = { id: string; name: string }

const ProjectIdsSchema = z.array(z.string().uuid()).min(1).max(50)
  .transform((ids) => [...new Set(ids)])

/** `POST /api/v1/identity/team/guest-invitations`: one named guest invitation. */
export const CreateGuestInvitationBodySchema = z.object({
  email: z.string().trim().email().max(320),
  name: z.string().trim().min(1).max(120).optional(),
  projectIds: ProjectIdsSchema,
})

export type CreateGuestInvitationBody = z.infer<typeof CreateGuestInvitationBodySchema>

/** `PUT /api/v1/identity/team/guests/:userId/projects`: the guest's projects from now on. */
export const SetGuestProjectsBodySchema = z.object({
  projectIds: ProjectIdsSchema,
})

export type SetGuestProjectsBody = z.infer<typeof SetGuestProjectsBodySchema>

/** A guest of the team, with the projects they are in. */
export type TeamGuest = {
  uoaSub: string
  /** Absent until they first sign in to Nessie. */
  userId?: string
  displayName?: string
  email?: string
  status?: string
  projects: GuestProjectRef[]
}

/** `GET /api/v1/identity/team/guests`. */
export type TeamGuestsResponse = {
  items: TeamGuest[]
  /** Projects the caller may share with a guest: ones they are in, or public ones. */
  shareableProjects: GuestProjectRef[]
}
