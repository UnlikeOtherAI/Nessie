import type { ProjectSharedTeam } from '@nessie/schemas'

import { SharedTeamAvatars } from './SharedTeamAvatars'
import type { SidebarMenuRow } from './sidebar-menu'

/**
 * What a menu's project row adds for a shared project: the other teams' small
 * pictures after its name, and `label` where a native menu draws the row.
 */
export const sharedProjectRow = (
  teams: readonly ProjectSharedTeam[] | undefined, label: string,
): Pick<SidebarMenuRow, 'accessories' | 'labelSuffix'> => (teams?.length ? {
  accessories: [{ icon: 'team', label }],
  labelSuffix: <SharedTeamAvatars size={16} teams={teams} />,
} : {})
