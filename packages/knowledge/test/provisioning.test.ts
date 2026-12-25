import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { listNativeLatestPages } from '../src/native-latest-pages.js'
import type { SpaceViewer } from '../src/access.js'
import {
  ensureAgentDocsSpace,
  ensureMyDocsSpace,
  ensureProjectDocumentsSpace,
  resolveAgentDocumentProjectId,
} from '../src/provisioning.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const createAgentHomeFixture = async (prisma: PrismaClient, suffix: string) => {
  const organization = await prisma.organization.create({
    data: { name: `agent-doc-provision-${suffix}` },
  })
  const project = await prisma.project.create({
    data: { name: `agent-doc-provision-project-${suffix}`, organizationId: organization.id },
  })
  const agent = await prisma.agent.create({
    data: {
      name: `Documents agent ${suffix}`,
      organizationId: organization.id,
      role: 'researcher',
    },
  })
  return { agent, organization, project }
}

dbTest('ensureAgentDocsSpace serializes concurrent provisioning into one valid home', async (t) => {
  const prisma = new PrismaClient()
  const { agent, organization, project } = await createAgentHomeFixture(prisma, randomUUID())
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })

  const input = {
    agentId: agent.id,
    agentName: agent.name,
    organizationId: organization.id,
    projectId: project.id,
  }
  const [first, second] = await Promise.all([
    ensureAgentDocsSpace(prisma, input),
    ensureAgentDocsSpace(prisma, input),
  ])

  assert.equal(first.spaceId, second.spaceId)
  assert.deepEqual([first.created, second.created].sort(), [false, true])

  const homes = await prisma.knowledgeSpace.findMany({
    where: { organizationId: organization.id, ownerAgentId: agent.id, deletedAt: null },
    select: {
      id: true,
      metadata: true,
      ownerAgentId: true,
      privateToAgentId: true,
      visibility: true,
    },
  })
  assert.equal(homes.length, 1, 'the advisory lock must prevent duplicate homes')
  assert.deepEqual(homes[0], {
    id: first.spaceId,
    metadata: { agentDocs: true },
    ownerAgentId: agent.id,
    privateToAgentId: null,
    visibility: 'private',
  })
})

dbTest('agent home readers use the current agent name while retaining documents and team boundaries', async (t) => {
  const prisma = new PrismaClient()
  const { agent, organization, project } = await createAgentHomeFixture(prisma, randomUUID())
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const team = await prisma.team.create({ data: { name: 'Sales', projectId: project.id } })
  await prisma.agent.update({ where: { id: agent.id }, data: { teamId: team.id } })
  const { spaceId } = await ensureAgentDocsSpace(prisma, {
    agentId: agent.id, agentName: agent.name, organizationId: organization.id, projectId: project.id,
  })
  const provider = createNativeKnowledgeProvider(prisma)
  const original = await provider.getSpace(organization.id, spaceId)
  const page = await provider.createPage({
    authorId: agent.id, authorType: 'agent', body: '# Research workflow', createdBy: agent.id,
    organizationId: organization.id, projectId: project.id, spaceId, title: 'Workflow',
  })
  const viewer: SpaceViewer = {
    agent: { id: agent.id, parentAgentId: null, orgBound: false, channelIds: new Set(),
      teamIds: new Set([team.id]), projectIds: new Set([project.id]), memberSpaceIds: new Set() },
    baseEntitled: true, bypass: false, organizationRole: 'member', projectIds: new Set([project.id]),
    team: { agentIds: new Set([agent.id]), projectIds: new Set([project.id]), teamId: team.id },
    uoaMembershipVerified: false, userId: null, visibleAgentIds: new Set([agent.id]),
  }
  const nextName = 'The Sales Guy'
  await prisma.agent.update({ where: { id: agent.id }, data: { name: nextName } })
  const expectedName = `${nextName} — Documents`
  const renamed = await provider.getSpace(organization.id, spaceId)
  assert.deepEqual(renamed, { ...original, name: expectedName })
  assert.equal((await provider.listSpaces({ organizationId: organization.id, viewer })).data[0]?.name, expectedName)
  assert.equal((await provider.listRecentPages({ organizationId: organization.id,
    projectId: project.id, viewer }))[0]?.spaceName, expectedName)
  assert.equal((await listNativeLatestPages(prisma, { organizationId: organization.id,
    viewer })).data[0]?.home.spaceName, expectedName)
  assert.deepEqual(await provider.getPage(organization.id, page.id), page,
    'a rename preserves the existing document, versions and links')
  const otherTeamViewer = { ...viewer, team: { agentIds: new Set<string>(),
    projectIds: new Set<string>(), teamId: randomUUID() } }
  assert.deepEqual((await provider.listSpaces({ organizationId: organization.id,
    viewer: otherTeamViewer })).data, [])
  assert.deepEqual((await listNativeLatestPages(prisma, { organizationId: organization.id,
    viewer: otherTeamViewer })).data, [])
})

dbTest('ensureAgentDocsSpace refuses a system-managed agent', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({
    data: { name: `system-agent-doc-provision-${suffix}` },
  })
  const project = await prisma.project.create({
    data: { name: `system-agent-doc-project-${suffix}`, organizationId: organization.id },
  })
  const agent = await prisma.agent.create({
    data: {
      name: `Personal Assistant ${suffix}`,
      organizationId: organization.id,
      role: 'assistant',
      systemManaged: true,
    },
  })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })

  await assert.rejects(
    ensureAgentDocsSpace(prisma, {
      agentId: agent.id,
      agentName: agent.name,
      organizationId: organization.id,
      projectId: project.id,
    }),
    /system-managed/i,
  )
  assert.equal(
    await prisma.knowledgeSpace.count({
      where: { organizationId: organization.id, ownerAgentId: agent.id },
    }),
    0,
  )
})

dbTest('a projectless legacy agent uses the invisible organization root for its home', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({
    data: { name: `projectless-agent-doc-${suffix}` },
  })
  const ordinaryProject = await prisma.project.create({
    data: { name: `Visible project ${suffix}`, organizationId: organization.id },
  })
  const rootProject = await prisma.project.create({
    data: {
      channelRoot: true,
      name: `Invisible root ${suffix}`,
      organizationId: organization.id,
    },
  })
  const agent = await prisma.agent.create({
    data: { name: `Legacy agent ${suffix}`, organizationId: organization.id },
  })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })

  const projectId = await resolveAgentDocumentProjectId(prisma, {
    agentId: agent.id,
    organizationId: organization.id,
    preferredProjectId: null,
  })
  assert.equal(projectId, rootProject.id)
  assert.notEqual(projectId, ordinaryProject.id)

  const home = await ensureAgentDocsSpace(prisma, {
    agentId: agent.id,
    agentName: agent.name,
    organizationId: organization.id,
    projectId,
  })
  assert.equal(
    (await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: home.spaceId } })).projectId,
    rootProject.id,
  )
})

// ── Explicit and retained folders: the folder kind, end to end ──────────────
//
// A folder is `kind: 'folder'` and nothing else. The convention it replaced —
// `metadata.folder === true || childrenOf(page).length > 0` — is retired, so a
// writer that still used it would produce a page every kind-reading consumer
// calls a document. These cases run the real writer against Postgres because
// that is the only place the answer lives: `createPage` refuses content on a
// folder, forces `status: 'published'` and writes no version row, and a stub
// provider would assert nothing but its own return value.
//
// `finderIsFolder` is the Finder's predicate, verbatim. In the admin it is
// spelled `page.kind === 'folder'` at
// `admin/src/components/features/knowledge/finder/FinderFolderColumn.tsx`
// (`isFolder`), `FinderListView.tsx`, `DocumentsFinder.tsx` and
// `finder-sort.ts`. It cannot be imported across the package boundary, so it
// is restated here and must stay identical to those.
const finderIsFolder = (page: { kind: string }): boolean => page.kind === 'folder'

const createTaskFolderFixture = async (prisma: PrismaClient, suffix: string) => {
  const organization = await prisma.organization.create({
    data: { name: `task-folder-${suffix}` },
  })
  const user = await prisma.user.create({
    data: { displayName: 'Ticket owner', email: `task-folder-${suffix}@test.local` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `task-folder-project-${suffix}`, organizationId: organization.id },
  })
  const task = await prisma.task.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      title: 'Fix the boiler',
    },
  })
  const { spaceId } = await ensureProjectDocumentsSpace(prisma, {
    actorId: user.id,
    organizationId: organization.id,
    projectId: project.id,
  })
  const provider = createNativeKnowledgeProvider(prisma)
  const input = {
    actorId: user.id,
    authorType: 'user' as const,
    organizationId: organization.id,
    projectId: project.id,
    spaceId,
    task: { id: task.id, title: task.title },
  }
  return { input, organization, project, provider, spaceId, task, user }
}

const createExplicitTaskFolder = async (
  provider: ReturnType<typeof createNativeKnowledgeProvider>,
  input: Awaited<ReturnType<typeof createTaskFolderFixture>>['input'],
) => (await provider.createPage({
  organizationId: input.organizationId, projectId: input.projectId, spaceId: input.spaceId,
  authorId: input.actorId, createdBy: input.actorId, authorType: input.authorType,
  kind: 'folder', title: input.task.title ?? 'Ticket folder', taskId: input.task.id,
  metadata: { taskId: input.task.id },
})).id

dbTest('explicit ticket folders keep their kind and binding', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const email = `task-folder-${suffix}@test.local`
  const { input, organization, provider } = await createTaskFolderFixture(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { email } })
    await prisma.$disconnect()
  })

  const folderId = await createExplicitTaskFolder(provider, input)
  const folder = await prisma.knowledgePage.findFirstOrThrow({
    where: { id: folderId },
    select: {
      kind: true,
      metadata: true,
      publishedVersionId: true,
      status: true,
      taskId: true,
      title: true,
      _count: { select: { versions: true } },
    },
  })

  // The predicate first: this is the split-brain the kind exists to prevent,
  // and it is the assertion that must fail if a writer regresses.
  assert.ok(finderIsFolder(folder), "the Finder's own predicate must see a folder")
  assert.equal(folder.kind, 'folder')
  assert.equal(folder.title, 'Fix the boiler')
  // The flag is gone, the ticket binding is not: `metadata.taskId` is what
  // makes the idempotent lookup exact and the column is what the ticket's
  // document list is keyed by.
  assert.deepEqual(folder.metadata, { taskId: input.task.id })
  assert.equal(folder.taskId, input.task.id)
  // No version, never a draft, nothing to publish.
  assert.equal(folder._count.versions, 0)
  assert.equal(folder.status, 'published')
  assert.equal(folder.publishedVersionId, null)
})

dbTest('a folder refuses content and refuses to be published', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const email = `task-folder-${suffix}@test.local`
  const { input, organization, provider } = await createTaskFolderFixture(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { email } })
    await prisma.$disconnect()
  })

  const folderId = await createExplicitTaskFolder(provider, input)

  // `publishPage` throws rather than returning null, so a caller that maps
  // null to 404 now answers 409. The API's publish route catches it through
  // `sendKnowledgeMutationError`; this pins the thrown shape that relies on.
  await assert.rejects(
    provider.publishPage({ organizationId: organization.id, pageId: folderId }),
    /nothing to publish/i,
  )

  await assert.rejects(
    provider.createPage({
      authorId: input.actorId,
      authorType: 'user',
      body: '<p>Folders have no body.</p>',
      createdBy: input.actorId,
      kind: 'folder',
      organizationId: organization.id,
      projectId: input.projectId,
      spaceId: input.spaceId,
      title: 'Not allowed',
    }),
    /cannot carry content/i,
  )
})

dbTest('a page may be filed only under a folder', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const email = `task-folder-${suffix}@test.local`
  const { input, organization, project, provider, spaceId, user } =
    await createTaskFolderFixture(prisma, suffix)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { email } })
    await prisma.$disconnect()
  })

  const scope = {
    authorId: user.id,
    authorType: 'user' as const,
    createdBy: user.id,
    organizationId: organization.id,
    projectId: project.id,
    spaceId,
  }
  const folderId = await createExplicitTaskFolder(provider, input)
  const document = await provider.createPage({ ...scope, body: '<p>Body</p>', title: 'Parent doc' })
  const attachment = await prisma.attachment.create({
    data: {
      filename: 'contract.pdf',
      kind: 'file',
      mime: 'application/pdf',
      organizationId: organization.id,
      sizeBytes: 12n,
      storageKey: `test/${randomUUID()}`,
      uploaderId: user.id,
    },
  })
  const fileNode = await provider.createPage({
    ...scope,
    attachmentId: attachment.id,
    kind: 'file',
    title: 'contract.pdf',
  })
  const subject = await provider.createPage({ ...scope, body: '<p>Move me</p>', title: 'Subject' })

  const intoFolder = await provider.movePage({
    organizationId: organization.id,
    pageId: subject.id,
    parentPageId: folderId,
    position: 0,
  })
  assert.equal(intoFolder?.parentPageId, folderId)

  // Documents and files are both leaves.
  const intoDocument = await provider.movePage({
    organizationId: organization.id,
    pageId: subject.id,
    parentPageId: document.id,
    position: 0,
  })
  assert.equal(intoDocument, null)

  // A file node is a blob. `movePage` refuses by returning null — the same
  // value it returns for "no such page" — which is why `kb_file` reads the
  // target's kind itself and names the reason.
  const intoFile = await provider.movePage({
    organizationId: organization.id,
    pageId: subject.id,
    parentPageId: fileNode.id,
    position: 0,
  })
  assert.equal(intoFile, null)
  const unmoved = await provider.getPage(organization.id, subject.id)
  assert.equal(unmoved?.parentPageId, folderId, 'a refused move must change nothing')
})

dbTest('ensureMyDocsSpace and createPage persist the owning team on My Documents spaces and pages', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `my-docs-team-${suffix}` } })
  const user = await prisma.user.create({
    data: { email: `my-docs-${suffix}@example.test`, displayName: 'My Docs Owner' },
  })
  const project = await prisma.project.create({
    data: { name: `my-docs-project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: 'FullSend', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })

  const { spaceId } = await ensureMyDocsSpace(prisma, {
    organizationId: organization.id,
    projectId: project.id,
    teamId: team.id,
    userId: user.id,
  })
  const space = await prisma.knowledgeSpace.findUniqueOrThrow({
    where: { id: spaceId },
    select: { teamId: true },
  })
  assert.equal(space.teamId, team.id)

  // Simulate an already-provisioned legacy My Documents space whose space.teamId is null.
  await prisma.knowledgeSpace.update({ where: { id: spaceId }, data: { teamId: null } })
  const provider = createNativeKnowledgeProvider(prisma)
  const created = await provider.createPage({
    authorId: user.id,
    authorType: 'user',
    body: '<p>Notes</p>',
    createdBy: user.id,
    organizationId: organization.id,
    projectId: project.id,
    spaceId,
    title: 'Personal note',
  })
  assert.equal(created.teamId, team.id)
})
