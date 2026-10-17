import { randomUUID } from 'node:crypto'

type Row = Record<string, unknown>

/** Team lookup and creation behavior consumed by the team-target login fake. */
export const makeTeamModel = (input: {
  teams: Row[]
  projects: Row[]
  users: Row[]
  teamMembers: Row[]
  record: (key: string) => void
  selectedProject: (project: Row | null | undefined, select: unknown) => Row | null
}) => {
  const { teams, projects, users, teamMembers, record, selectedProject } = input
  return {
    create: async ({ data }: { data: Row }) => {
      record('team.create')
      const row = { id: randomUUID(), name: 'Team', ...data }
      teams.push(row)
      return row
    },
    findFirst: async ({ where, select }: { where?: Row; select?: Row }) => {
      record('team.findFirst')
      const projectRow = (team: Row) => projects.find((project) => project.id === team.projectId)
        ?? (where?.project?.organizationId !== undefined
          ? { id: team.projectId ?? randomUUID(), organizationId: where.project.organizationId }
          : null)
      const found = teams.find((team) =>
        (where?.externalTeamId === undefined || team.externalTeamId === where.externalTeamId)
        && (where?.name === undefined || team.name === where.name)
        && (where?.externalOrgId === undefined || team.externalOrgId === where.externalOrgId)
        && (where?.id === undefined || team.id === where.id)
        && (where?.projectId === undefined || team.projectId === where.projectId)
        && (where?.project?.organizationId === undefined
          || projectRow(team)?.organizationId === where.project.organizationId)
        && (where?.systemManaged === undefined || (team.systemManaged ?? false) === where.systemManaged))
      if (!found) return null
      if (select?.project) return { ...found, project: selectedProject(projectRow(found), select.project) }
      return found
    },
    findUnique: async ({ where, select }: { where: Row; select?: Row }) => {
      record('team.findUnique')
      const found = teams.find((team) =>
        (where.id !== undefined && team.id === where.id)
        || (where.externalTeamId !== undefined && team.externalTeamId === where.externalTeamId))
      if (!found) return null
      if (select?.project) {
        const project = projects.find((candidate) => candidate.id === found.projectId) ?? null
        return { ...found, project: selectedProject(project, select.project) }
      }
      return found
    },
    findMany: async ({ where, select }: { where?: Row; select?: Row } = {}) => {
      record('team.findMany')
      const matches = teams.filter((team) => {
        const notNull = (spec: unknown, value: unknown): boolean =>
          typeof spec === 'object' && spec !== null && 'not' in spec
            ? (spec as Row).not === null ? value != null : true
            : spec === undefined || spec === value
        const memberOf = (where?.members as Row | undefined)?.some as Row | undefined
        const memberUser = typeof memberOf?.userId === 'string'
          ? users.find((user) => user.id === memberOf.userId) : undefined
        const localSeedMembership = Boolean(memberOf)
          && typeof memberUser?.uoaSub !== 'string'
          && team.externalOrgId == null && team.externalTeamId == null && teamMembers.length === 0
        return (where?.organizationWide === undefined
            || (team.organizationWide ?? false) === where.organizationWide)
          && notNull(where?.externalOrgId, team.externalOrgId)
          && notNull(where?.externalTeamId, team.externalTeamId)
          && (memberOf?.userId === undefined
            || teamMembers.some((member) => member.teamId === team.id && member.userId === memberOf.userId)
            || localSeedMembership)
      })
      if (!select?.project) return matches
      return matches.map((team) => ({ ...team,
        project: selectedProject(projects.find((project) => project.id === team.projectId), select.project) }))
    },
  }
}
