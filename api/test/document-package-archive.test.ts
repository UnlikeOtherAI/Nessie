import test from 'node:test'
import assert from 'node:assert/strict'
import AdmZip from 'adm-zip'
import type { DocumentPackage } from '@nessie/schemas'
import { exportDocumentPackage, importDocumentPackage } from '../src/services/document-package-archive.js'

const content: DocumentPackage = { formatVersion: 1, type: 'wireframe', settings: { mode: 'line' }, files: {
  'content/pages/home.yaml': 'documentType: page\nid: home\n',
  'content/components.yaml': 'footer: Příliš žluťoučký kůň\n',
} }

test('standard ZIP round trip keeps UTF-8 YAML paths, bytes and shared display setting', () => {
  const bytes = exportDocumentPackage(content)
  assert.deepEqual(bytes.subarray(0, 2), Buffer.from('PK'))
  const archive = new AdmZip(bytes)
  assert.deepEqual(archive.getEntries().map(entry => entry.entryName).sort(),
    ['content/components.yaml', 'content/pages/home.yaml', 'package.json'])
  assert.deepEqual(importDocumentPackage(bytes), content)
})
test('valid multilingual content round trips when UTF-8 bytes exceed its character count', () => {
  const multilingual = { ...content, files: { ...content.files } }
  for (let index = 0; index < 16; index++) {
    multilingual.files[`content/pages/page-${index}.yaml`] = `title: ${'頁'.repeat(100_000)}\n`
  }
  assert.deepEqual(importDocumentPackage(exportDocumentPackage(multilingual)), multilingual)
})
test('refuses unsupported assets, invalid UTF-8, links and missing manifest', () => {
  for (const [path, data] of [['content/evil.js', Buffer.from('alert(1)')],
    ['content/invalid.yaml', Buffer.from([0xff, 0xfe])]] as const) {
    const archive = new AdmZip(exportDocumentPackage(content))
    archive.addFile(path, data)
    assert.throws(() => importDocumentPackage(archive.toBuffer()))
  }
  const links = new AdmZip(exportDocumentPackage(content))
  links.addFile('content/link.yaml', Buffer.from('/etc/passwd'))
  // addFile's attr argument accepts permissions only and always creates a
  // regular file. Set the central-directory type to model an actual symlink.
  links.getEntry('content/link.yaml')!.attr = (0xa1ff << 16) >>> 0
  assert.throws(() => importDocumentPackage(links.toBuffer()))
  const missing = new AdmZip(exportDocumentPackage(content)); missing.deleteFile('package.json')
  assert.throws(() => importDocumentPackage(missing.toBuffer()), /package.json/)
})
test('refuses traversal and duplicate paths before treating entries as logical files', () => {
  const archive = new AdmZip(exportDocumentPackage(content))
  archive.addFile('content/pages/aaaa.yaml', Buffer.from('page: a'))
  const replaceName = (from: string, to: string) => {
    assert.equal(from.length, to.length)
    const bytes = archive.toBuffer()
    for (let offset = bytes.indexOf(from); offset !== -1; offset = bytes.indexOf(from)) bytes.write(to, offset)
    return bytes
  }
  assert.throws(() => importDocumentPackage(replaceName('content/pages/aaaa.yaml', 'content/pages/../a.yaml')))
  assert.throws(() => importDocumentPackage(replaceName('content/pages/aaaa.yaml', 'content/pages/home.yaml')))
})
test('compressed expansion and forged central-directory sizes are bounded', () => {
  const archive = new AdmZip(exportDocumentPackage(content))
  archive.addFile('content/bomb.yaml', Buffer.alloc(2 * 1024 * 1024, 65))
  assert.throws(() => importDocumentPackage(archive.toBuffer()))
  const bytes = archive.toBuffer()
  for (let offset = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); offset !== -1;
    offset = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), offset + 4)) {
    if (bytes.subarray(offset + 46, offset + 63).toString() === 'content/bomb.yaml') bytes.writeUInt32LE(10, offset + 24)
  }
  assert.throws(() => importDocumentPackage(bytes))
})
