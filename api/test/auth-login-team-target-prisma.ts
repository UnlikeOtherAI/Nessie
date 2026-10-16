import { randomUUID } from 'node:crypto'

import type { Spy } from './auth-login-team-target-fixture.js'
import { makeLoginLookupHelpers } from './auth-login-team-target-prisma-lookups.js'
import { makeFakeProductAccountLink } from './auth-login-team-target-prisma-link.js'

/**
 * In-memory Prisma fake covering exactly the queries the team-switch
 * recovery login route and its services perform. Every operation appends
 * `model.method` to `spy.calls` — `user.findUnique` distinguishes `:id` from
 * `:email` — so tests can prove the recovery path never looks up, creates, or
 * remaps a principal by email.
 */

type Row = Record<string, unknown>

export type FakeInput = {
  activeSession?: boolean
  users?: Row[]
  organizationId?: string
  /**
   * The UOA organisation id mirrored by the seeded Organization
   * (`Organization.externalOrgId`, the 1:1 model). The fixture defaults it to
   * the exchange's ORG so recovery resolves the seeded org as its target.
   */
  organizationExternalOrgId?: string | null
  productAccountLinkRows?: Row[]
  /**
   * Race seam: fires once, at the START of the authoritative claim — after
   * the pre-billing proof (and billing) but before the claim's own read and
   * conditional update. A test mutating the seeded link rows here models an
   * interleaving renewal landing between the pre-billing proof and the
   * final claim. Subsequent claim-time reads do NOT re-fire it, so a test
   * tampering during the claim itself (under the row lock in production)
   * proves the conditional update still refuses.
   */
  onRecoveryLinkClaim?: (claimReads: number, rows: Row[]) => void
  teamRows?: Row[]
  projectRows?: Row[]
  channelRows?: Row[]
  organizationMembers?: Row[]
  organizationPrincipals?: Row[]
  teamMembers?: Row[]
  projectMembers?: Row[]
  channelMembers?: Row[]
}

export type SeedInput = FakeInput & { organizationId: string }

export const makePrisma = (spy: Spy, input: SeedInput) => {
  const users = [...(input.users ?? [])]
  const orgs: Row[] = [{
    id: input.organizationId,
    externalOrgId: input.organizationExternalOrgId ?? null,
  }]
  const teams = [...(input.teamRows ?? [])]
  const projects = [...(input.projectRows ?? [])]
  const channels = [...(input.channelRows ?? [])]
  const organizationMembers = [...(input.organizationMembers ?? [])]
  const organizationPrincipals = [...(input.organizationPrincipals ?? [])]
  // A linked account in a seeded source org already has its stable principal
  // reference. Recovery must not have to invent one from email or User fields.
  for (const link of input.productAccountLinkRows ?? []) {
    if (typeof link.uoaSub !== 'string' || !link.organizationId || !link.userId
      || organizationPrincipals.some((row) => row.organizationId === link.organizationId
        && row.userId === link.userId)) continue
    organizationPrincipals.push({ organizationId: link.organizationId,
      userId: link.userId, uoaSub: link.uoaSub })
  }
  const teamMembers = [...(input.teamMembers ?? [])]
  const projectMembers = [...(input.projectMembers ?? [])]
  const channelMembers = [...(input.channelMembers ?? [])]
  const agentBindings: Row[] = []
  const productAccountLinks = [...(input.productAccountLinkRows ?? [])]

  const { orgRecord, projectRecord, teamRecord, selectedProject, record, findUser,
    userInclude, findMembership, genericModel } = makeLoginLookupHelpers({
    spy, orgs, projects, teams, users, organizationMembers, projectMembers, teamMembers, channelMembers,
  })

  // services/integrations.ts syncUoaProductAccountLinks: one
  // INSERT ... ON CONFLICT per first-party product, refusing (count 0) when
  // the stored row carries a different subject or a NEWER epoch. The fake
  const toolRegistryEntryRows: Row[] = []
  const toolGrantRows: Row[] = []

  const prisma = {
    dashboardDataset: { findMany: async () => [] },
    dashboardSourceMaterial: { findMany: async () => [] },
    // Advisory locks and the team/org bootstrap probes.
    $queryRaw: async () => [{ count: 0, slug: 'nessie' }],
    $executeRaw: async () => 1,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
    organization: {
      findFirst: async () => (record('organization.findFirst'), orgs[0] ?? null),
      findUnique: async ({ where }: { where: Row }) => {
        record('organization.findUnique')
        return orgs.find((org) =>
          (where.id !== undefined && org.id === where.id)
          || (where.externalOrgId !== undefined
            && org.externalOrgId === where.externalOrgId)) ?? null
      },
      create: async ({ data }: { data: Row }) => {
        record('organization.create')
        const row = { id: randomUUID(), ...data }
        orgs.push(row)
        return { id: row.id }
      },
    },
    organizationPrincipal: {
      count: async ({ where }: { where: { organizationId: string } }) => {
        record('organizationPrincipal.count')
        return organizationPrincipals.filter((row) => row.organizationId === where.organizationId).length
      },
      upsert: async ({ where, create, update }: { where: Row; create: Row; update: Row }) => {
        record('organizationPrincipal.upsert')
        const key = where.organizationId_userId as Row
        const existing = organizationPrincipals.find((row) =>
          row.organizationId === key.organizationId && row.userId === key.userId)
        if (existing) {
          Object.assign(existing, update)
          return existing
        }
        const created = { id: randomUUID(), ...create }
        organizationPrincipals.push(created)
        return created
      },
      findMany: async ({ where, select }: { where: Row; select?: Row }) => {
        record('organizationPrincipal.findMany')
        const userId = where.userId as string | { in: string[] } | undefined
        const subjects = (where.uoaSub as { in?: string[] } | undefined)?.in
        const externalOrgId = (where.organization as Row | undefined)?.externalOrgId
        const rows = organizationPrincipals.filter((row) => {
          const organization = orgs.find((org) => org.id === row.organizationId)
          const matchesUser = typeof userId === 'string' ? row.userId === userId
            : userId === undefined || userId.in.includes(String(row.userId))
          const matchesOrganization = externalOrgId === undefined
            || typeof externalOrgId === 'string' && organization?.externalOrgId === externalOrgId
            || typeof externalOrgId === 'object' && externalOrgId !== null
              && (externalOrgId as Row).not === null && typeof organization?.externalOrgId === 'string'
          return (where.organizationId === undefined || row.organizationId === where.organizationId)
            && matchesUser
            && (subjects === undefined || subjects.includes(String(row.uoaSub)))
            && matchesOrganization
        })
        return rows.map((row) => select?.organization
          ? { ...row, organization: orgs.find((org) => org.id === row.organizationId) }
          : row)
      },
    },
    policyRule: {
      count: async () => (record('policyRule.count'), 0),
      findFirst: async () => (record('policyRule.findFirst'), null),
      // The default seeder writes the whole set with
      // `createMany({ skipDuplicates: true })` and then reads the rows back by
      // seed key to attach their bindings. This fake keeps no rows, so the
      // read-back is empty and no binding is written — which is all these
      // suites need: they assert the login path, not the seed's contents.
      createMany: async ({ data }: { data: Row[] }) => {
        record('policyRule.createMany')
        return { count: data.length }
      },
      findMany: async () => (record('policyRule.findMany'), [] as Row[]),
      create: async ({ data }: { data: Row }) => {
        record('policyRule.create')
        const bindings = (data.bindings as
          | { create: Row[] }
          | undefined)?.create ?? []
        return {
          id: randomUUID(),
          ...data,
          conditions: data.conditions ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
          bindings: bindings.map((b) => ({ id: randomUUID(), ...b })),
        }
      },
    },
    policyBinding: {
      createMany: async ({ data }: { data: Row[] }) => {
        record('policyBinding.createMany')
        return { count: data.length }
      },
    },
    user: {
      count: async () => (record('user.count'), users.length),
      create: async () => {
        record('user.create')
        throw new Error('user.create must never run for recovery')
      },
      update: async () => {
        record('user.update')
        throw new Error('user.update must never run for recovery')
      },
      findUnique: async ({ where }: { where: Row }) => {
        const byId = where.id !== undefined
        record(byId ? 'user.findUnique:id'
          : where.uoaSub !== undefined ? 'user.findUnique:subject' : 'user.findUnique:email')
        const found = findUser(where)
        return found ? userInclude(found) : null
      },
    },
    // Session issuance upserts the revocation-registry row for the sid it
    // mints (S9/SB-04 workstream 1e): the fake must model that delegate or
    // the real issuer throws TypeError inside the login it is exercising.
    authSession: {
      upsert: async ({ create }: { create: Row }) => (
        record('authSession.upsert'),
        { id: create.id, userId: create.userId }
      ),
    },
    refreshToken: {
      findFirst: async () => (
        record('refreshToken.findFirst'),
        input.activeSession === false ? null : { id: randomUUID() }
      ),
    },
    organizationMember: {
      ...genericModel('organizationMember', organizationMembers),
      findFirst: async () => (record('organizationMember.findFirst'), null),
      findMany: async ({ where }: { where?: Row } = {}) => (
        record('organizationMember.findMany'),
        organizationMembers
          .filter((row) => where?.userId === undefined || row.userId === where.userId)
          .map((row, index) => ({
            ...row,
            organization: orgRecord(row.organizationId, index),
          }))
      ),
      findUnique: async ({ where }: { where: Row }) => (
        record('organizationMember.findUnique'),
        findMembership('organizationMember', where)
      ),
      upsert: async ({ where, create }: { where: Row; create: Row }) => {
        record('organizationMember.upsert')
        const existing = findMembership('organizationMember', where)
        if (existing) return existing
        // Mirror the readOrgRole `role` select that follows the upserts.
        const row = { ...create, role: create.role ?? 'member' }
        organizationMembers.push(row)
        return row
      },
      count: async ({ where }: { where: Row }) => (
        record('organizationMember.count'),
        organizationMembers.filter((m) => m.organizationId === where.organizationId).length
      ),
    },
    projectMember: {
      ...genericModel('projectMember', projectMembers),
      findMany: async ({ where }: { where?: Row } = {}) => (
        record('projectMember.findMany'),
        projectMembers
          .filter((row) => where?.userId === undefined || row.userId === where.userId)
          .map((row, index) => ({ ...row, project: projectRecord(row.projectId, index) }))
      ),
    },
    teamMember: {
      ...genericModel('teamMember', teamMembers),
      findMany: async ({ where }: { where?: Row } = {}) => (
        record('teamMember.findMany'),
        teamMembers
          .filter((row) => where?.userId === undefined || row.userId === where.userId)
          .map((row) => ({ ...row, team: teamRecord(row.teamId) }))
      ),
    },
    channelMember: {
      ...genericModel('channelMember', channelMembers),
      deleteMany: async () => (record('channelMember.deleteMany'), { count: 0 }),
    },
    project: {
      create: async ({ data }: { data: Row }) => {
        record('project.create')
        const row = { id: randomUUID(), name: 'Project', ...data }
        projects.push(row)
        return row
      },
      // A new team's anchor project is stamped with the team that owns it.
      update: async ({ where, data }: { where: Row; data: Row }) => {
        record('project.update')
        const row = projects.find((project) => project.id === where.id)
        if (!row) throw new Error(`project ${String(where.id)} not found`)
        Object.assign(row, data)
        return row
      },
      // The shared-channel root is resolved project first, oldest root wins.
      findFirst: async ({ where }: { where?: Row } = {}) => {
        record('project.findFirst')
        return projects.find((project) =>
          (where?.channelRoot === undefined || project.channelRoot === where.channelRoot)
          // A channel root is per team.
          && (where?.teamId === undefined || project.teamId === where.teamId)
          && (where?.organizationId === undefined
            || project.organizationId === where.organizationId)) ?? null
      },
    },
    // A project's default board is created nested, so the fake needs the
    // `board` delegate `seedDefaultBoard` reaches for, not `boardColumn`.
    board: {
      count: async () => (record('board.count'), 0),
      create: async () => (record('board.create'), { id: 'board-1' }),
    },
    // The new board's ticket types, seeded in the same transaction.
    taskType: {
      createMany: async ({ data }: { data: unknown[] }) => (record('taskType.createMany'), { count: data.length }),
    },
    team: {
      create: async ({ data }: { data: Row }) => {
        record('team.create')
        const row = { id: randomUUID(), name: 'Team', ...data }
        teams.push(row)
        return row
      },
      findFirst: async ({ where, select }: { where?: Row; select?: Row }) => {
        record('team.findFirst')
        const projectRow = (team: Row) =>
          projects.find((p) => p.id === team.projectId)
            ?? (where?.project?.organizationId !== undefined
              ? { id: team.projectId ?? randomUUID(), organizationId: where.project.organizationId }
              : null)
        const found = teams.find((team) =>
          (where?.externalTeamId === undefined
            || team.externalTeamId === where.externalTeamId)
          && (where?.name === undefined || team.name === where.name)
          && (where?.id === undefined || team.id === where.id)
          && (where?.projectId === undefined || team.projectId === where.projectId)
          && (where?.project?.organizationId === undefined
            || projectRow(team)?.organizationId === where.project.organizationId)
          && (where?.systemManaged === undefined || (team.systemManaged ?? false) === where.systemManaged))
        if (!found) return null
        if (select?.project) {
          return { ...found, project: selectedProject(projectRow(found), select.project) }
        }
        return found
      },
      findUnique: async ({ where, select }: { where: Row; select?: Row }) => {
        record('team.findUnique')
        const found = teams.find((team) =>
          (where.id !== undefined && team.id === where.id)
          || (where.externalTeamId !== undefined
            && team.externalTeamId === where.externalTeamId))
        if (!found) return null
        if (select?.project) {
          const project = projects.find((p) => p.id === found.projectId) ?? null
          return { ...found, project: selectedProject(project, select.project) }
        }
        return found
      },
      // `deriveUoaTeamDirectoryFromTeams` narrows to the teams this user
      // belongs to that carry both external ids, and reads
      // `project.organization.name` off each. Returning every seeded team flat
      // both widened the directory and threw on the first mapped row.
      findMany: async ({ where, select }: { where?: Row; select?: Row } = {}) => {
        record('team.findMany')
        const matches = teams.filter((team) => {
          const notNull = (spec: unknown, value: unknown): boolean =>
            typeof spec === 'object' && spec !== null && 'not' in (spec as Row)
              ? (spec as Row).not === null ? value != null : true
              : spec === undefined || spec === value
          const memberOf = (where?.members as Row | undefined)?.some as Row | undefined
          const memberUser = typeof memberOf?.userId === 'string'
            ? users.find((user) => user.id === memberOf.userId)
            : undefined
          const localSeedMembership = Boolean(memberOf)
            && typeof memberUser?.uoaSub !== 'string'
            && team.externalOrgId == null
            && team.externalTeamId == null
            && teamMembers.length === 0
          // Organisation-wide teams are asked for by flag; none is seeded
          // unless a row carries it.
          return (where?.organizationWide === undefined
              || (team.organizationWide ?? false) === where.organizationWide)
            && notNull(where?.externalOrgId, team.externalOrgId)
            && notNull(where?.externalTeamId, team.externalTeamId)
            && (memberOf?.userId === undefined
              || teamMembers.some((member) =>
                member.teamId === team.id && member.userId === memberOf.userId)
              // Only a genuinely local fixture may use its implicit legacy
              // membership setup; bound UOA fixtures stay empty without rows.
              || localSeedMembership)
        })
        if (!select?.project) return matches
        return matches.map((team) => ({
          ...team,
          project: selectedProject(projects.find((p) => p.id === team.projectId), select.project),
        }))
      },
    },
    channel: {
      create: async ({ data }: { data: Row }) => {
        record('channel.create')
        const row = { id: randomUUID(), ...data }
        channels.push(row)
        return row
      },
      count: async ({ where }: { where?: Row }) => (record('channel.count'),
        channels.filter((channel) => channel.projectId === where?.projectId).length),
      // The organisation's default shared channels, seeded with its root.
      createMany: async ({ data }: { data: Row[] }) => {
        record('channel.createMany')
        channels.push(...data.map((row) => ({ id: randomUUID(), ...row })))
        return { count: data.length }
      },
      findFirst: async ({ where }: { where?: Row }) => {
        record('channel.findFirst')
        return channels.find((channel) =>
          (where?.teamId === undefined || channel.teamId === where.teamId)
          && (where?.visibility === undefined || channel.visibility === where.visibility)) ?? null
      },
      upsert: async ({ where, create }: { where: Row; create: Row }) => {
        record('channel.upsert')
        const existing = channels.find((channel) => channel.dmKey === where.dmKey)
        if (existing) return existing
        const row = { id: randomUUID(), ...create }
        channels.push(row)
        return row
      },
    },
    agent: {
      findFirst: async () => (record('agent.findFirst'), null),
      // The PA bootstrap legitimately creates the org's assistant agent on a
      // successful login — it is team plumbing, not an identity write.
      create: async ({ data, select }: { data: Row; select?: Row }) => (
        record('agent.create'),
        select ? { id: randomUUID() } : { id: randomUUID(), ...data }
      ),
      findUniqueOrThrow: async () => (
        record('agent.findUniqueOrThrow'),
        { id: randomUUID(), toolPolicy: null }
      ),
      update: async () => (record('agent.update'), { id: randomUUID() }),
    },
    thread: {
      create: async ({ data }: { data: Row }) => (
        record('thread.create'),
        { id: randomUUID(), ...data }
      ),
      findFirst: async () => (record('thread.findFirst'), null),
      upsert: async ({ create }: { create: Row }) => (
        record('thread.upsert'),
        { id: randomUUID(), ...create }
      ),
    },
    agentBinding: {
      createMany: async ({
        data,
        skipDuplicates,
      }: {
        data: Row[]
        skipDuplicates?: boolean
      }) => {
        record('agentBinding.createMany')
        let count = 0
        for (const binding of data) {
          const principalUserId = binding.principalUserId ?? null
          const duplicate = agentBindings.some((row) =>
            row.agentId === binding.agentId
            && row.channelId === binding.channelId
            && (row.principalUserId ?? null) === principalUserId)
          if (duplicate) {
            if (skipDuplicates) continue
            throw new Error('agent binding pair must be unique')
          }
          agentBindings.push({ ...binding })
          count += 1
        }
        return { count }
      },
    },
    productAccountLink: makeFakeProductAccountLink(productAccountLinks, input.onRecoveryLinkClaim, record),
    pushRegistrationGeneration: {
      upsert: async () => (record('pushRegistrationGeneration.upsert'), { value: 1n }),
    },
    attachment: { findMany: async () => (record('attachment.findMany'), []) },
    // First-login provisioning reconciles the Personal Assistant's default
    // protected MCP grants (`personal-assistant-default-tool-grants.ts`), which
    // reads both of these. A cast fake is unityped, so omitting them surfaced
    // as `undefined.findMany` inside login's catch — a 401 EXTERNAL_AUTH_FAILED
    // that never named the real shape mismatch.
    toolRegistryEntry: {
      findMany: async ({ where }: { where?: Row } = {}) => {
        record('toolRegistryEntry.findMany')
        // Honour the WHERE beside the SELECT: this deployment seeds no
        // protected MCP entries, so the reconcile finds nothing to grant.
        return toolRegistryEntryRows.filter((row) =>
          (where?.handlerKind === undefined || row.handlerKind === where.handlerKind))
      },
    },
    toolGrant: {
      create: async ({ data }: { data: Row }) => {
        record('toolGrant.create')
        toolGrantRows.push(data)
        return data
      },
      findMany: async ({ where }: { where?: Row } = {}) => {
        record('toolGrant.findMany')
        return toolGrantRows.filter((row) =>
          (where?.agentId === undefined || row.agentId === where.agentId)
          && (where?.roleId === undefined || row.roleId === where.roleId))
      },
    },
  }

  return prisma
}
