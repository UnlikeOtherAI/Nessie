import assert from 'node:assert/strict'
import test from 'node:test'
import AdmZip from 'adm-zip'
import { crc32 } from 'node:zlib'
import { listZipEntries, readZipEntryText, ZIP_ENTRY_PEEK_MAX_BYTES } from '../src/lib/zip.js'

const storedArchive = (body: Buffer) => {
  const name = Buffer.from('stored.txt'), local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt32LE(crc32(body), 14)
  local.writeUInt32LE(body.length, 18)
  local.writeUInt32LE(body.length, 22)
  local.writeUInt16LE(name.length, 26)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt32LE(crc32(body), 16)
  central.writeUInt32LE(body.length, 20)
  central.writeUInt32LE(body.length, 24)
  central.writeUInt16LE(name.length, 28)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(central.length + name.length, 12)
  end.writeUInt32LE(local.length + name.length + body.length, 16)
  return Buffer.concat([local, name, body, central, name, end])
}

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
  const text = 'Příliš žluťoučký 🦕'
  const stored = storedArchive(Buffer.from(text))
  assert.deepEqual(await readZipEntryText(stored, 'stored.txt'), { text, truncated: false })
  assert.deepEqual(listZipEntries(stored).map(({ name, size, isDirectory }) => ({ name, size, isDirectory })),
    [{ name: 'stored.txt', size: Buffer.byteLength(text), isDirectory: false }])
  const zip = new AdmZip()
  zip.addFile('small.txt', Buffer.from(text))
  zip.addFile('folder/', Buffer.alloc(0))
  assert.deepEqual(await readZipEntryText(zip.toBuffer(), 'small.txt'), { text, truncated: false })
  assert.equal(await readZipEntryText(zip.toBuffer(), 'absent.txt'), null)
  assert.equal(await readZipEntryText(zip.toBuffer(), 'folder/'), null)
})

test('complete previews validate size and CRC while encrypted or unsupported entries are refused', async () => {
  const valid = storedArchive(Buffer.from('Whole small entry'))
  const central = valid.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  for (const corruption of ['crc', 'size', 'encrypted', 'method'] as const) {
    const archive = Buffer.from(valid)
    if (corruption === 'crc') archive.writeUInt32LE(0, central + 16)
    if (corruption === 'size') archive.writeUInt32LE(123, central + 24)
    if (corruption === 'encrypted') archive.writeUInt16LE(1, central + 8)
    if (corruption === 'method') archive.writeUInt16LE(99, central + 10)
    await assert.rejects(readZipEntryText(archive, 'stored.txt'))
  }
})
