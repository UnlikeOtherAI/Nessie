import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  createNativeKnowledgeProvider,
  getKnowledgePageInfo,
  knowledgeExtractJobKey,
  loadSpaceViewer,
} from '@nessie/knowledge'
import { KNOWLEDGE_EXTRACT_TOPIC } from '@nessie/schemas'
import type { AuthorizedActionContext, KnowledgeItemInfo } from '@nessie/schemas'

import { registerKnowledgeFinderRoutes } from '../src/routes/knowledge-finder.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

/**
 * Get Info's size is the whole subtree's, joined through each page's current
 * version to its attachment's `sizeBytes` — a BigInt that crosses the wire as a
 * decimal string. Only a real database can prove the recursive walk, the
 * version choice and the BigInt handling; a stub would just echo a number back.
 *
 * Contract: docs/plans/2026-09-16-documents-finder-ui/data-and-api.md §5.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const SPACE_LEDGER_BYTES = 9999n
const DOCUMENT_BODY = '<p>Payment terms</p>'

dbTest('Get Info adds up everything inside, and refuses a stranger', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const emails = [
    `kb-info-alice-${suffix}@test.local`,
    `kb-info-carol-${suffix}@test.local`,
    `kb-info-bob-${suffix}@test.local`,
  ]
  let organizationId: string | null = null
  let exhaustedJobKey: string | null = null
  t.after(async () => {
    if (exhaustedJobKey) await prisma.queueJob.deleteMany({ where: { idempotencyKey: exhaustedJobKey } })
    if (organizationId) await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { email: { in: emails } } })
    await prisma.$disconnect()
  })

  const organization = await prisma.organization.create({ data: { name: `kb-info-${suffix}` } })
  organizationId = organization.id
  const [alice, carol, bob] = await Promise.all(emails.map((email, index) =>
    prisma.user.create({ data: { email, displayName: ['Alice', 'Carol', 'Bob'][index]! } })))
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, userId: alice.id, role: 'member' },
      { organizationId: organization.id, userId: carol.id, role: 'member' },
      { organizationId: organization.id, userId: bob.id, role: 'member' },
    ],
  })
  const project = await prisma.project.create({
    data: { name: `kb-info-project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: `kb-info-team-${suffix}`, projectId: project.id } })
  await prisma.projectMember.create({
    data: { projectId: project.id, userId: alice.id, role: 'owner' },
  })
  await prisma.projectMember.create({
    data: { projectId: project.id, userId: bob.id, role: 'member' },
  })
  await seedDefaultPolicies(prisma, organization.id, alice.id)
  const space = await prisma.knowledgeSpace.create({
    data: {
      createdBy: alice.id,
      name: 'Team folder',
      organizationId: organization.id,
      projectId: project.id,
      visibility: 'project',
    },
  })

  const provider = createNativeKnowledgeProvider(prisma)
  const scope = {
    authorId: alice.id,
    authorType: 'user' as const,
    createdBy: alice.id,
    organizationId: organization.id,
    projectId: project.id,
    spaceId: space.id,
  }
  const storeAttachment = (sizeBytes: bigint) => prisma.attachment.create({
    data: {
      organizationId: organization.id,
      uploaderId: alice.id,
      kind: 'file',
      mime: 'application/pdf',
      filename: 'contract.pdf',
      sizeBytes,
      storageKey: `test/${randomUUID()}`,
    },
  })

  const folder = await provider.createPage({ ...scope, kind: 'folder', title: 'Contracts' })
  await provider.createPage({
    ...scope,
    parentPageId: folder.id,
    body: DOCUMENT_BODY,
    title: 'Terms',
  })
  const firstBlob = await storeAttachment(400n)
  const file = await provider.createPage({
    ...scope,
    parentPageId: folder.id,
    kind: 'file',
    attachmentId: firstBlob.id,
    title: 'contract.pdf',
  })
  await provider.publishPage({ organizationId: organization.id, actorUserId: alice.id, pageId: file.id,
    expectedVersionId: file.latestVersion!.id })
  // A second version: the current one is what "Size" counts, the older one is
  // still on disk and is what `retainedVersions` names.
  const secondBlob = await storeAttachment(1234n)
  const second = await provider.addFileVersion({
    organizationId: organization.id,
    pageId: file.id,
    attachmentId: secondBlob.id,
    authorId: alice.id,
    authorType: 'user',
  })
  assert.ok(second)
  await provider.publishPage({ organizationId: organization.id, actorUserId: alice.id, pageId: file.id,
    expectedVersionId: second.id, expectedDraftRevision: second.draftRevision })

  const app = Fastify({ logger: false })
  const contextFor = (userId: string): AuthorizedActionContext => ({
    actionContext: { requestId: `kb-info-${userId}` },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
  }) as AuthorizedActionContext
  const actors = new Map([
    ['alice', contextFor(alice.id)], ['carol', contextFor(carol.id)], ['bob', contextFor(bob.id)],
  ])
  registerKnowledgeFinderRoutes(app, {
    prisma,
    knowledgeProvider: provider,
    fileService: { usageForScope: async () => SPACE_LEDGER_BYTES },
    isProjectAccessibleToActor: async () => true,
    requireActorContext: (request: { headers: Record<string, unknown> }) => {
      const actor = request.headers['x-kb-info-actor']
      return typeof actor === 'string' ? actors.get(actor) : undefined
    },
  } as unknown as Parameters<typeof registerKnowledgeFinderRoutes>[1])

  const infoAs = (actor: string, url: string) => app.inject({
    method: 'GET',
    url,
    headers: { 'x-kb-info-actor': actor },
  })

  const folderResponse = await infoAs('alice', `/api/v1/knowledge/pages/${folder.id}/info`)
  assert.equal(folderResponse.statusCode, 200, folderResponse.body)
  const folderInfo = (folderResponse.json() as { data: KnowledgeItemInfo }).data
  assert.equal(folderInfo.target, 'page')
  assert.equal(folderInfo.kind, 'folder')
  // The document's body plus the file's *current* version. A BigInt as a string.
  assert.equal(folderInfo.sizeBytes, String(DOCUMENT_BODY.length + 1234))
  // On disk keeps the superseded version too.
  assert.equal(folderInfo.storageBytes, String(DOCUMENT_BODY.length + 1234 + 400))
  assert.equal(folderInfo.retainedVersions, 1)
  // Spreadsheets are counted in their own right — Get Info says "1 document,
  // 1 file" of a folder holding neither a folder nor a workbook.
  assert.deepEqual(folderInfo.counts, { folders: 0, documents: 1, files: 1, spreadsheets: 0 })
  assert.equal(folderInfo.truncated, false)
  assert.equal(folderInfo.home.spaceId, space.id)
  assert.equal(folderInfo.home.rootKind, 'shared')
  assert.deepEqual(folderInfo.home.parentPath, [])
  assert.equal(folderInfo.access.mode, 'space')
  assert.equal(folderInfo.mime, null)

  const fileResponse = await infoAs('alice', `/api/v1/knowledge/pages/${file.id}/info`)
  assert.equal(fileResponse.statusCode, 200, fileResponse.body)
  const fileInfo = (fileResponse.json() as { data: KnowledgeItemInfo }).data
  assert.equal(fileInfo.sizeBytes, '1234')
  assert.equal(fileInfo.mime, 'application/pdf')
  assert.deepEqual(fileInfo.counts, { folders: 0, documents: 0, files: 0, spreadsheets: 0 })

  // The triple counts a file whose indexing gave up as "not indexed"; the
  // item's own state is what says it failed. The upload route queues the read
  // of a file, and this test goes round it, so the exhausted job is written here.
  exhaustedJobKey = knowledgeExtractJobKey(file.id, second.id)
  await prisma.queueJob.create({
    data: {
      topic: KNOWLEDGE_EXTRACT_TOPIC,
      payload: { organizationId: organization.id },
      status: 'dead',
      idempotencyKey: exhaustedJobKey,
      attempt: 3,
    },
  })
  const failedResponse = await infoAs('alice', `/api/v1/knowledge/pages/${file.id}/info`)
  const failedInfo = (failedResponse.json() as { data: KnowledgeItemInfo }).data
  assert.deepEqual(failedInfo.ownIndexing, { state: 'failed', stage: 'extract' })
  assert.deepEqual(failedInfo.indexing, { indexed: 0, pending: 0, notIndexed: 1 })

  const spaceResponse = await infoAs('alice', `/api/v1/knowledge/spaces/${space.id}/info`)
  assert.equal(spaceResponse.statusCode, 200, spaceResponse.body)
  const spaceInfo = (spaceResponse.json() as { data: KnowledgeItemInfo }).data
  assert.equal(spaceInfo.target, 'space')
  assert.equal(spaceInfo.kind, 'space')
  assert.deepEqual(spaceInfo.ownIndexing, { state: 'not_applicable' })
  assert.equal(spaceInfo.canRetryIndexing, false)
  // For a space the ledger is the authority on what the quota charges.
  assert.equal(spaceInfo.storageBytes, SPACE_LEDGER_BYTES.toString())
  assert.deepEqual(spaceInfo.counts, { folders: 1, documents: 1, files: 1, spreadsheets: 0 })

  // Retry indexing is offered only to who may run it: once writing is restricted,
  // Bob still reads the folder's file and may not retry it, and Alice still may.
  assert.equal(failedInfo.canRetryIndexing, true)
  await prisma.knowledgeSpace.update({ where: { id: space.id }, data: { writeRestricted: true } })
  const asReader = await infoAs('bob', `/api/v1/knowledge/pages/${file.id}/info`)
  assert.equal(asReader.statusCode, 200, asReader.body)
  assert.equal((asReader.json() as { data: KnowledgeItemInfo }).data.canRetryIndexing, false)
  const asOwner = await infoAs('alice', `/api/v1/knowledge/pages/${file.id}/info`)
  assert.equal((asOwner.json() as { data: KnowledgeItemInfo }).data.canRetryIndexing, true)

  // Carol is in the organisation but not in the project: the space is not hers
  // to read, and Get Info must not describe it to her.
  const refused = await infoAs('carol', `/api/v1/knowledge/pages/${folder.id}/info`)
  assert.equal(refused.statusCode, 403, refused.body)
  const refusedSpace = await infoAs('carol', `/api/v1/knowledge/spaces/${space.id}/info`)
  assert.equal(refusedSpace.statusCode, 403, refusedSpace.body)

  // The walk is bounded, and it says so when it stops early rather than
  // reporting a total it did not finish computing.
  const viewer = await loadSpaceViewer(prisma, organization.id, {
    actorType: 'user',
    actorId: alice.id,
  }, { teamId: team.id })
  const loadedSpace = await provider.getSpace(organization.id, space.id)
  const loadedFolder = await provider.getPage(organization.id, folder.id)
  assert.ok(loadedSpace && loadedFolder)
  const capped = await getKnowledgePageInfo(prisma, {
    organizationId: organization.id,
    page: loadedFolder,
    space: loadedSpace,
    viewer,
    canManageAccess: false,
    canRetryIndexing: false,
    rowCap: 2,
  })
  assert.equal(capped.truncated, true)
  // Lower bounds: two of the three rows were walked.
  assert.equal(capped.counts.documents + capped.counts.files, 1)
})
