import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { makeDocx } from './docx-import-fixture.js'
import { importDocxAttachment, isDocxAttachment } from '../src/docx-import.js'


test('DOCX import preserves semantic content and inert images from exact stored bytes', async () => {
  const bytes = await makeDocx()
  const imported = await importDocxAttachment(async (id, organizationId) => {
    assert.equal(id, 'attachment'); assert.equal(organizationId, 'organization')
    return Readable.from(bytes)
  }, 'attachment', 'organization')
  assert.match(imported.body, /<h1>Project plan<\/h1>/)
  assert.match(imported.body, /<strong>Bold detail<\/strong>/)
  assert.match(imported.body, /<ul><li>First task<\/li><\/ul>/)
  assert.match(imported.body, /<table>.*<td>.*Owner/s)
  assert.match(imported.body, /<img src="data:image\/png;base64,/)
  assert.doesNotMatch(imported.body, /javascript:/)
  assert.deepEqual(Object.keys(imported), ['body'])
})

test('invalid, missing and excessively expanded DOCX files fail before a native page can be written', async () => {
  await assert.rejects(importDocxAttachment(async () => null, 'a', 'o'), /bytes were not found/)
  await assert.rejects(importDocxAttachment(async () => Readable.from('not a zip'), 'a', 'o'), /not a readable/)
  const bomb = await makeDocx(`<w:p><w:r><w:t>${'a'.repeat(33 * 1024 * 1024)}</w:t></w:r></w:p>`)
  await assert.rejects(importDocxAttachment(async () => Readable.from(bomb), 'a', 'o'), /32 MiB/)
})

test('DOCX classification uses structural file metadata', () => {
  assert.equal(isDocxAttachment({ filename: 'Report.DOCX', mime: 'application/octet-stream' }), true)
  assert.equal(isDocxAttachment({ filename: 'Report.doc', mime: 'application/msword' }), false)
})

test('Mammoth image failures reject the whole import rather than silently dropping images', async () => {
  const unsupported = await makeDocx('', 'image/svg+xml', Buffer.from('<svg/>'))
  await assert.rejects(importDocxAttachment(async () => Readable.from(unsupported), 'a', 'o'),
    /content that could not be imported/)
  const oversized = await makeDocx('', 'image/png', Buffer.alloc(5 * 1024 * 1024, 1))
  await assert.rejects(importDocxAttachment(async () => Readable.from(oversized), 'a', 'o'),
    /content that could not be imported/)
})
