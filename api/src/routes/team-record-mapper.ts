import {
  type TeamCallProviderAvailability,
  TeamDirectoryRecordSchema,
  type TeamDirectorySourceRecord,
  type TeamRecord,
} from '@nessie/schemas'

import { parseApiResponse } from '../lib/api.js'

/** The `/api/teams` directory adds only deployment-owned availability. */
export const mapTeamDirectoryApiRecords = (
  teams: TeamDirectorySourceRecord[],
  callProviderAvailability: TeamCallProviderAvailability,
) => parseApiResponse(
  TeamDirectoryRecordSchema.array(),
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
) => parseApiResponse(TeamDirectoryRecordSchema, {
  ...team,
  memberCount: 0,
  externallyManaged: false,
  callProviderAvailability,
})
