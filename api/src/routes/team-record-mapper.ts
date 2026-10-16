import {
  TeamApiRecordSchema,
  type TeamCallProviderAvailability,
  type TeamDirectoryRecord,
  type TeamRecord,
} from '@nessie/schemas'

import { parseApiResponse } from '../lib/api.js'

/** The `/api/teams` directory adds only deployment-owned availability. */
export const mapTeamDirectoryApiRecords = (
  teams: Array<TeamDirectoryRecord & { memberCount: number | null }>,
  callProviderAvailability: TeamCallProviderAvailability,
) => parseApiResponse(
  TeamApiRecordSchema.array(),
  teams.map((team) => {
    const { organizationWide, ...record } = team
    return {
      ...record,
      ...(!team.externallyManaged ? { organizationWide } : {}),
      callProviderAvailability,
    }
  }),
)

/** Local team creation cannot write inside a UOA-bound organization. */
export const mapCreatedTeamApiRecord = (
  team: TeamRecord,
  callProviderAvailability: TeamCallProviderAvailability,
) => parseApiResponse(TeamApiRecordSchema, {
  ...team,
  externallyManaged: false,
  callProviderAvailability,
})
