import type { Spy } from './auth-login-team-target-fixture.js'

type Row = Record<string, unknown>

/** Relation projections and exact membership lookups used by the login fake. */
export const makeLoginLookupHelpers = (input: {
  spy: Spy
  orgs: Row[]
  projects: Row[]
  teams: Row[]
  users: Row[]
  organizationMembers: Row[]
  projectMembers: Row[]
  teamMembers: Row[]
  channelMembers: Row[]
}) => {
  const { spy, orgs, projects, teams, users, organizationMembers, projectMembers, teamMembers, channelMembers } = input
  const orgRecord = (orgId: unknown, index: number): Row => {
    const org = orgs.find((candidate) => candidate.id === orgId) ?? { id: orgId }
    return { name: typeof org.externalOrgId === 'string' ? null : `Organization ${index + 1}`, ...org }
  }
  const projectRecord = (projectId: unknown, index: number): Row | undefined => {
    const project = projects.find((candidate) => candidate.id === projectId)
    return project
      ? { name: `Project ${index + 1}`, ...project }
      : undefined
  }
  const teamRecord = (teamId: unknown): Row | undefined => {
    const team = teams.find((candidate) => candidate.id === teamId)
    if (!team) return undefined
    return {
      ...team,
      project: projectRecord(team.projectId, 0),
      projects: projects.filter((project) => project.teamId === team.id),
    }
  }

  /**
   * A team's project as the *caller's* select asked for it.
   *
   * The roster also selects `organization.externalOrgId` from this nesting.
   * Other production reads walk it and neither optional-chains past the
   * first level: `resolveUoaSessionContext` reads
   * `team.project.organization.members[0].role`, and
   * `deriveUoaTeamDirectoryFromTeams` reads
   * `team.project.organization.name`. A project returned flat therefore throws
   * `reading 'organization'` deep inside login, which the route wraps as a 401
   * `EXTERNAL_AUTH_FAILED` — the shape mismatch never names itself. Projecting
   * what the select asks for keeps the fake honest about what Prisma hands
   * back; a select that does not mention `organization` still gets the flat row
   * it always did.
   */
  const selectedProject = (project: Row | null | undefined, select: unknown): Row | null => {
    if (!project) return null
    const projectSelect = typeof select === 'object' && select !== null
      ? (select as Row).select as Row | undefined
      : undefined
    if (!projectSelect?.organization) return project
    const orgSelect = (projectSelect.organization as Row).select as Row | undefined
    const org = orgs.find((candidate) => candidate.id === project.organizationId)
    const organization: Row = {}
    if (orgSelect?.id) organization.id = org?.id
    if (orgSelect?.externalOrgId) organization.externalOrgId = org?.externalOrgId ?? null
    if (orgSelect?.name) {
      organization.name = org?.name ?? (typeof org?.externalOrgId === 'string' ? null : 'Organization')
    }
    if (orgSelect?.members) {
      // The production select filters to the acting user and takes 1; role is
      // the only field read, and the seeds carry it on the membership rows.
      const where = (orgSelect.members as Row).where as Row | undefined
      organization.members = organizationMembers.filter((member) =>
        member.organizationId === project.organizationId
        && (where?.userId === undefined || member.userId === where.userId)
        && (where?.deactivatedAt !== null || member.deactivatedAt == null)).slice(0, 1)
    }
    return { ...project, organization }
  }

  const record = (key: string): void => {
    spy.calls.push(key)
  }

  const findUser = (where: Row): Row | null =>
    users.find((user) =>
      (where.id !== undefined && user.id === where.id)
      || (where.uoaSub !== undefined && user.uoaSub === where.uoaSub)
      || (where.email !== undefined && user.email === where.email)) ?? null

  // sessionUserInclude (services/users.ts): memberships plus statuses, so
  // loadSessionUserById/buildSessionForUser hydrate from the same rows. Local
  // fixtures may omit memberships to keep legacy recovery tests small; a
  // stable UOA subject never gets synthesized membership projections.
  const membershipsFor = (rows: Row[], scopeKey: string, user: Row): Row[] => {
    const seeded = rows.filter((m) => m.userId === user.id)
    if (seeded.length > 0) return seeded
    if (typeof user.uoaSub === 'string') return []
    const scopeRows =
      scopeKey === 'organizationId' ? orgs
      : scopeKey === 'projectId' ? projects
      : teams
    return scopeRows.map((scope) => ({
      organizationId: orgs[0]?.id,
      projectId: scopeKey === 'projectId' ? scope.id : scope.projectId,
      teamId: scopeKey === 'teamId' ? scope.id : undefined,
      role: 'owner',
      userId: user.id,
    }))
  }
  const userInclude = (user: Row): Row => {
    const includedMemberships = {
      organizationMembers: membershipsFor(organizationMembers, 'organizationId', user),
      projectMembers: membershipsFor(projectMembers, 'projectId', user),
      teamMembers: membershipsFor(teamMembers, 'teamId', user),
    }
    record(`user.include.memberships:${includedMemberships.organizationMembers.length}:`
      + `${includedMemberships.projectMembers.length}:${includedMemberships.teamMembers.length}`)
    return {
      avatarUrl: null,
      avatarAttachmentId: null,
      preferences: null,
      pronouns: null,
      superAdmin: false,
      ...user,
      ...includedMemberships,
      statuses: [],
    }
  }

  const membershipRows = (model: string): Row[] =>
    model === 'organizationMember' ? organizationMembers
    : model === 'projectMember' ? projectMembers
    : model === 'teamMember' ? teamMembers
    : channelMembers

  const scopeField = (key: Row): string =>
    key.organizationId !== undefined ? 'organizationId'
    : key.projectId !== undefined ? 'projectId'
    : key.teamId !== undefined ? 'teamId'
    : 'channelId'

  const findMembership = (model: string, where: Row): Row | null => {
    const key = Object.values(where)[0] as Row
    const field = scopeField(key)
    return membershipRows(model).find((m) => m[field] === key[field] && m.userId === key.userId)
      ?? null
  }

  const genericModel = (name: string, rows: Row[]): Record<string, unknown> => ({
    findFirst: async () => (record(`${name}.findFirst`), rows[0] ?? null),
    findMany: async ({ where }: { where?: Row } = {}) => (
      record(`${name}.findMany`),
      rows.filter((row) => where?.userId === undefined || row.userId === where.userId)
    ),
    upsert: async ({ where, create }: { where: Row; create: Row }) => {
      record(`${name}.upsert`)
      const existing = findMembership(name, where)
      if (existing) return existing
      rows.push(create)
      return create
    },
  })

  return { orgRecord, projectRecord, teamRecord, selectedProject, record, findUser,
    userInclude, findMembership, genericModel }
}
