import type {
  MeMembership,
  MeResponse,
  SignedInAccount,
  SelectableTeam,
  UoaTeamDirectoryEntry,
} from '@nessie/schemas'

/**
 * A team is a team — the environment a user enters. `me.context` carries
 * only the active ids; canonical team-only directories supply the labels.
 * Shared by the sidebar switcher and the team settings.
 */
export type Team = {
  organizationId: string
  /** An explicit placement target only; team directories never carry one. */
  projectId?: string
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
  /** Selected-team product membership data, never a team-directory fallback. */
  memberships?: MeMembership[]
  uoaTeams?: UoaTeamDirectoryEntry[]
  selectableTeams?: SelectableTeam[]
}

/** Canonical local doorways carry no sibling-project placement metadata. */
const selectableTeams = (me: TeamDirectorySource): Team[] => (me.selectableTeams ?? []).map((team) => ({
  organizationId: team.organizationId,
  teamId: team.teamId,
  avatarTeamId: team.teamId,
  label: team.teamName,
  orgName: team.organizationName,
  active: team.teamId === me.context?.teamId,
  ...(team.organizationWide ? { organizationWide: true } : {}),
}))

/** UOA's canonical external directory plus admitted local team-only doorways. */
export const teamsFromMe = (me: TeamDirectorySource | null): Team[] => {
  if (!me) return []
  const local = selectableTeams(me)
  if (me.auth.providerType !== 'uoa') return local
  const wideIds = new Set(local.map((team) => team.teamId))
  const inOrganizationWideTeam = local.some((team) => team.organizationWide && team.active)
  return [
    ...(me.uoaTeams ?? [])
      .filter((team) => !team.avatarTeamId || !wideIds.has(team.avatarTeamId))
      .map((team) => ({
        organizationId: team.organizationId,
        teamId: team.teamId,
        ...(team.avatarTeamId ? { avatarTeamId: team.avatarTeamId } : {}),
        ...(team.avatarImageUrl ? { avatarImageUrl: team.avatarImageUrl } : {}),
        label: team.label,
        orgName: team.orgName,
        active: inOrganizationWideTeam ? false : team.active,
        uoaTeam: true,
      })),
    ...local,
  ]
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
