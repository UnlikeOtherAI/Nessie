import type { MeResponse, SignedInAccount, TeamChoice } from '../contract'

export type TeamInterface = 'work' | 'family'

/** A team this person can enter, with what a switch to it needs. */
export type ReachableTeam = {
  /** Nessie's own id, which every screen's data carries. `choice` has the identity provider's. */
  id: string
  /** Null when the server names neither the team nor its project. */
  label: string | null
  image: string | null
  organization: string | null
  /** Everyone in the organisation is in this team. */
  organizationWide: boolean
  active: boolean
  choice: TeamChoice
}

/** `family` only when it says exactly that, as `parseTeamInterface` in the schemas reads it. */
const interfaceOf = (value: unknown): TeamInterface => value === 'family' ? 'family' : 'work'

/** The interface of the team that is open. */
export const interfaceOfMe = ({ context }: MeResponse): TeamInterface => interfaceOf(context.teamInterface)

/** The interface each app is for (`APP_VARIANT.id`). */
export const interfaceOfApp = (app: 'nessie' | 'family'): TeamInterface => app === 'family' ? 'family' : 'work'

/**
 * The teams of the signed-in account, in the server's order. The same rules as
 * the web (`admin/src/lib/teams.ts`), which cannot be imported here because it
 * brings the web's own translations.
 */
export const reachableTeams = (me: MeResponse | SignedInAccount, scope: TeamInterface): ReachableTeam[] => {
  if (me.auth.providerType === 'uoa') {
    const names = new Map<string, string | null | undefined>(
      (me.memberships ?? []).map(row => [row.organizationId, row.organizationName]),
    )
    return (me.uoaTeams ?? []).filter(team => interfaceOf(team.interface) === scope).map(team => ({
      // A team that was never opened here has no id of ours yet.
      id: team.avatarTeamId ?? team.teamId, label: team.label, image: team.avatarImageUrl ?? null, active: team.active,
      organization: team.orgName ?? names.get(team.organizationId) ?? null, organizationWide: false,
      choice: { kind: 'uoa', organizationId: team.organizationId, teamId: team.teamId },
    }))
  }
  const seen = new Set<string>()
  return (me.memberships ?? []).flatMap(({ organizationId, organizationName, projects }) => projects.flatMap(project =>
    project.teams.flatMap((team): ReachableTeam[] => {
      // A person who belongs to several projects of a team is listed under each of them.
      if (seen.has(team.teamId) || interfaceOf(team.interface) !== scope) return []
      seen.add(team.teamId)
      return [{
        id: team.teamId, label: team.teamName ?? project.projectName ?? null, image: null,
        organization: organizationName ?? null, organizationWide: team.organizationWide === true,
        active: team.teamId === me.context.teamId,
        choice: { kind: 'local', organizationId, projectId: project.projectId, teamId: team.teamId },
      }]
    })))
}

/** One of those teams, by its id in Nessie. */
export const teamInApp = (me: MeResponse, app: 'nessie' | 'family', teamId: string): ReachableTeam | undefined =>
  reachableTeams(me, interfaceOfApp(app)).find(({ id }) => id === teamId)

export const activeTeam = (me: MeResponse, scope: TeamInterface): ReachableTeam | null =>
  reachableTeams(me, scope).find(({ active }) => active) ?? null

/** A team by the ids the API's own data is scoped by. */
export type HeldTeam = { organizationId: string; teamId: string }

/**
 * The teams whose reads may stay on the device: the open one and the person's
 * others. For an account of the identity provider its own list decides, so a
 * team the person has left there goes even while the server still names it here.
 */
export const heldTeams = ({ auth, context, memberships = [], uoaTeams }: MeResponse): HeldTeam[] => {
  const current = auth.providerType === 'uoa' && uoaTeams
    ? new Set(uoaTeams.map(({ avatarTeamId }) => avatarTeamId)) : null
  const held = new Map([[context.teamId, context.organizationId]])
  for (const { organizationId, projects } of memberships) for (const { teams } of projects) for (const team of teams) {
    if (!current || current.has(team.teamId)) held.set(team.teamId, organizationId)
  }
  return [...held].map(([teamId, organizationId]) => ({ organizationId, teamId }))
}

/** The JSON a screen's grant carries: the teams a message can be shared to. */
export const grantTeams = (me: MeResponse, scope: TeamInterface, unnamed: string): string =>
  JSON.stringify(reachableTeams(me, scope).map(({ id, label, image }) => ({
    id, label: label ?? unnamed, ...(image ? { image } : {}),
  })))
