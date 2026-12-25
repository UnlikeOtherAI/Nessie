import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import AdmZip from 'adm-zip'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, type KnowledgePageRecord, type SpaceViewer } from '@nessie/knowledge'
import { attributionFromActorContext, consumeActorHumanAuthority, type HumanAuthorityAdmission,
  type HumanAuthorityDecision, type HumanAuthorityReceipt } from '@nessie/runtime'
import { AuthorizedActionContextSchema, parseDocumentPackage } from '@nessie/schemas'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { openPage } from '../src/mcp/tools/spreadsheet-access.js'
import { documentTools } from '../src/mcp/tools/documents.js'
import { documentPublishTools } from '../src/mcp/tools/document-publish.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { exportDocumentPackage } from '../src/services/document-package-archive.js'
import { linkedWireframe } from '../../packages/knowledge/test/linked-wireframe-fixture.mjs'
import { memoryFileService } from './support/memory-file-service.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const unreadableBase64 = Buffer.from('invalid zip').toString('base64')

async function documentFixture(t: TestContext) {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const createdAttachments: string[] = []
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context }) })
  const client = new Client({ name: 'document-formats-test', version: '1' })
  let context: McpToolContext
  t.after(async () => {
    await Promise.allSettled([client.close(), server.close()])
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.attachment.deleteMany({ where: { id: { in: createdAttachments } } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })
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
  const store = fileService.store
  const storage = { failExtractedFile: false }
  fileService.store = async input => {
    if (storage.failExtractedFile && input.filename === 'empty.dat') throw new Error('Fixture storage failure')
    const stored = await store(input)
    createdAttachments.push(stored.attachment.id)
    return stored
  }
  const readRanges: Array<{ start: number; end: number } | undefined> = []
  const openStream = fileService.openStream
  fileService.openStream = async (id, org, range) => {
    readRanges.push(range)
    return openStream(id, org, range)
  }
  const invalidations: string[] = []
  const provider = createNativeKnowledgeProvider(prisma, { onFileChanged: async ({ pageId }) => {
    invalidations.push(pageId)
  }, readMarkdownAttachment: async (id, org) => {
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
  const readPackage = (args: Record<string, unknown>) => call('nessie_tool_run_read', {
    name: 'nessie_doc_package_read', arguments: args,
  })
  const editPackage = (args: Record<string, unknown>) => call('nessie_tool_run_write', {
    name: 'nessie_doc_package_edit', arguments: args,
  })
  const parent = await provider.createPage({ organizationId, projectId: project.id, spaceId: space.id,
    kind: 'folder', title: 'Uploads', createdBy: userId, authorId: userId, authorType: 'user' })
  const createFile = (args: Record<string, unknown>) => call('nessie_tool_run_write', {
    name: 'nessie_doc_file_create',
    arguments: { spaceId: space.id, parentPageId: parent.id, mime: 'application/zip', ...args },
  })
  return { prisma, organizationId, userId, project, team, space, actorContext, fileService, provider, context,
    parent, createFile, call, storage, readRanges, invalidations, readPackage, editPackage }
}

function archiveFixture() {
  const archive = new AdmZip()
  const memberBytes = Buffer.from([0, 128, 255, 10])
  archive.addFile('nested/data.bin', memberBytes)
  archive.addFile('nested/empty.dat', Buffer.alloc(0))
  archive.addFile('nested/page.htm', Buffer.from('<h1>Before</h1>'))
  const archiveBytes = archive.toBuffer().toString('base64')
  return { memberBytes, archiveBytes, upload: { filename: 'Files.zip', contentBase64: archiveBytes } }
}

databaseTest('external MCP uploads and extracts ZIPs within the selected space', async (t) => {
  const { prisma, organizationId, userId, team, provider, parent, createFile, call, context } = await documentFixture(t)
  const { memberBytes, archiveBytes, upload } = archiveFixture()
  const schema = await call('nessie_tool_section_get', { tools: ['nessie_doc_file_create'] })
  const [fileTool] = schema.tools as [{ inputSchema: { properties: { archiveMode: { enum: string[] } } } }]
  assert.deepEqual(fileTool.inputSchema.properties.archiveMode.enum, ['keep', 'extract', 'wireframe'])
  context.scopes = ['documents_read']
  assert.equal((await createFile({ ...upload, archiveMode: 'extract' })).scope, 'documents_write')
  context.scopes = ['documents_read', 'documents_write']
  const keep = await createFile({ ...upload, archiveMode: 'keep' })
  assert.equal(keep.error, undefined, JSON.stringify(keep))
  assert.equal(keep.parentPageId, parent.id)
  assert.equal(keep.extraction, undefined)
  assert.equal((await call('nessie_doc_source_read', { pageId: keep.pageId })).contentBase64, archiveBytes)
  assert.equal(await prisma.knowledgePage.count({ where: { parentPageId: parent.id } }), 1)

  const otherProject = await prisma.project.create({ data: { organizationId, name: 'Other project' } })
  const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
  const otherSpace = await prisma.knowledgeSpace.create({ data: { organizationId, projectId: otherProject.id,
    teamId: otherTeam.id, name: 'Other files', visibility: 'organization', createdBy: userId } })
  assert.equal((await createFile({ ...upload, archiveMode: 'extract', spaceId: otherSpace.id })).code,
    'KNOWLEDGE_SPACE_NOT_FOUND')
  assert.equal((await createFile({ ...upload, archiveMode: 'extract', parentPageId: keep.pageId })).code,
    'KNOWLEDGE_MUTATION_CONFLICT')
  assert.equal((await createFile({ ...upload, archiveMode: 'extract', filename: 'Files.tar' })).code, 'VALIDATION_ERROR')
  assert.equal(await prisma.knowledgePage.count({ where: { parentPageId: parent.id } }), 1)

  const extracted = await createFile({ ...upload, archiveMode: 'extract', mime: 'application/octet-stream' })
  assert.equal(extracted.error, undefined, JSON.stringify(extracted))
  const { folderId } = extracted.extraction as { folderId: string }
  const root = await provider.getPage(organizationId, folderId)
  assert.equal(root?.parentPageId, parent.id)
  assert.equal(root?.teamId, team.id)
  assert.equal(root?.title, 'Files')
  const nested = await prisma.knowledgePage.findFirstOrThrow({ where: { parentPageId: folderId, title: 'nested' } })
  const members = await prisma.knowledgePage.findMany({ where: { parentPageId: nested.id }, orderBy: { title: 'asc' } })
  assert.deepEqual(members.map(page => page.title), ['data.bin', 'empty.dat', 'page.htm'])
  assert.equal((await call('nessie_doc_source_read', { pageId: members[0]!.id })).contentBase64,
    memberBytes.toString('base64'))
  assert.equal((await call('nessie_doc_source_read', { pageId: members[1]!.id })).sizeBytes, 0)
  const archivePageId = members[2]!.id
  const archiveHtml = await call('nessie_doc_source_read', { pageId: archivePageId, find: 'Before' })
  assert.equal(archiveHtml.excerpt, '<h1>Before</h1>')
  const archiveEdit = await call('nessie_doc_source_update', { pageId: archivePageId,
    baseVersionId: archiveHtml.versionId, find: 'Before', replace: 'After' })
  assert.equal(archiveEdit.persisted, true)
  const editedArchiveHtml = await call('nessie_doc_source_read', { pageId: archivePageId })
  assert.equal(editedArchiveHtml.mime, 'application/octet-stream')
  assert.equal(Buffer.from(editedArchiveHtml.contentBase64 as string, 'base64').toString(), '<h1>After</h1>')
  assert.match(String((await call('nessie_doc_source_read', { pageId: members[0]!.id, find: 'x' })).error), /UTF-8 HTML/)
  const source = await call('nessie_doc_source_read', { pageId: extracted.pageId })
  assert.equal(source.contentBase64, archiveBytes)
  assert.equal(source.mime, 'application/zip')

  const collision = await createFile({ ...upload, archiveMode: 'extract' })
  assert.equal(collision.code, 'ARCHIVE_FOLDER_EXISTS')
  assert.equal(collision.persisted, true)
})

databaseTest('external MCP retains the uploaded ZIP when extraction fails', async (t) => {
  const { prisma, organizationId, parent, createFile, call, storage } = await documentFixture(t)
  const { upload, archiveBytes } = archiveFixture()
  const malformed = await createFile({ filename: 'Broken.zip', archiveMode: 'extract', contentBase64: unreadableBase64 })
  assert.equal(malformed.code, 'ARCHIVE_UNREADABLE')
  assert.equal(malformed.persisted, true)
  const malformedSource = await call('nessie_doc_source_read', { pageId: malformed.pageId })
  assert.equal(malformedSource.versionId, malformed.versionId)
  assert.equal(malformedSource.contentBase64, unreadableBase64)
  const attachmentsBeforeFailure = await prisma.attachment.count({ where: { organizationId } })
  storage.failExtractedFile = true
  const failed = await createFile({ ...upload, filename: 'Rollback.zip', archiveMode: 'extract' })
  storage.failExtractedFile = false
  assert.equal(failed.code, 'ARCHIVE_EXTRACTION_FAILED')
  assert.equal(failed.persisted, true)
  assert.equal((await call('nessie_doc_source_read', { pageId: failed.pageId })).contentBase64, archiveBytes)
  assert.equal(await prisma.knowledgePage.count({ where: { parentPageId: parent.id,
    title: { in: ['Broken', 'Rollback'] } } }), 0)
  assert.equal(await prisma.attachment.count({ where: { organizationId } }), attachmentsBeforeFailure + 1)
})

databaseTest('a compact literal edit preserves a 4.75 MB HTML original', async (t) => {
  const {
    prisma, organizationId, userId, actorContext, fileService, provider, project, space, call,
  } = await documentFixture(t)
  const find = '<p>Draft</p>'
  const replace = '<p>Approved ✓</p>'
  const head = '\uFEFF<!doctype html>\r\n'
  const tail = '\r\n</html>'
  const original = head + ' '.repeat(4_750_000 - Buffer.byteLength(head + find + tail)) + find + tail
  const stored = await fileService.store({ organizationId, uploaderId: userId, filename: 'Large.html',
    mime: 'text/html', attribution: attributionFromActorContext(actorContext), body: Readable.from([Buffer.from(original)]) })
  const page = await provider.createPage({ organizationId, projectId: project.id, spaceId: space.id,
    kind: 'file', title: 'Large.html', attachmentId: stored.attachment.id, createdBy: userId, authorId: userId, authorType: 'user' })
  const pageId = page.id
  const match = await call('nessie_doc_source_read', { pageId, find })
  assert.equal(match.ambiguous, false)
  assert.ok(String(match.excerpt).includes(find))
  assert.ok(JSON.stringify(match).length < 1024)
  await prisma.attachment.update({ where: { id: stored.attachment.id }, data: { sizeBytes: 10_485_761n } })
  assert.match(String((await call('nessie_doc_source_read', { pageId, find })).error), /10 MiB/)
  await prisma.attachment.update({ where: { id: stored.attachment.id }, data: { sizeBytes: 4_750_000n } })
  const baseVersionId = match.versionId
  const patch = { pageId, baseVersionId, replace }
  const ambiguous = await call('nessie_doc_source_update', { ...patch, find: '  ' })
  const missing = await call('nessie_doc_source_update', { ...patch, find: 'absent' })
  assert.match(String(ambiguous.error), /Multiple matches/)
  assert.match(String(missing.error), /not found/)
  const args = { pageId, baseVersionId, find, replace }
  assert.ok(JSON.stringify(args).length < 256)
  const result = await call('nessie_doc_source_update', args)
  assert.equal(result.persisted, true)
  assert.ok(JSON.stringify(result).length < 512)
  const version = result.version as { attachmentId: string }
  const edited = await fileService.openStream(version.attachmentId, organizationId)
  assert.ok(edited)
  const chunks: Buffer[] = []
  for await (const chunk of edited.stream) chunks.push(Buffer.from(chunk))
  assert.deepEqual(Buffer.concat(chunks), Buffer.from(original.replace(find, replace)))
  assert.equal((await call('nessie_doc_source_update', args)).retryable, true)
})

databaseTest('external MCP transports opaque file versions and preserves original metadata', async (t) => {
  const { prisma, organizationId, userId, project, space, actorContext, fileService, provider, call,
    readRanges, invalidations } = await documentFixture(t)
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
    const page = await provider.createPage({ organizationId, projectId: project.id, spaceId: space.id,
      kind: 'file', title: filename!, attachmentId: stored.attachment.id,
      createdBy: userId, authorId: userId, authorType: 'user' })
    const read = await call('nessie_doc_source_read', { pageId: page.id, limit: 4 })
    assert.equal(read.attachmentId, stored.attachment.id)
    assert.equal(read.versionId, page.latestVersion!.id)
    assert.equal(read.draftRevision, 0)
    assert.deepEqual(Buffer.from(read.contentBase64 as string, 'base64'), Buffer.from(initial!, 'utf8').subarray(0, 4))
    assert.deepEqual(readRanges.at(-1), { start: 0, end: 3 })
    const continuation = await call('nessie_doc_source_read', { pageId: page.id, versionId: read.versionId,
      draftRevision: read.draftRevision, offset: 4, limit: 4 })
    assert.deepEqual(Buffer.from(continuation.contentBase64 as string, 'base64'),
      Buffer.from(initial!, 'utf8').subarray(4, 8))
    assert.deepEqual(readRanges.at(-1), { start: 4, end: 7 }, 'Continuation never reopens the preceding bytes')
    assert.equal((await call('nessie_doc_source_read', { pageId: page.id, offset: 4 })).error,
      'Continuation requires the versionId from the first read.')
    const update = await call('nessie_doc_source_update', { pageId: page.id, baseVersionId: read.versionId,
      baseDraftRevision: read.draftRevision, contentBase64: Buffer.from(edited!, 'utf8').toString('base64') })
    assert.equal(update.persisted, true, JSON.stringify(update))
    const version = update.version as { id: string; attachmentId: string; versionNumber: number; draftRevision: number }
    assert.equal(version.id, read.versionId)
    assert.equal(version.versionNumber, 1)
    assert.equal(version.draftRevision, 1)
    const after = await call('nessie_doc_source_read', { pageId: page.id })
    assert.equal(after.attachmentId, version.attachmentId)
    assert.equal(Buffer.from(after.contentBase64 as string, 'base64').toString('utf8'), edited)
    const staleRead = await call('nessie_doc_source_read', { pageId: page.id, versionId: read.versionId,
      draftRevision: read.draftRevision, offset: 4, limit: 4 })
    assert.equal(staleRead.retryable, true)
    const conflict = await call('nessie_doc_source_update', { pageId: page.id, baseVersionId: read.versionId,
      baseDraftRevision: read.draftRevision, contentBase64: Buffer.from('stale').toString('base64') })
    assert.equal(conflict.retryable, true)
    assert.equal(invalidations.filter(id => id === page.id).length, filename === 'Page.html' ? 1 : 0)
    const persisted = await prisma.knowledgePageVersion.findUnique({ where: { id: version.id } })
    if (filename === 'Notes.md') assert.match(persisted!.body!, /<h1>Edited<\/h1>/)
    const savedAttachment = await prisma.attachment.findUnique({ where: { id: version.attachmentId } })
    assert.equal(savedAttachment?.filename, filename)
    assert.equal(savedAttachment?.mime, mime)
    const discovered = await call('nessie_doc_get', { pageId: page.id })
    assert.equal(discovered.attachmentId, version.attachmentId)
    assert.deepEqual(discovered.editingTools, ['nessie_doc_source_read', 'nessie_doc_source_update'])
    assert.equal(await fileService.openStream(stored.attachment.id, organizationId), null,
      'The unpinned draft attachment is released after replacement')
  }
})

databaseTest('external MCP imports wireframes and edits several package files atomically', async (t) => {
  const { prisma, organizationId, userId, project, space, provider, context, parent,
    call, createFile, readPackage, editPackage } = await documentFixture(t)
  const wireframe = linkedWireframe({ title: 'Orders', home: 'Orders', about: 'Order detail', footer: 'ERP' })
  const paths = ['content/pages/home.yaml', 'content/pages/about.yaml', 'content/components/footer.yaml']
  const table = { id: 'orders_table', component: 'table', props: {
    columns: [{ key: 'number', label: 'Order' }, { key: 'customer', label: 'Customer' },
      { key: 'status', label: 'Status' }],
    rows: [{ number: '2600145', customer: 'Print and Design', status: 'Ready', _route: 'about' },
      ...Array.from({ length: 28 }, (_, index) => ({ number: String(2600146 + index),
        customer: `Customer ${index + 1}`, status: 'In production', _route: 'home' }))],
  } }
  // Pages own their order tables. The shared module owns the footer's recent orders table.
  for (const id of ['home', 'about']) {
    wireframe.files[`content/pages/${id}.yaml`] = JSON.stringify({ documentType: 'page', specVersion: '1.1', id,
      page: { id, template: 'main', viewport: { device: 'web' }, slots: [{ slotId: 'main', content: [table] }] },
    }, null, 2)
  }
  wireframe.files[paths[2]!] = JSON.stringify({ documentType: 'components', specVersion: '1.1', id: 'footer_components',
    components: { footer: { root: { ...table, id: 'recent_orders_table' } } },
  }, null, 2)
  const invalidPackage = await createFile({ filename: 'Broken.wf.zip', archiveMode: 'wireframe',
    contentBase64: unreadableBase64 })
  assert.equal(invalidPackage.code, 'PACKAGE_INVALID')
  assert.equal(await prisma.knowledgePage.count({ where: { parentPageId: parent.id, title: 'Broken' } }), 0)
  const imported = await createFile({ filename: 'Orders.wf.zip', archiveMode: 'wireframe',
    contentBase64: exportDocumentPackage(wireframe).toString('base64') })
  assert.equal(imported.kind, 'package', JSON.stringify(imported))
  assert.equal(imported.parentPageId, parent.id)
  assert.equal(imported.title, 'Orders')
  const pageId = imported.pageId as string
  const packagePage = await provider.getPage(organizationId, pageId)
  assert.ok(packagePage)
  assert.equal(imported.versionId, packagePage.latestVersion?.id)
  assert.deepEqual(parseDocumentPackage(packagePage.latestVersion!.body!), wireframe)
  const importedPaths = (await readPackage({ pageId })).files
  assert.ok(Array.isArray(importedPaths))
  assert.deepEqual([...importedPaths].sort(), Object.keys(wireframe.files).sort())
  const find = '"_route": "about"'
  const replace = '"_route": "home"'
  const reads = paths.map(path => ({ path, find, maxChars: 300 }))
  const legacy = await Promise.all(paths.map(path => readPackage({ pageId, path })))
  const before = await readPackage({ pageId, reads })
  assert.equal(before.revision, packagePage.revision)
  const excerpts = before.reads as Array<{ path: string; offset: number; content: string; nextOffset: number }>
  assert.deepEqual(excerpts.map(entry => entry.path), paths)
  for (const excerpt of excerpts) {
    assert.ok(excerpt.content.includes(find))
    assert.equal(excerpt.content, wireframe.files[excerpt.path]!.slice(excerpt.offset, excerpt.nextOffset))
  }
  const continuation = { path: paths[0], offset: excerpts[0]!.nextOffset, maxChars: 300 }
  assert.ok((await readPackage({ pageId, reads: [continuation] })).error)
  const continued = await readPackage({ pageId, revision: before.revision, reads: [continuation,
    { path: 'content/pages/missing.yaml' }, { path: paths[0], find: 'no such text' }] })
  assert.deepEqual(continued.reads, [{ path: paths[0], offset: continuation.offset,
    content: wireframe.files[paths[0]!]!.slice(continuation.offset, continuation.offset + 300),
    nextOffset: continuation.offset + 300 }, { path: 'content/pages/missing.yaml', error: 'Package file not found.' },
  { path: paths[0], error: 'Search text not found.' }])
  const maxBatch = Array.from({ length: 16 }, (_, index) => ({ path: paths[index % paths.length] }))
  const full = await readPackage({ pageId, reads: maxBatch })
  assert.equal((full.reads as Array<{ content: string }>).reduce((sum, read) => sum + read.content.length, 0), 24_000)

  const sharedOperation = { type: 'edit_files', paths, find, replace }
  const operations = [sharedOperation]
  const legacyOperations = paths.map(path => ({ type: 'edit_file', path, find, replace }))
  const expandedOverLimit = Array.from({ length: 22 }, () => sharedOperation)
  const overLimit = await editPackage({ pageId, revision: before.revision, operations: expandedOverLimit })
  assert.match(String(overLimit.error), /64/)
  assert.ok((await editPackage({ pageId, revision: before.revision, operations: [
    ...operations, { type: 'edit_files', paths, find: replace, replace: find },
  ] })).error, 'A repeated match aborts the whole edit')
  assert.equal((await provider.getPage(organizationId, pageId))?.revision, before.revision)

  const showBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value, null, 2))
  const changed = await editPackage({ pageId, revision: before.revision, operations })
  assert.equal(changed.persisted, true, JSON.stringify(changed))
  const savedRevision = (changed.page as { revision: number }).revision
  assert.equal(savedRevision, packagePage.revision + 1)
  assert.equal((await editPackage({ pageId, revision: before.revision, operations })).retryable, true)
  assert.equal((await readPackage({ pageId, revision: before.revision, reads })).retryable, true)
  const after = await readPackage({ pageId, revision: savedRevision,
    reads: reads.map(read => ({ ...read, find: '"customer": "Print and Design"' })) })
  const saved = (await provider.getPage(organizationId, pageId))!.latestVersion!.body!
  const expectedFiles = { ...wireframe.files }
  for (const path of paths) expectedFiles[path] = expectedFiles[path]!.replace(find, replace)
  assert.deepEqual(parseDocumentPackage(saved).files, expectedFiles)
  assert.ok((after.reads as Array<{ content: string }>).every(entry => entry.content.includes(replace)))
  const legacyAfter = await Promise.all(paths.map(path => readPackage({ pageId, path })))
  const legacyBytes = [...legacy, ...legacyAfter].reduce((sum, read) => sum + showBytes(read), 0)
  const batchBytes = showBytes(before) + showBytes(after)
  assert.ok(batchBytes * 4 < legacyBytes)
  assert.ok(showBytes(operations) < showBytes(legacyOperations))
  t.diagnostic(`Three table files, read/edit/verify: 7 → 3 tool calls, ${legacyBytes} → ${batchBytes} read-response bytes, `
    + `${showBytes(legacyOperations)} → ${showBytes(operations)} edit-operation bytes`)
  context.scopes = ['documents_read']
  assert.ok((await editPackage({ pageId, revision: savedRevision, operations })).error)
  context.scopes = ['documents_read', 'documents_write']
  const inaccessible = context.knowledge!.filterReadablePages
  const native = await provider.createPage({ organizationId, projectId: project.id, spaceId: space.id,
    title: 'Native document', body: '<p>Original</p>', createdBy: userId, authorId: userId, authorType: 'user' })
  context.knowledge!.filterReadablePages = async (_viewer, pages) => pages.map(page =>
    ({ ...page, publishedReadOnly: true }))
  assert.ok((await call('nessie_doc_update', { pageId: native.id, expectedRevision: native.revision,
    body: '<p>Forbidden</p>' })).error)
  assert.ok((await editPackage({ pageId, revision: savedRevision, operations })).error)
  assert.equal((await provider.getPage(organizationId, native.id))?.latestVersion?.body, '<p>Original</p>')
  context.knowledge!.filterReadablePages = async () => []
  const denied = await readPackage({ pageId, reads })
  assert.ok(denied.error)
  assert.equal(denied.reads, undefined)
  context.knowledge!.filterReadablePages = inaccessible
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
  const page = { id: 'file', title: 'Crew list', spaceId: 'space', kind: 'file', parentPageId: null,
    updatedAt: '2026-12-10T10:00:00.000Z' } as KnowledgePageRecord
  const hidden = { ...page, id: 'restricted' }
  const sheet: KnowledgePageRecord = { ...page, id: 'sheet', kind: 'spreadsheet' }
  const pages = [page, sheet, hidden]
  const context = {
    actorContext: { actor: { actorType: 'user', actorId: userId }, tenant: { organizationId, teamId },
      actionContext: { uoaIdentity: identity, agentCredentialId: 'credential-1' } },
    cursorSecret: 'document-formats-cursor-secret',
    humanAuthority: authority, scopes: ['documents_read'],
    // No page here is an agent's instructions.
    prisma: { agentCoreDocument: { findUnique: async () => null } },
    checkPolicy: async () => ({ allowed: true }),
    knowledge: {
      provider: { getSpace: async () => ({}),
        getPage: async (_org: string, id: string) => pages.find(row => row.id === id),
        // The summaries projection is where the provider keeps the hidden page out.
        listPageSummaries: async () => pages.filter(row => row.id !== hidden.id)
          .map(row => ({ ...row, childPageIds: [] })) },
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
  assert.deepEqual(await list.run(context, { spaceId: 'space' }), { nextCursor: null, pages: [
    { id: 'file', title: 'Crew list', kind: 'file', updatedAt: page.updatedAt },
    { id: 'sheet', title: 'Crew list', kind: 'spreadsheet', updatedAt: page.updatedAt },
  ] })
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
