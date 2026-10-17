import { z } from 'zod'
import { TeamRecordSchema } from './team-records.js'

/** The wire record shared by team listing, creation, and browser caching. */
export const TeamCallProviderAvailabilitySchema = z.object({
  google_meet: z.boolean(),
  jitsi: z.boolean(),
  microsoft_teams: z.boolean(),
})
export type TeamCallProviderAvailability = z.infer<typeof TeamCallProviderAvailabilitySchema>

export const TeamDirectoryRecordSchema = TeamRecordSchema.extend({
  memberCount: z.number().int().nonnegative().nullable(),
  externallyManaged: z.boolean(),
  callProviderAvailability: TeamCallProviderAvailabilitySchema,
})
export type TeamDirectoryRecord = z.infer<typeof TeamDirectoryRecordSchema>

/** Producer projection before the route adds deployment call availability. */
export type TeamDirectorySourceRecord = Omit<TeamDirectoryRecord, 'callProviderAvailability'>
