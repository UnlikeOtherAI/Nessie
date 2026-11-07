import { Prisma, type PrismaClient } from '@prisma/client'
import { knowledgeSpaceInTeamWhere, teamContentProjectWhere } from '@nessie/db'
import { recordKnowledgeChange } from './change-journal.js'
import type { KnowledgeAuthorType, KnowledgeProvider } from './types.js'

const MY_DOCS_SPACE_NAME = 'My Docs'
const PROJECT_DOCS_SPACE_NAME = 'Project Documents'

export type EnsureSpaceResult = {
  spaceId: string
  // True only when this call actually inserted the space row — false when an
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
// 'my_docs') — mirrors the ensure*-pattern in personal-assistant.ts — so two
// concurrent calls (e.g. a double-click) can never race into two personal
// spaces for the same user.
//
// The existence check and the insert both run against the same locked `tx`,
// not the KnowledgeProvider's `createSpace` (which always writes through the
// provider's own PrismaClient, not the caller's transaction client) — calling
// through the provider here would let a second racer's check run against a
// connection that hasn't seen the first racer's still-uncommitted insert,
// which defeats the lock. The insert below intentionally mirrors the shape
// `provider.createSpace` would have produced for these inputs (no members).
//
// My Docs is per team, like every other document (docs/standards/team-model.md):
// the lookup only finds the one in `teamId`, and `projectId` — the caller's
// session project — must be a project of that team.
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
        ...knowledgeSpaceInTeamWhere(input.teamId),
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
        ...teamContentProjectWhere(input.teamId),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    })
    const projectId = teamProjects.find((project) => project.id === input.projectId)?.id
      ?? teamProjects[0]?.id
    if (!projectId) throw new Error('My Documents require a project in the selected team')

    await input.consumeAuthority?.(tx)
    const space = await tx.knowledgeSpace.create({
      data: {
        name: MY_DOCS_SPACE_NAME,
        organizationId: input.organizationId,
        projectId,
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

// Ensures the project's shared "Project Documents" knowledge space exists —
// the space every ticket-bound document/folder is filed under. Same
// same-transaction advisory-lock reasoning as ensureMyDocsSpace, keyed on
// (projectId, 'project_docs') so two tickets provisioned concurrently in the
// same project never create two "Project Documents" spaces.
type ProjectDocumentsSpaceInput = {
  organizationId: string; projectId: string; actorId: string
  consumeAuthority?: (tx: Prisma.TransactionClient) => Promise<void>
}

export const ensureProjectDocumentsSpaceInTransaction = async (
  tx: Prisma.TransactionClient,
  input: ProjectDocumentsSpaceInput,
): Promise<EnsureSpaceResult> => {
  // Match archive's project-before-folder lock order. A first-time reader
  // must finish provisioning before an archive freezes the namespace.
  await tx.$executeRaw(Prisma.sql`SELECT id FROM projects WHERE id = ${input.projectId}::uuid FOR SHARE`)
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
  const space = await tx.knowledgeSpace.create({
    data: {
      name: PROJECT_DOCS_SPACE_NAME,
      organizationId: input.organizationId,
      projectId: input.projectId,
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
        where: { id: input.agentId, organizationId: input.organizationId },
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
        name: `${input.agentName} — Documents`,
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

export type TaskFolderTask = {
  id: string
  title: string | null
}

// Ensures a ticket has a document folder inside `spaceId` (the project's
// "Project Documents" space) and returns its page id — every ticket-bound
// document/file is created as a child of this folder. Idempotent: a folder is
// identified by (kind: 'folder', metadata.taskId).
//
// `kind: 'folder'` is the whole answer to "is this a folder". The old
// convention — a `document` page carrying `metadata.folder: true`, or merely a
// document that has children — is retired: a writer that still set it would
// produce a folder every reader of the kind renders as a document, which is
// the split-brain the kind exists to prevent. The backfill migration converted
// every flagged row, so this lookup needs no legacy arm; there are no flagged
// `document` rows left to find.
//
// `metadata.taskId` stays, and it is what makes the lookup exact: the `taskId`
// *column* is set on every document filed inside the folder too, so a lookup
// on the column alone would match the folder's own contents. The column stays
// on the folder as well, because the ticket's document list is keyed by it.
//
// No advisory lock here (unlike the two space-ensure functions above) — a
// duplicate folder is a cosmetic annoyance, not a data-integrity problem, and
// the spec for this helper does not call for one.
export const ensureTaskFolder = async (
  prisma: PrismaClient,
  provider: KnowledgeProvider,
  input: {
    organizationId: string
    projectId: string
    spaceId: string
    task: TaskFolderTask
    actorId: string
    authorType: KnowledgeAuthorType
  },
): Promise<string> => {
  const existing = await prisma.knowledgePage.findFirst({
    where: {
      organizationId: input.organizationId,
      spaceId: input.spaceId,
      kind: 'folder',
      deletedAt: null,
      metadata: { path: ['taskId'], equals: input.task.id },
    },
    select: { id: true },
  })
  if (existing) return existing.id

  const created = await provider.createPage({
    organizationId: input.organizationId,
    projectId: input.projectId,
    spaceId: input.spaceId,
    // No body, no attachment: `createPage` refuses content on a folder rather
    // than swallowing it, and this helper has never had any to pass.
    kind: 'folder',
    title: input.task.title?.trim() || `Task ${input.task.id}`,
    metadata: { taskId: input.task.id },
    taskId: input.task.id,
    authorId: input.actorId,
    authorType: input.authorType,
    createdBy: input.actorId,
  })
  return created.id
}
