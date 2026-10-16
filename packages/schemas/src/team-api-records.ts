import { z } from 'zod'

import { TeamRecordSchema } from './team-records.js'

/** Team directory data shared with the team-admin producer. */
export const TeamDirectoryRecordSchema = TeamRecordSchema.extend({
  // A bound team's name is managed through UOA. Expose the fact, not its id.
  externallyManaged: z.boolean(),
})
export type TeamDirectoryRecord = z.infer<typeof TeamDirectoryRecordSchema>

/** Every deployment provider is listed so the API and cached client agree. */
export const TeamCallProviderAvailabilitySchema = z.object({
  google_meet: z.boolean(),
  jitsi: z.boolean(),
  microsoft_teams: z.boolean(),
})
export type TeamCallProviderAvailability = z.infer<typeof TeamCallProviderAvailabilitySchema>

/** `GET /api/teams` and team creation add deployment-specific provider state. */
export const TeamApiRecordSchema = TeamDirectoryRecordSchema.extend({
  callProviderAvailability: TeamCallProviderAvailabilitySchema,
})
export type TeamApiRecord = z.infer<typeof TeamApiRecordSchema>
