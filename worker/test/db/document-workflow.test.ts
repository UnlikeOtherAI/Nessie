import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { documentTextSections, prepareDocumentSections, readDocumentSections } from '@nessie/knowledge'
import { DocumentReadControlsSchema, type DocumentSource } from '@nessie/schemas'
import { executeDocumentIndexJob } from '../../src/control/document-index.js'
import { executeDocumentExtractJob } from '../../src/control/document-extract.js'
import { researchDocumentStep } from '../../src/documents/research.js'
import { readNormalizedDocumentPrefix } from '../../src/documents/index-prefix.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { buildPdf } from '../pdf-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('document cache resumes PDF pages, searches literal text and records complete research coverage', async t => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `document-workflow-${randomUUID()}` } })
  const file = await prisma.attachment.create({ data: { organizationId: org.id,
    storageKey: randomUUID(), filename: 'long.pdf', mime: 'application/pdf', sizeBytes: 1000, kind: 'file' } })
  const source: DocumentSource = { kind: 'knowledge', pageId: randomUUID(), versionId: randomUUID(),
    allowExternalProcessing: false, origin: { userId: randomUUID(), teamId: randomUUID(), agentId: randomUUID(),
      runId: randomUUID(), actorId: 'document-test', actorType: 'system', requestId: randomUUID() } }
  const extraction = await prepareDocumentSections(prisma, file, source)
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { payload: { path: ['organizationId'], equals: org.id } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  assert.equal((await prepareDocumentSections(prisma, file, source)).id, extraction.id)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `document-extract:${extraction.id}` } }), 1)
  const firstPages = Array.from({ length: 39 }, (_, i) => `Page ${i + 1}`)
  let offset = 0
  for (let i = 0; i < firstPages.length; i++) {
    const section = [...documentTextSections(firstPages[i]!, i, offset, i + 1)][0]!
    await prisma.documentSection.create({ data: { ...section, extractionId: extraction.id } })
    offset = section.endOffset
  }
  await prisma.documentExtraction.update({ where: { id: extraction.id },
    data: { processedPages: 39, totalSections: 39, status: 'failed', error: 'Simulated worker restart' } })
  const last = 'Last page 65: invoice 100%_exact value'
  const bytes = buildPdf([...firstPages, ...Array.from({ length: 25 }, (_, i) => `Page ${i + 40}`), last])
  const fileService = { openStream: async () => ({ stream: Readable.from([bytes]) }) } as unknown as FileService
  await executeDocumentExtractJob({ prisma, fileService }, { extractionId: extraction.id,
    organizationId: org.id, source })
  const complete = await readDocumentSections(prisma, extraction.id, { section: 64 })
  assert.equal(complete.complete, true)
  assert.equal(complete.processedPages, 65)
  assert.equal(complete.totalSections, 65)
  assert.equal(complete.nextSection, null)
  assert.equal(complete.sections[0]!.text, last)
  const cachedPdf = await prepareDocumentSections(prisma, file, source)
  assert.equal(cachedPdf.id, extraction.id, 'unchanged PDF reuse must retain the OCR dispatch identity')
  assert.equal(cachedPdf.status, 'ready')
  assert.equal(await prisma.queueJob.count({ where: {
    idempotencyKey: { startsWith: `document-extract:${extraction.id}` },
  } }), 1, 'a completed PDF must not enqueue a new reader or repeat OCR')
  const search = await readDocumentSections(prisma, extraction.id, { query: '100%_exact' })
  assert.equal(search.totalMatches, 1)
  assert.equal(search.sections[0]!.page, 65)
  assert.equal((await readDocumentSections(prisma, extraction.id, { query: '100%%' })).totalMatches, 0)
  assert.equal(await readNormalizedDocumentPrefix(prisma, extraction.id),
    [...firstPages, ...Array.from({ length: 25 }, (_, i) => `Page ${i + 40}`), last].join('\n\n'))

  const originalPreparation = await prisma.queueJob.findUniqueOrThrow({
    where: { idempotencyKey: `document-extract:${extraction.id}` } })
  await prisma.queueJob.update({ where: { id: originalPreparation.id }, data: { status: 'dead' } })
  await prisma.documentExtraction.update({ where: { id: extraction.id },
    data: { status: 'processing', claimToken: 'lost-final-lease' } })
  assert.equal((await prepareDocumentSections(prisma, file, source)).status, 'failed')
  const resumed = await prepareDocumentSections(prisma, file, source, true)
  assert.equal(resumed.status, 'queued')
  assert.equal(resumed.totalSections, 65)
  await executeDocumentExtractJob({ prisma, fileService }, { extractionId: extraction.id,
    organizationId: org.id, source })
  assert.equal((await readDocumentSections(prisma, extraction.id)).complete, true)
  assert.equal((await prisma.queueJob.findUniqueOrThrow({ where: { id: originalPreparation.id } })).status, 'dead')

  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Index retry' } })
  const team = await prisma.team.create({ data: { id: source.origin.teamId, projectId: project.id, name: 'Documents' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const scope = { organizationId: org.id, projectId: project.id, teamId: team.id, createdBy: source.origin.userId }
  const space = await prisma.knowledgeSpace.create({ data: { ...scope, name: 'Document index' } })
  const page = await prisma.knowledgePage.create({ data: { ...scope, spaceId: space.id, kind: 'file', title: file.filename } })
  const version = await prisma.knowledgePageVersion.create({ data: { pageId: page.id, attachmentId: file.id,
    authorType: 'user', authorId: source.origin.userId, versionNumber: 1 } })
  const indexPayload = { organizationId: org.id, pageId: page.id, versionId: version.id,
    attachmentId: file.id, origin: source.origin }
  await executeDocumentIndexJob({ prisma, jobId: randomUUID() }, indexPayload)
  const chunks = await prisma.knowledgePageChunk.findMany({ where: { versionId: version.id }, select: { id: true } })
  assert.ok(chunks.length)
  const originalEmbed = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'knowledge.embed',
    payload: { path: ['versionId'], equals: version.id } } })
  await prisma.queueJob.update({ where: { id: originalEmbed.id }, data: { status: 'dead' } })
  await executeDocumentIndexJob({ prisma, jobId: randomUUID() }, indexPayload)
  const retainedChunks = await prisma.knowledgePageChunk.findMany({
    where: { versionId: version.id }, select: { id: true } })
  assert.deepEqual(retainedChunks, chunks)
  assert.equal(await prisma.queueJob.count({ where: { topic: 'knowledge.embed', status: 'pending',
    payload: { path: ['versionId'], equals: version.id } } }), 1)
  assert.equal((await prisma.queueJob.findUniqueOrThrow({ where: { id: originalEmbed.id } })).status, 'dead')

  const principal = randomUUID()
  const mapRanges: string[] = []
  // Real database state; only the metered model boundary is a recording transport.
  const context = { prisma, agentId: randomUUID(), channel: { organizationId: org.id },
    run: { id: randomUUID(), threadId: randomUUID() }, actorContext: {
      actionContext: { effectiveUserId: principal }, actor: { actorId: principal, actorType: 'user' },
    }, lowCostHelper: async (work: string, messages: Array<{ content?: unknown }>) => {
      assert.equal(work, 'document-research')
      const evidence = String(messages[1]!.content)
      const ranges = [...evidence.matchAll(/\[sections (\d+)–(\d+)\]/g)]
      mapRanges.push(ranges.map(match => `${match[1]}-${match[2]}`).join(','))
      return { text: JSON.stringify({ text: 'Recorded findings', citations: ranges.map(match => Number(match[1])) }),
        model: 'approved-cheap-reader', provider: 'recording' }
    } } as unknown as BuiltinToolRuntimeContext
  const row = await prisma.documentExtraction.findUniqueOrThrow({ where: { id: extraction.id } })
  let output = await researchDocumentStep(context, row, DocumentReadControlsSchema.parse({ action: 'research',
    question: 'Vyhledej fakturu a shrň celý dokument.' }))
  const researchId = /researchId=([^\n]+)/.exec(output)![1]!
  assert.ok(!output.includes('Recorded findings'), 'the main agent needs progress, not every intermediate note')
  const notesOutput = await researchDocumentStep(context, row,
    DocumentReadControlsSchema.parse({ action: 'notes', researchId }))
  assert.match(notesOutput, /Recorded findings/)
  assert.match(notesOutput, /complete=false/)
  assert.equal(mapRanges.length, 1, 'paging saved notes must not call the model again')
  for (let i = 0; i < 40 && !output.includes('complete=true'); i++) {
    output = await researchDocumentStep(context, row, DocumentReadControlsSchema.parse({ action: 'research', researchId }))
  }
  assert.match(output, /complete=true/)
  assert.match(output, /sectionsRead=65/)
  const researchRow = await prisma.operationReceipt.findUniqueOrThrow({
    where: { scopeKind_scopeId_operationKey: { scopeKind: 'document_research', scopeId: row.id, operationKey: researchId } },
  })
  const researchPayload = researchRow.payload as { notes?: unknown[] }
  const level0Notes = (Array.isArray(researchPayload.notes) ? researchPayload.notes : [])
    .filter((n): n is { level: number; noteIndex: number; lastSection: number; model?: string } =>
      Boolean(n) && typeof n === 'object' && (n as { level?: number }).level === 0)
  assert.equal(level0Notes.length, 22)
  const tail = level0Notes.sort((a, b) => b.noteIndex - a.noteIndex)[0]!
  assert.equal(tail.lastSection, 64)
  assert.equal(tail.model, 'approved-cheap-reader')
  const calls = mapRanges.length
  await researchDocumentStep(context, row, DocumentReadControlsSchema.parse({ action: 'research', researchId }))
  assert.equal(mapRanges.length, calls, 'completed research must reuse its durable result')
  // Hold a second caller after its initial read; the first commits before that caller claims.
  const raceId = randomUUID()
  await prisma.operationReceipt.create({
    data: {
      scopeKind: 'document_research',
      scopeId: row.id,
      operationKey: raceId,
      organizationId: org.id,
      status: 'reading',
      payload: {
        threadId: context.run.threadId,
        ownerAgentId: context.agentId,
        principalUserId: principal,
        question: 'Race coverage',
        nextSection: 0,
        reduceLevel: 1,
        reduceIndex: 0,
        summary: null,
        notes: [],
      },
    },
  })
  let release!: () => void
  let entered!: () => void
  const waiting = new Promise<void>(resolve => { entered = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const delayed = prisma.$extends({ query: { operationReceipt: { async updateMany({ args, query }) {
    if (typeof args.data.inputHash === 'string') { entered(); await gate }
    return query(args)
  } } } })
  const controls = DocumentReadControlsSchema.parse({ action: 'research', researchId: raceId })
  const second = researchDocumentStep({ ...context, prisma: delayed as unknown as PrismaClient }, row, controls)
  await waiting
  await researchDocumentStep(context, row, controls)
  release()
  await second
  const racedRow = await prisma.operationReceipt.findUniqueOrThrow({
    where: { scopeKind_scopeId_operationKey: { scopeKind: 'document_research', scopeId: row.id, operationKey: raceId } },
  })
  const raced = racedRow.payload as { nextSection?: number; notes?: unknown[] }
  assert.equal(raced.nextSection, 6, 'a later claim must continue after the committed prefix')
  assert.equal((Array.isArray(raced.notes) ? raced.notes : [])
    .filter((n) => Boolean(n) && typeof n === 'object' && (n as { level?: number }).level === 0).length, 2)
  await assert.rejects(researchDocumentStep({ ...context, agentId: randomUUID() }, row,
    DocumentReadControlsSchema.parse({ action: 'notes', researchId })), /not found/)
  await assert.rejects(researchDocumentStep({ ...context, run: { ...context.run, threadId: randomUUID() } }, row,
    DocumentReadControlsSchema.parse({ action: 'research', researchId })), /not found/)
})

runDatabaseTest('normalized indexing matches the legacy projection across Unicode and whitespace boundaries', async t => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `document-prefix-${randomUUID()}` } })
  t.after(async () => { await prisma.organization.delete({ where: { id: org.id } }); await prisma.$disconnect() })
  const file = await prisma.attachment.create({ data: { organizationId: org.id, storageKey: randomUUID(),
    filename: 'text.txt', mime: 'text/plain', sizeBytes: 1, kind: 'file' } })
  const extraction = await prisma.documentExtraction.create({ data: { organizationId: org.id,
    attachmentId: file.id, sourceKey: randomUUID(), revision: 'test' } })
  const fragments = [' \r', '\n\tA  \t', ' B\r', '\n\n\n', 'C 😀\u00a0', ' \n\n\n']
  let offset = 0
  for (const [i, text] of fragments.entries()) {
    const section = [...documentTextSections(text, i, offset)][0]!
    await prisma.documentSection.create({ data: { ...section, extractionId: extraction.id } })
    offset = section.endOffset
  }
  const boundary = await prisma.documentExtraction.create({ data: { organizationId: org.id,
    attachmentId: file.id, sourceKey: randomUUID(), revision: 'boundary', status: 'ready', totalSections: 2 } })
  const boundaryText = `${'x'.repeat(5_997)}invoice 100%_Číslo tail`
  await prisma.documentSection.createMany({ data: [...documentTextSections(boundaryText)].map(section =>
    ({ ...section, extractionId: boundary.id })) })
  const crossed = await readDocumentSections(prisma, boundary.id, { query: 'invoice 100%_Číslo' })
  assert.equal(crossed.totalMatches, 1)
  assert.equal(crossed.sections[0]!.index, 0)
  assert.match(crossed.sections[0]!.matchExcerpt!, /invoice 100%_Číslo/)
  assert.equal(crossed.sections[0]!.text, boundaryText.slice(0, 6_000), 'search must retain exact original section text')
  const nextOnly = await readDocumentSections(prisma, boundary.id, { query: '100%_Číslo' })
  assert.equal(nextOnly.totalMatches, 1, 'a match wholly in the next section must not count twice')
  assert.equal(nextOnly.sections[0]!.index, 1)
  const normalized = fragments.join('').replace(/\r\n?/g, '\n').replace(/[\t\f\v ]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n').trim()
  for (const max of [1, 5, 9, 500_000]) {
    assert.equal(await readNormalizedDocumentPrefix(prisma, extraction.id, max), normalized.slice(0, max))
  }
})

runDatabaseTest('spreadsheet preparation keeps its committed prefix through failure and leaves older reader receipts intact', async t => {
  const { spreadsheetParts, spreadsheetZip } = await import('../spreadsheet-fixture.js')
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `spreadsheet-resume-${randomUUID()}` } })
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { payload: { path: ['organizationId'], equals: org.id } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const rows = Array.from({ length: 600 }, (_, index) => `<row r="${index + 1}"><c r="A${index + 1}" t="inlineStr">
    <is><t>Original řádek ${index} 😀 ${'value'.repeat(60)}</t></is></c></row>`).join('')
  const bytes = spreadsheetZip(spreadsheetParts(rows))
  const file = await prisma.attachment.create({ data: { organizationId: org.id,
    storageKey: randomUUID(), filename: 'rows.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sizeBytes: bytes.length, kind: 'file' } })
  const source: DocumentSource = { kind: 'knowledge', pageId: randomUUID(), versionId: randomUUID(),
    allowExternalProcessing: false, origin: { userId: randomUUID(), teamId: randomUUID(), agentId: randomUUID(),
      runId: randomUUID(), actorId: 'document-test', actorType: 'system', requestId: randomUUID() } }
  const current = await prepareDocumentSections(prisma, file, source)
  const previous = await prisma.documentExtraction.create({ data: { organizationId: org.id,
    attachmentId: file.id, sourceKey: current.sourceKey, revision: 'sections-v1', status: 'failed', totalSections: 1,
    error: 'Old native reader failure' } })
  const oldPart = [...documentTextSections('Retained older reader part')][0]!
  await prisma.documentSection.create({ data: { ...oldPart, extractionId: previous.id } })
  assert.equal((await prepareDocumentSections(prisma, file, source)).id, current.id)
  let commits = 0
  const failing = prisma.$extends({ query: { documentSection: { async createMany({ args, query }) {
    if (++commits === 2) throw new Error('Simulated database interruption')
    return query(args)
  } } } })
  const fileService = { openStream: async () => ({ stream: Readable.from([bytes]) }) } as unknown as FileService
  const payload = { extractionId: current.id, organizationId: org.id, source }
  await assert.rejects(executeDocumentExtractJob({ prisma: failing as unknown as PrismaClient, fileService }, payload),
    /Simulated database interruption/)
  const interrupted = await readDocumentSections(prisma, current.id)
  assert.equal(interrupted.status, 'queued', 'the existing pending lease still advertises automatic retry')
  assert.equal((await prisma.documentExtraction.findUniqueOrThrow({ where: { id: current.id } })).status, 'failed')
  assert.equal(interrupted.totalSections, 1)
  assert.equal(interrupted.sections.length, 1)
  const firstHash = (await prisma.documentSection.findFirstOrThrow({ where: { extractionId: current.id } })).contentHash
  await executeDocumentExtractJob({ prisma, fileService }, payload)
  const complete = await readDocumentSections(prisma, current.id)
  assert.equal(complete.complete, true)
  assert.ok(complete.totalSections > 21)
  assert.equal((await prisma.documentSection.findFirstOrThrow({ where: { extractionId: current.id },
    orderBy: { sectionIndex: 'asc' } })).contentHash, firstHash)
  const tail = await readDocumentSections(prisma, current.id, { section: complete.totalSections - 1 })
  assert.match(tail.sections[0]!.text, /Original řádek 599/)
  assert.equal((await prisma.documentExtraction.findUniqueOrThrow({ where: { id: previous.id } })).status, 'failed')
  assert.equal((await prisma.documentSection.findFirstOrThrow({ where: { extractionId: previous.id } })).content,
    'Retained older reader part')
  assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: file.id } })).sizeBytes, BigInt(bytes.length))
})
