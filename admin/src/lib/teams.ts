import i18n from '../i18n/i18n'
import { parseTeamInterface, type TeamInterface } from '@nessie/schemas/team-interface'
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
  role?: UoaTeamDirectoryEntry['role']
  avatarImageUrl?: string
  label: string
  orgName?: string
  active?: boolean
  uoaTeam?: boolean
  /**
   * Local-install presentation flag; it grants no UOA membership or admission.
   */
  organizationWide?: boolean
  /**
   * Set on a team one of this device's other signed-in accounts reaches:
   * choosing it switches to that account first.
   */
  account?: TeamAccount
}

export type TeamAccount = {
  email: string | null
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
 * Flatten `me.memberships` (org → projects → teams) into the team list, one
 * row per team. `/api/auth/me` names a team under every project of it the
 * person belongs to (a family's Default and Parents projects, for one), so the
 * first project that names it stands for it.
 */
export const teamsFromMe = (me: TeamDirectorySource | null, scope?: TeamInterface | null): Team[] => {
  if (me?.auth.providerType === 'uoa') {
    const localOrganizationNames = new Map<string, string>(
      me.memberships?.flatMap((membership) => membership.organizationName
        ? [[membership.organizationId, membership.organizationName] as const]
        : []) ?? [],
    )
    return (me.uoaTeams ?? []).filter((team) => !scope || team.interface === scope).map((team) => ({
      organizationId: team.organizationId,
      projectId: '',
      teamId: team.teamId,
      ...(team.avatarTeamId ? { avatarTeamId: team.avatarTeamId } : {}),
      ...(team.avatarImageUrl ? { avatarImageUrl: team.avatarImageUrl } : {}),
      ...(team.role ? { role: team.role } : {}),
      label: team.label,
      orgName: team.orgName ?? localOrganizationNames.get(team.organizationId),
      active: team.active,
      uoaTeam: true,
    }))
  }
  if (!me?.memberships) {
    return []
  }
  const list: Team[] = []
  const seen = new Set<string>()
  for (const org of me.memberships) {
    for (const project of org.projects) {
      for (const team of project.teams) {
        if (seen.has(team.teamId) || (scope && parseTeamInterface(team.interface) !== scope)) continue
        seen.add(team.teamId)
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
  scope?: TeamInterface | null,
): Team[] => {
  const seenPeople = new Set(me ? [me.user.id] : [])
  const others: Team[] = []
  for (const account of accounts) {
    if (seenPeople.has(account.user.id)) continue
    seenPeople.add(account.user.id)
    for (const team of teamsFromMe(account, scope)) {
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
  return [...teamsFromMe(me, scope), ...others]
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
