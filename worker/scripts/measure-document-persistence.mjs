import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { PrismaClient } from '@prisma/client'
import { prepareDocumentSections, readDocumentSections } from '@nessie/knowledge'
import { executeDocumentExtractJob } from '../src/control/document-extract.ts'

// Exclusive migrated verification database only. No file contents or source names are logged.
if (!new URL(process.env.DATABASE_URL ?? '').pathname.includes('document_stream')) {
  throw new Error('Use a dedicated database whose name includes document_stream.')
}
const path = process.argv[2]
if (!path) throw new Error('Pass a local XLSX source path.')
const prisma = new PrismaClient()
const org = await prisma.organization.create({ data: { name: `stream-proof-${randomUUID()}` } })
let monitor
try {
  const file = await prisma.attachment.create({ data: { organizationId: org.id, filename: 'source.xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'file',
    sizeBytes: (await stat(path)).size, storageKey: randomUUID() } })
  const source = { kind: 'knowledge', pageId: randomUUID(), versionId: randomUUID(), allowExternalProcessing: false,
    origin: { userId: randomUUID(), teamId: randomUUID(), agentId: randomUUID(), runId: randomUUID(),
      actorId: 'document-stream-proof', actorType: 'system', requestId: randomUUID() } }
  const extraction = await prepareDocumentSections(prisma, file, source)
  const start = performance.now()
  let firstPersistedMs = null
  let partialVisible = false
  let polling = false
  monitor = setInterval(() => {
    if (polling) return
    polling = true
    void prisma.documentExtraction.findUniqueOrThrow({ where: { id: extraction.id } }).then(row => {
      if (row.totalSections > 0 && row.status === 'processing') {
        firstPersistedMs ??= Math.round(performance.now() - start)
        partialVisible = true
      }
    }).finally(() => { polling = false })
  }, 100)
  await executeDocumentExtractJob({ prisma, fileService: {
    openStream: async () => ({ stream: createReadStream(path), attachment: file }),
  } }, { extractionId: extraction.id, organizationId: org.id, source })
  clearInterval(monitor)
  const elapsedMs = Math.round(performance.now() - start)
  const first = await readDocumentSections(prisma, extraction.id)
  const last = await readDocumentSections(prisma, extraction.id, { section: first.totalSections - 1 })
  assert.equal(first.complete, true)
  assert.equal(first.sections.length, 1)
  assert.equal(last.sections.length, 1)
  assert.equal(last.nextSection, null)
  assert.equal(partialVisible, true)
  const digest = createHash('sha256')
  let cursor = 0
  let characters = 0
  while (true) {
    const parts = await prisma.documentSection.findMany({ where: { extractionId: extraction.id,
      sectionIndex: { gte: cursor } }, orderBy: { sectionIndex: 'asc' }, take: 20 })
    if (!parts.length) break
    for (const part of parts) { digest.update(part.content); characters += part.endOffset - part.startOffset }
    cursor = parts.at(-1).sectionIndex + 1
  }
  console.log(JSON.stringify({ firstPersistedMs, elapsedMs, partialVisible, sections: first.totalSections,
    firstPageSections: first.sections.length, lastPageSections: last.sections.length, characters,
    sha256: digest.digest('hex'), complete: first.complete }))
} finally {
  clearInterval(monitor)
  await prisma.queueJob.deleteMany({ where: { payload: { path: ['organizationId'], equals: org.id } } })
  await prisma.organization.delete({ where: { id: org.id } })
  await prisma.$disconnect()
}
