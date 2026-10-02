import i18n from '../i18n/i18n'
import type {
  MeMembership,
  MeResponse,
  SignedInAccount,
  UoaTeamDirectoryEntry,
} from '@nessie/schemas'

/**
 * A team is a team — the environment a user enters. `me.context` carries
 * only the active ids, so the human-readable label has to come from the
 * membership tree. Shared by the sidebar switcher and the team settings.
 */
export type Team = {
  organizationId: string
  projectId: string
  teamId: string
  avatarTeamId?: string
  avatarImageUrl?: string
  label: string
  orgName?: string
  active?: boolean
  uoaTeam?: boolean
  /**
   * Everyone in the organisation is in this team. It is always entered
   * through `switch-context` with local ids — even from a UOA session, whose
   * credential stays on the person's own team (docs/standards/team-model.md).
   */
  organizationWide?: boolean
  /**
   * Set on a team one of this device's other signed-in accounts reaches:
   * choosing it switches to that account first.
   */
  account?: TeamAccount
}

export type TeamAccount = {
  email: string
  providerId: string
  slot: string | null
  userId: string
  /** The team a switch to that account lands on, so no team switch follows. */
  landsHere: boolean
}

/** What names a session's reachable teams: its own `me`, or another signed-in account. */
export type TeamDirectorySource = {
  auth: { providerType: string }
  /** The team the session is in; marks an organisation-wide team as the current one. */
  context?: { organizationId: string; teamId: string }
  memberships?: MeMembership[]
  uoaTeams?: UoaTeamDirectoryEntry[]
}

/**
 * The organisation-wide teams of the session's organisation, as local rows.
 * UOA's directory lists only the teams UOA places the person in, so for a UOA
 * session these are added beside it; another organisation's are reached by
 * first switching into that organisation.
 */
const organizationWideTeams = (me: TeamDirectorySource): Team[] =>
  (me.memberships ?? [])
    .filter((membership) => membership.organizationId === me.context?.organizationId)
    .flatMap((membership) => membership.projects.flatMap((project) => project.teams
      .filter((team) => team.organizationWide)
      .map((team) => ({
        organizationId: membership.organizationId,
        projectId: project.projectId,
        teamId: team.teamId,
        avatarTeamId: team.teamId,
        label: team.teamName ?? project.projectName ?? i18n.t('teams.team', { ns: 'shell' }),
        orgName: membership.organizationName,
        active: team.teamId === me.context?.teamId,
        organizationWide: true,
      }))))

/** Flatten `me.memberships` (org → projects → teams) into the team list. */
export const teamsFromMe = (me: TeamDirectorySource | null): Team[] => {
  if (me?.auth.providerType === 'uoa' && me.uoaTeams?.length) {
    const localOrganizationNames = new Map<string, string>(
      me.memberships?.flatMap((membership) => membership.organizationName
        ? [[membership.organizationId, membership.organizationName] as const]
        : []) ?? [],
    )
    const wide = organizationWideTeams(me)
    const wideIds = new Set(wide.map((team) => team.teamId))
    // Standing in an organisation-wide team, the credential still names the
    // person's own team; that row is not the current one.
    const inOrganizationWideTeam = wide.some((team) => team.active)
    return [
      ...me.uoaTeams
        // The organisation-wide team's creator is also in it upstream; it is
        // listed once, as the organisation-wide row.
        .filter((team) => !team.avatarTeamId || !wideIds.has(team.avatarTeamId))
        .map((team) => ({
          organizationId: team.organizationId,
          projectId: '',
          teamId: team.teamId,
          ...(team.avatarTeamId ? { avatarTeamId: team.avatarTeamId } : {}),
          ...(team.avatarImageUrl ? { avatarImageUrl: team.avatarImageUrl } : {}),
          label: team.label,
          orgName: team.orgName ?? localOrganizationNames.get(team.organizationId),
          active: inOrganizationWideTeam ? false : team.active,
          uoaTeam: true,
        })),
      ...wide,
    ]
  }
  if (!me?.memberships) {
    return []
  }
  const list: Team[] = []
  for (const org of me.memberships) {
    for (const project of org.projects) {
      for (const team of project.teams) {
        list.push({
          organizationId: org.organizationId,
          projectId: project.projectId,
          teamId: team.teamId,
          label: team.teamName ?? project.projectName ?? i18n.t('teams.team', { ns: 'shell' }),
          orgName: org.organizationName,
          ...(team.organizationWide ? { organizationWide: true } : {}),
        })
      }
    }
  }
  return list
}

/**
 * The current session's teams, then every other account signed in on this
 * device, one list: someone with a personal and a work account picks a team,
 * not an account. Another account's teams are never "active" here — its own
 * current team only decides whether a switch to it needs a team switch too.
 * The same person signed in twice contributes nothing twice.
 */
export const teamsAcrossAccounts = (
  me: MeResponse | null,
  accounts: readonly SignedInAccount[],
): Team[] => {
  const seenPeople = new Set(me ? [me.user.id] : [])
  const others: Team[] = []
  for (const account of accounts) {
    if (seenPeople.has(account.user.id)) continue
    seenPeople.add(account.user.id)
    for (const team of teamsFromMe(account)) {
      const { active, ...rest } = team
      others.push({
        ...rest,
        account: {
          email: account.user.email,
          providerId: account.auth.providerId,
          slot: account.slot,
          userId: account.user.id,
          landsHere: team.uoaTeam ? Boolean(active) : team.teamId === account.context.teamId,
        },
      })
    }
  }
  return [...teamsFromMe(me), ...others]
}

/** Identity for a row: one team can be reachable from two of the accounts. */
export const teamKey = (team: Team): string =>
  `${team.account ? team.account.userId : 'current'}:${team.organizationId}:${team.teamId}`

/** Keep UOA's directory order, but surface the current team first. */
export const orderTeamsWithActiveFirst = (
  teams: Team[],
  activeTeamId: string | null,
): Team[] => {
  const isActive = (team: Team): boolean =>
    !team.account && (team.active === true || team.teamId === activeTeamId)
  return [...teams.filter(isActive), ...teams.filter((team) => !isActive(team))]
}

/** The team the session is currently scoped to, if it is still listed. */
export const activeTeam = (me: MeResponse | null): Team | null =>
  teamsFromMe(me).find(
    (team) => team.active || team.teamId === me?.context.teamId,
  )
  ?? null
