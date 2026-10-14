import assert from 'node:assert/strict'
import test from 'node:test'
import AdmZip from 'adm-zip'
import { readZipEntryText, ZIP_ENTRY_PEEK_MAX_BYTES } from '../src/lib/zip.js'

test('large text entries retain their prefix without calling the full decompressor', async (t) => {
  const zip = new AdmZip()
  zip.addFile('large.txt', Buffer.from('x'.repeat(32 * 1024 * 1024)))
  const archive = zip.toBuffer()
  // Alter both declared expanded lengths: a central-directory size guard
  // alone cannot bound an attacker-controlled compressed stream.
  archive.writeUInt32LE(1, 22)
  const directory = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  archive.writeUInt32LE(1, directory + 24)
  const originalAllocate = Buffer.alloc
  const allocations: number[] = []
  t.mock.method(Buffer, 'alloc', (size: number) => {
    allocations.push(size)
    assert.ok(size <= ZIP_ENTRY_PEEK_MAX_BYTES + 1, 'preview cannot allocate the declared full expansion')
    return originalAllocate(size)
  })
  const preview = await readZipEntryText(archive, 'large.txt')
  assert.equal(preview?.text, 'x'.repeat(ZIP_ENTRY_PEEK_MAX_BYTES))
  assert.equal(preview?.truncated, true)
  assert.ok(allocations.every((size) => size <= ZIP_ENTRY_PEEK_MAX_BYTES + 1))
})

test('stored and deflated normal text previews keep their content and missing entries remain absent', async () => {
  const zip = new AdmZip()
  zip.addFile('small.txt', Buffer.from('Příliš žluťoučký 🦕'))
  assert.deepEqual(await readZipEntryText(zip.toBuffer(), 'small.txt'), { text: 'Příliš žluťoučký 🦕', truncated: false })
  assert.equal(await readZipEntryText(zip.toBuffer(), 'absent.txt'), null)
})
