import { Prisma, type PrismaClient } from '@prisma/client'
import { isTeamGuest, knowledgeSpaceInTeamWhere, projectOwningTeamId, teamContentProjectWhere } from '@nessie/db'
import { recordKnowledgeChange } from './change-journal.js'
import { ProjectDocumentsUnavailableError } from './errors.js'

const MY_DOCS_SPACE_NAME = 'My Docs'
const PROJECT_DOCS_SPACE_NAME = 'Project Documents'

export type EnsureSpaceResult = {
  spaceId: string
  // True only when this call actually inserted the space row â€” false when an
  // existing space was found. Callers use this to gate one-time side effects
  // (e.g. the kb.space.created audit event) so a repeat "ensure" call (the
  // idempotent case) never re-emits them.
  created: boolean
}

/**
 * The project column on a Knowledge space is a storage envelope, not the
 * audience of an agent-owned home. Prefer the home that already exists, then
 * the agent's creation project. Older organisation-level agents can predate
 * that field, so file them under the invisible shared-channel root (or the
 * oldest live project on a pre-root test/legacy tenant) without treating the
 * caller's ambient project as authority.
 */
export const resolveAgentDocumentProjectId = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    agentId: string
    organizationId: string
    preferredProjectId?: string | null
  },
): Promise<string> => {
  const existingHome = await prisma.knowledgeSpace.findFirst({
    where: {
      deletedAt: null,
      organizationId: input.organizationId,
      ownerAgentId: input.agentId,
    },
    select: { projectId: true },
  })
  if (existingHome) return existingHome.projectId

  if (input.preferredProjectId) {
    const preferred = await prisma.project.findFirst({
      where: {
        deletedAt: null,
        id: input.preferredProjectId,
        organizationId: input.organizationId,
      },
      select: { id: true },
    })
    if (preferred) return preferred.id
  }

  const fallback = await prisma.project.findFirst({
    where: {
      deletedAt: null,
      organizationId: input.organizationId,
    },
    orderBy: [{ channelRoot: 'desc' }, { createdAt: 'asc' }],
    select: { id: true },
  })
  if (!fallback) {
    throw new Error('Agent documents require an organization storage project')
  }
  return fallback.id
}

// Ensures the caller's personal "My Docs" knowledge space exists, returning
// its id. Guarded by a Postgres advisory xact lock keyed on (userId,
// 'my_docs') â€” mirrors the ensure*-pattern in personal-assistant.ts â€” so two
// concurrent calls (e.g. a double-click) can never race into two personal
// spaces for the same user.
//
// The existence check and the insert both run against the same locked `tx`,
// not the KnowledgeProvider's `createSpace` (which always writes through the
// provider's own PrismaClient, not the caller's transaction client) â€” calling
// through the provider here would let a second racer's check run against a
// connection that hasn't seen the first racer's still-uncommitted insert,
// which defeats the lock. The insert below intentionally mirrors the shape
// `provider.createSpace` would have produced for these inputs (no members).
//
// My Docs is per team, like every other document (docs/standards/team-model.md):
// the lookup only finds the one in `teamId`, and `projectId` â€” the caller's
// session project â€” must be a project of that team.
export const ensureMyDocsSpace = async (
  prisma: PrismaClient,
  input: { organizationId: string; projectId: string; teamId: string; userId: string;
    consumeAuthority?: (tx: Prisma.TransactionClient) => Promise<void> },
): Promise<EnsureSpaceResult> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(
        hashtext(${input.userId}),
        hashtext('my_docs')
      )
    `)

    const existing = await tx.knowledgeSpace.findFirst({
      where: {
        organizationId: input.organizationId,
        userId: input.userId,
        visibility: 'private',
        deletedAt: null,
        metadata: { path: ['personal'], equals: true },
        ...knowledgeSpaceInTeamWhere(input.teamId, input.userId),
      },
      select: { id: true },
    })
    if (existing) return { spaceId: existing.id, created: false }

    // The session project is the person's oldest membership, which can be in
    // another team; file the new space under a project of this one instead.
    const teamProjects = await tx.project.findMany({
      where: {
        deletedAt: null,
        organizationId: input.organizationId,
        ...teamContentProjectWhere(input.teamId, input.userId),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    })
    let projectId = teamProjects.find((project) => project.id === input.projectId)?.id
      ?? teamProjects[0]?.id
    if (!projectId && await isTeamGuest(tx, input)) {
      // My Docs is private to this person. The team project is only its storage location.
      const home = await tx.project.findFirst({
        where: { organizationId: input.organizationId, deletedAt: null, archivedAt: null,
          ...teamContentProjectWhere(input.teamId, null) },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      })
      projectId = home?.id
    }
    if (!projectId) throw new Error('My Documents require a project in the selected team')

    await input.consumeAuthority?.(tx)
    const space = await tx.knowledgeSpace.create({
      data: {
        name: MY_DOCS_SPACE_NAME,
        organizationId: input.organizationId,
        projectId,
        teamId: input.teamId,
        userId: input.userId,
        visibility: 'private',
        metadata: { personal: true },
        createdBy: input.userId,
      },
      select: { id: true },
    })
    await recordKnowledgeChange(tx, {
      organizationId: input.organizationId, spaceId: space.id, kind: 'space_updated',
      actor: { type: 'user', id: input.userId },
    })
    return { spaceId: space.id, created: true }
  })

// Ensures the project's shared "Project Documents" knowledge space exists â€”
// the space every ticket-bound document/folder is filed under. Same
// same-transaction advisory-lock reasoning as ensureMyDocsSpace, keyed on
// (projectId, 'project_docs') so two tickets provisioned concurrently in the
// same project never create two "Project Documents" spaces.
type ProjectDocumentsSpaceInput = {
  organizationId: string; projectId: string; actorId: string
  consumeAuthority?: (tx: Prisma.TransactionClient) => Promise<void>
  /** The name a new space is given; an existing space keeps its own. */
  name?: string
}

export const ensureProjectDocumentsSpaceInTransaction = async (
  tx: Prisma.TransactionClient,
  input: ProjectDocumentsSpaceInput,
): Promise<EnsureSpaceResult> => {
  // Match archive's project-before-folder lock order. A first-time reader
  // must finish provisioning before an archive freezes the namespace.
  const [project] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM projects WHERE id = ${input.projectId}::uuid
      AND organization_id = ${input.organizationId}::uuid AND deleted_at IS NULL FOR SHARE
  `
  if (!project) throw new ProjectDocumentsUnavailableError()
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(
      hashtext(${input.projectId}),
      hashtext('project_docs')
    )
  `)

  const existing = await tx.knowledgeSpace.findFirst({
    where: {
      organizationId: input.organizationId,
      projectId: input.projectId,
      visibility: 'project',
      deletedAt: null,
      metadata: { path: ['projectDocuments'], equals: true },
    },
    select: { id: true },
  })
  if (existing) return { spaceId: existing.id, created: false }

  await input.consumeAuthority?.(tx)
  const teamId = await projectOwningTeamId(tx, input.projectId)
  const space = await tx.knowledgeSpace.create({
    data: {
      name: input.name ?? PROJECT_DOCS_SPACE_NAME,
      organizationId: input.organizationId,
      projectId: input.projectId,
      teamId,
      visibility: 'project',
      metadata: { projectDocuments: true },
      createdBy: input.actorId,
    },
    select: { id: true },
  })
  await recordKnowledgeChange(tx, {
    organizationId: input.organizationId, spaceId: space.id, kind: 'space_updated',
    actor: { type: 'user', id: input.actorId },
  })
  return { spaceId: space.id, created: true }
}

export const ensureProjectDocumentsSpace = (
  prisma: PrismaClient,
  input: ProjectDocumentsSpaceInput,
): Promise<EnsureSpaceResult> =>
  prisma.$transaction((tx) => ensureProjectDocumentsSpaceInTransaction(tx, input))

/**
 * Ensures a non-system agent's private documents home exists. The personal
 * assistant is system-managed: its authored documents belong to the person
 * and go in that person's My Docs, never in a singleton agent home.
 */
export const ensureAgentDocsSpace = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    projectId: string
    agentId: string
    agentName: string
  },
): Promise<EnsureSpaceResult> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(
        hashtext(${input.agentId}),
        hashtext('agent_docs')
      )
    `)

    const [agent, project] = await Promise.all([
      tx.agent.findFirst({
        where: { id: input.agentId, organizationId: input.organizationId, deletedAt: null },
        select: { systemManaged: true, teamId: true },
      }),
      tx.project.findFirst({
        where: { id: input.projectId, organizationId: input.organizationId },
        select: { id: true },
      }),
    ])
    if (!agent || agent.systemManaged) {
      throw new Error('Agent documents are unavailable for a system-managed or unknown agent')
    }
    if (!project) throw new Error('Agent document project is outside its organization')

    const existing = await tx.knowledgeSpace.findFirst({
      where: {
        organizationId: input.organizationId,
        ownerAgentId: input.agentId,
        deletedAt: null,
      },
      select: { id: true },
    })
    if (existing) return { spaceId: existing.id, created: false }

    const space = await tx.knowledgeSpace.create({
      data: {
        name: `${input.agentName} â€” Documents`,
        organizationId: input.organizationId,
        projectId: input.projectId,
        // ownerAgentId derives the human audience. privateToAgentId is a
        // separate machine-only restriction and would prevent an entitled
        // human, subtask child, or explicitly granted agent from using this home.
        ownerAgentId: input.agentId,
        teamId: agent.teamId,
        visibility: 'private',
        metadata: { agentDocs: true },
        createdBy: input.agentId,
      },
      select: { id: true },
    })
    await recordKnowledgeChange(tx, {
      organizationId: input.organizationId, spaceId: space.id, kind: 'space_updated',
      actor: { type: 'agent', id: input.agentId },
    })
    return { spaceId: space.id, created: true }
  })
