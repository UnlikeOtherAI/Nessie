import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, type KnowledgePageRecord, type SpaceViewer } from '@nessie/knowledge'
import { attributionFromActorContext, consumeActorHumanAuthority, type HumanAuthorityAdmission,
  type HumanAuthorityDecision, type HumanAuthorityReceipt } from '@nessie/runtime'
import { AuthorizedActionContextSchema, starterWireframe } from '@nessie/schemas'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { openPage } from '../src/mcp/tools/spreadsheet-access.js'
import { documentTools } from '../src/mcp/tools/documents.js'
import { documentPublishTools } from '../src/mcp/tools/document-publish.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { memoryFileService } from './support/memory-file-service.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('external MCP transports opaque file versions and edits wireframes with source conflicts', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const createdAttachments: string[] = []
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context }) })
  const client = new Client({ name: 'document-formats-test', version: '1' })
  let context: McpToolContext
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Document formats' } })
    await prisma.user.create({ data: { id: userId, displayName: 'Format author' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
    const space = await prisma.knowledgeSpace.create({ data: { organizationId, projectId: project.id,
      teamId: team.id, name: 'Files', visibility: 'organization', createdBy: userId } })
    const actorContext = AuthorizedActionContextSchema.parse({ actor: {
      actorId: userId, actorType: 'user', roles: ['owner'],
    }, tenant: { organizationId, teamId: team.id, projectId: project.id }, actionContext: { requestId: randomUUID() } })
    const fileService = memoryFileService(prisma)
    const readRanges: Array<{ start: number; end: number } | undefined> = []
    const openStream = fileService.openStream
    fileService.openStream = async (id, org, range) => {
      readRanges.push(range)
      return openStream(id, org, range)
    }
    const provider = createNativeKnowledgeProvider(prisma, { readMarkdownAttachment: async (id, org) => {
      const opened = await fileService.openStream(id, org)
      return opened?.stream ?? null
    } })
    const viewer = { bypass: false, baseEntitled: true, userId, agent: undefined,
      visibleAgentIds: new Set<string>(), projectIds: new Set([project.id]), organizationRole: 'owner',
      team: { id: team.id, projectIds: new Set([project.id]), agentIds: new Set<string>() },
    } as unknown as SpaceViewer
    context = { actorContext, prisma, fileService, scopes: ['documents_read', 'documents_write'],
      encryptionKeyRing: { activeVersion: 'test', keys: { test: 'document-test' } },
      checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
      getTask: async () => null, isProjectAccessibleToActor: async () => true, spreadsheet: null,
      knowledge: { provider, buildViewer: async () => viewer, buildDisclosureViewer: () => null,
        filterReadablePages: async (_viewer, pages) => [...pages] },
    }
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args })
      const first = (result.content as Array<{ type: string; text?: string }>)[0]!
      return JSON.parse(first.text!) as Record<string, unknown>
    }
    for (const [filename, mime, initial, edited] of [
      ['Report.pdf', 'application/pdf', '%PDF-1.4\nOriginal', '%PDF-1.4\nEdited'],
      ['Notes.md', 'text/markdown', '# Original\n\nČau!', '# Edited\n\nČau!'],
      ['Page.html', 'text/html', '<h1>Original</h1>', '<h1>Edited</h1>'],
      ['Photo.png', 'image/png', '\u0000\u00ffOriginal', '\u0000\u00ffEdited'],
      ['Letter.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'PK\u0003\u0004opaque original', 'PK\u0003\u0004opaque edited'],
      ['Slides.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'PK\u0003\u0004opaque original', 'PK\u0003\u0004opaque edited'],
      ['Workbook.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'PK\u0003\u0004opaque original', 'PK\u0003\u0004opaque edited'],
    ]) {
      const stored = await fileService.store({ organizationId, uploaderId: userId, filename: filename!, mime: mime!,
        attribution: attributionFromActorContext(actorContext), body: Readable.from([Buffer.from(initial!, 'utf8')]) })
      createdAttachments.push(stored.attachment.id)
      const page = await provider.createPage({ organizationId, projectId: project.id, spaceId: space.id,
        kind: 'file', title: filename!, attachmentId: stored.attachment.id,
        createdBy: userId, authorId: userId, authorType: 'user' })
      const read = await call('nessie_doc_source_read', { pageId: page.id, limit: 4 })
      assert.equal(read.attachmentId, stored.attachment.id)
      assert.equal(read.versionId, page.latestVersion!.id)
      assert.deepEqual(Buffer.from(read.contentBase64 as string, 'base64'), Buffer.from(initial!, 'utf8').subarray(0, 4))
      assert.deepEqual(readRanges.at(-1), { start: 0, end: 3 })
      const continuation = await call('nessie_doc_source_read', { pageId: page.id, versionId: read.versionId,
        offset: 4, limit: 4 })
      assert.deepEqual(Buffer.from(continuation.contentBase64 as string, 'base64'),
        Buffer.from(initial!, 'utf8').subarray(4, 8))
      assert.deepEqual(readRanges.at(-1), { start: 4, end: 7 }, 'Continuation never reopens the preceding bytes')
      assert.equal((await call('nessie_doc_source_read', { pageId: page.id, offset: 4 })).error,
        'Continuation requires the versionId from the first read.')
      const update = await call('nessie_doc_source_update', { pageId: page.id, baseVersionId: read.versionId,
        contentBase64: Buffer.from(edited!, 'utf8').toString('base64') })
      assert.equal(update.persisted, true, JSON.stringify(update))
      const version = update.version as { id: string; attachmentId: string }
      createdAttachments.push(version.attachmentId)
      const after = await call('nessie_doc_source_read', { pageId: page.id })
      assert.equal(after.attachmentId, version.attachmentId)
      assert.equal(Buffer.from(after.contentBase64 as string, 'base64').toString('utf8'), edited)
      const conflict = await call('nessie_doc_source_update', { pageId: page.id, baseVersionId: read.versionId,
        contentBase64: Buffer.from('stale').toString('base64') })
      assert.equal(conflict.retryable, true)
      const persisted = await prisma.knowledgePageVersion.findUnique({ where: { id: version.id } })
      if (filename === 'Notes.md') assert.match(persisted!.body!, /<h1>Edited<\/h1>/)
      const savedAttachment = await prisma.attachment.findUnique({ where: { id: version.attachmentId } })
      assert.equal(savedAttachment?.filename, filename)
      assert.equal(savedAttachment?.mime, mime)
      const discovered = await call('nessie_doc_get', { pageId: page.id })
      assert.equal(discovered.attachmentId, version.attachmentId)
      assert.deepEqual(discovered.editingTools, ['nessie_doc_source_read', 'nessie_doc_source_update'])
      const old = await fileService.openStream(stored.attachment.id, organizationId)
      assert.ok(old, 'The previous version remains available')
      old.stream.destroy()
    }
    const packagePage = await provider.createPage({ organizationId, projectId: project.id, spaceId: space.id,
      kind: 'package', title: 'Website', body: JSON.stringify(starterWireframe({
        title: 'Website', home: 'Home', about: 'About', footer: 'Footer',
      })), createdBy: userId, authorId: userId, authorType: 'user' })
    const before = await call('nessie_doc_package_read', { pageId: packagePage.id })
    const changed = await call('nessie_doc_package_edit', { pageId: packagePage.id, revision: before.revision,
      operations: [{ type: 'set_mode', mode: 'line' }] })
    assert.equal(changed.persisted, true, JSON.stringify(changed))
    assert.equal((await call('nessie_doc_package_edit', { pageId: packagePage.id, revision: before.revision,
      operations: [{ type: 'set_mode', mode: 'card' }] })).retryable, true)
    context.scopes = ['documents_read']
    assert.ok((await call('nessie_doc_package_edit', { pageId: packagePage.id,
      revision: 0, operations: [{ type: 'set_mode', mode: 'card' }] })).error)
    context.scopes = ['documents_read', 'documents_write']
    const inaccessible = context.knowledge!.filterReadablePages
    const native = await provider.createPage({ organizationId, projectId: project.id, spaceId: space.id,
      title: 'Native document', body: '<p>Original</p>', createdBy: userId, authorId: userId, authorType: 'user' })
    context.knowledge!.filterReadablePages = async (_viewer, pages) => pages.map(page =>
      ({ ...page, publishedReadOnly: true }))
    assert.ok((await call('nessie_doc_update', { pageId: native.id, expectedRevision: native.revision,
      body: '<p>Forbidden</p>' })).error)
    assert.equal((await provider.getPage(organizationId, native.id))?.latestVersion?.body, '<p>Original</p>')
    context.knowledge!.filterReadablePages = async () => []
    assert.ok((await call('nessie_doc_package_read', { pageId: packagePage.id })).error)
    context.knowledge!.filterReadablePages = inaccessible
  } finally {
    await Promise.allSettled([client.close(), server.close()])
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.attachment.deleteMany({ where: { id: { in: createdAttachments } } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})

test('document list and read carry the selected team proof and enforce the same version disclosure', async () => {
  const userId = 'person'
  const organizationId = 'organization'
  const teamId = 'selected-team'
  const identity = { subject: 'person', organizationId: 'uoa-org', teamId: 'uoa-selected', tokenVersion: 1 }
  const receipt = {} as HumanAuthorityReceipt
  let decision: HumanAuthorityDecision = { status: 'allowed', recheckBy: null,
    entitlements: { kind: 'uoa', organizationId, userId, organizationRole: 'member', teamIds: [teamId],
      teamRoles: { [identity.teamId]: 'member' } } }
  const authority: HumanAuthorityAdmission = Object.assign(async () => decision, {
    prepare: async (scope: Parameters<HumanAuthorityAdmission>[0]) => {
      assert.deepEqual(scope, { organizationId, teamId, userId, uoaIdentity: identity })
      return { decision, receipt }
    },
    consume: async (_db: unknown, _scope: unknown, presented: HumanAuthorityReceipt) => {
      assert.equal(presented, receipt)
      return decision
    },
  })
  const page = { id: 'file', spaceId: 'space', kind: 'file' } as KnowledgePageRecord
  const hidden = { ...page, id: 'restricted' }
  const sheet: KnowledgePageRecord = { ...page, id: 'sheet', kind: 'spreadsheet' }
  const pages = [page, sheet, hidden]
  const context = {
    actorContext: { actor: { actorType: 'user', actorId: userId }, tenant: { organizationId, teamId },
      actionContext: { uoaIdentity: identity } },
    humanAuthority: authority, scopes: ['documents_read'],
    // No page here is an agent's instructions.
    prisma: { agentCoreDocument: { findUnique: async () => null } },
    checkPolicy: async () => ({ allowed: true }),
    knowledge: {
      provider: { getSpace: async () => ({}),
        getPage: async (_org: string, id: string) => pages.find(row => row.id === id),
        listPages: async () => pages },
      buildViewer: async (actor: McpToolContext['actorContext']) => {
        const proof = await consumeActorHumanAuthority(context.prisma, actor)
        assert.equal(proof.status, 'allowed')
        return { bypass: true }
      },
      buildDisclosureViewer: () => null,
      filterReadablePages: async (_viewer: SpaceViewer, pages: KnowledgePageRecord[]) =>
        pages.filter(row => row.id !== hidden.id),
    },
  } as unknown as McpToolContext
  const list = documentTools().find(tool => tool.name === 'nessie_doc_list')!
  const read = documentTools().find(tool => tool.name === 'nessie_doc_get')!
  assert.deepEqual(await list.run(context, { spaceId: 'space' }), { pages: [page, sheet] })
  assert.deepEqual(await openPage(context, sheet.id, 'read'), { page: sheet })
  assert.equal((await read.run(context, { pageId: page.id }) as { page: KnowledgePageRecord }).page, page)
  assert.ok('error' in (await read.run(context, { pageId: hidden.id }) as object))
  const publish = documentPublishTools().find(tool => tool.name === 'nessie_doc_publish')!
  context.scopes = ['documents_read', 'documents_write']
  assert.deepEqual(await publish.run(context, { pageId: page.id }), { error: 'That page has no draft to publish.' })
  assert.deepEqual(await publish.run(context, { pageId: hidden.id }), {
    error: 'Document not found, or not one this account can use.',
  })
  decision = { status: 'denied', interactionRequired: true }
  assert.deepEqual(await publish.run(context, { pageId: page.id }), { error: 'Your access to this team is not active.' })
  assert.ok('error' in (await list.run(context, { spaceId: 'space' }) as object))
  assert.ok('error' in (await read.run(context, { pageId: page.id }) as object))
})
