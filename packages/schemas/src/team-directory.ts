import { z } from 'zod'
import { TeamRecordSchema } from './team-records.js'

/** GET /api/v1/identity/teams adds deployment capability facts to the domain record. */
export const TeamDirectoryRecordSchema = TeamRecordSchema.extend({
  memberCount: z.number().int().nonnegative().nullable(),
  externallyManaged: z.boolean(),
  callProviderAvailability: z.object({
    google_meet: z.boolean(), jitsi: z.boolean(), microsoft_teams: z.boolean(),
  }),
})
export type TeamDirectoryRecord = z.infer<typeof TeamDirectoryRecordSchema>
