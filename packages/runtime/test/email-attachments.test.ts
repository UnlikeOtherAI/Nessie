import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import type { Attachment, PrismaClient } from '@prisma/client'

import { loadEmailAttachments, EmailAttachmentError } from '../src/email-attachments.js'
import type { FileService } from '../src/files/index.js'

const first = { id: 'one', organizationId: 'org', filename: 'report.pdf', mime: 'application/pdf',
  sizeBytes: 4n } as Attachment
const second = { ...first, id: 'two', filename: 'data.csv', mime: 'text/csv' }
const reader = (rows: Attachment[], content = Buffer.from([0, 1, 254, 255])) => {
  const opened: string[] = []
  const prisma = { attachment: { findMany: async () => rows } } as unknown as PrismaClient
  const files = { openStream: async (id: string) => {
    opened.push(id)
    return { attachment: rows.find((file) => file.id === id), stream: Readable.from(content) }
  } } as FileService
  return { deps: { prisma, files }, opened }
}

test('email files preserve binary bytes, names, MIME types and requested ordering', async () => {
  const { deps, opened } = reader([first, second])
  const authorized: string[] = []
  const files = await loadEmailAttachments(deps, { organizationId: 'org', attachmentIds: ['two', 'one'],
    authorize: async (file) => { authorized.push(file.id); assert.equal(opened.length, 0) } })
  assert.deepEqual(authorized, ['one', 'two'])
  assert.deepEqual(files.map((file) => file.filename), ['data.csv', 'report.pdf'])
  assert.deepEqual(files[0]!.bytes, Buffer.from([0, 1, 254, 255]))
})

test('inaccessible, missing and excessive selections never open a file', async () => {
  for (const rows of [[], [first], [{ ...first, sizeBytes: 26n * 1024n * 1024n }]]) {
    const { deps, opened } = reader(rows)
    await assert.rejects(loadEmailAttachments(deps, { organizationId: 'org', attachmentIds: ['one'],
      authorize: async () => { throw new Error('not allowed') } }))
    assert.deepEqual(opened, [])
  }
})

test('truncated bytes and duplicate file IDs are rejected rather than silently sent', async () => {
  const { deps } = reader([first], Buffer.from('bad'))
  for (const ids of [['one'], ['one', 'one']]) {
    await assert.rejects(loadEmailAttachments(deps, { organizationId: 'org', attachmentIds: ids,
      authorize: async () => {} }), EmailAttachmentError)
  }
})
