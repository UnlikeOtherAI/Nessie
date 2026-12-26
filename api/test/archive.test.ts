import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, symlink, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { archiveFolderName } from '@nessie/schemas'
import { archiveKind, readArchive, readArchiveEntry } from '../src/lib/archive.js'
import { listZipEntries } from '../src/lib/zip.js'
import AdmZip from 'adm-zip'

test('archive extensions and standalone gzip', async () => {
  for (const name of ['a.zip', 'a.rar', 'a.tar', 'a.tar.gz', 'a.tgz', 'a.tar.bz2',
    'a.tbz2', 'a.tar.xz', 'a.txz', 'a.7z', 'a.gz']) {
    assert.ok(archiveKind(name), name)
  }
  assert.equal(archiveFolderName('report.tar.gz'), 'report')
  assert.equal(archiveFolderName('report.tar.xz'), 'report')
  const result = await readArchive('notes.txt.gz', gzipSync('hello'), true)
  assert.equal(result.entries[0]?.name, 'notes.txt')
  assert.equal(result.files.get('notes.txt')?.toString(), 'hello')
})

const archiveCommand = process.platform === 'win32' ? 'tar' : 'bsdtar'
const hasLibarchive = (() => {
  try { return execFileSync(archiveCommand, ['--version']).toString().includes('bsdtar') } catch { return false }
})()

test('ZIP and TAR list and extract nested files', { skip: !hasLibarchive }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-archive-test-'))
  try {
    await mkdir(join(dir, 'nested'))
    await writeFile(join(dir, 'nested', 'hello.txt'), 'hello')
    await mkdir(join(dir, 'nested', 'deeper folder'))
    await writeFile(join(dir, 'nested', 'deeper folder', 'large.txt'), 'z'.repeat(300 * 1024))
    await writeFile(join(dir, 'nested', 'empty.txt'), '')
    for (const format of ['zip', 'tar']) {
      const archive = join(dir, `sample.${format}`)
      execFileSync(archiveCommand, ['-cf', archive, '--format', format === 'zip' ? 'zip' : 'ustar',
        '-C', dir, 'nested'])
      const bytes = await readFile(archive)
      const listing = await readArchive(`sample.${format}`, bytes)
      assert.deepEqual(listing.entries.map((entry) => entry.name).sort(), [
        'nested/', 'nested/deeper folder/', 'nested/deeper folder/large.txt', 'nested/empty.txt', 'nested/hello.txt',
      ])
      const extracted = await readArchive(`sample.${format}`, bytes, true)
      const filenames = listing.entries.filter((entry) => !entry.isDirectory).map(({ name }) => name)
      assert.deepEqual([...extracted.files.keys()], filenames)
      assert.equal(extracted.files.get('nested/hello.txt')?.toString(), 'hello')
      assert.equal(extracted.files.get('nested/empty.txt')?.length, 0)
      assert.equal(extracted.files.get('nested/deeper folder/large.txt')?.toString(), 'z'.repeat(300 * 1024))
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('archive links cannot become document files', { skip: !hasLibarchive }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-archive-link-test-'))
  try {
    await writeFile(join(dir, 'target.txt'), 'text')
    await symlink('target.txt', join(dir, 'link.txt'))
    const archive = join(dir, 'links.tar')
    execFileSync(archiveCommand, ['-cf', archive, '-C', dir, 'link.txt'])
    await assert.rejects(readArchive('links.tar', await readFile(archive)))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('tar archives with a dot root show ordinary member paths', { skip: !hasLibarchive }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-archive-dot-test-'))
  try {
    await mkdir(join(dir, 'contents'))
    await writeFile(join(dir, 'contents', 'note.txt'), 'note')
    const archive = join(dir, 'dot.tar')
    execFileSync(archiveCommand, ['-cf', archive, '-C', join(dir, 'contents'), '.'])
    const result = await readArchive('dot.tar', await readFile(archive), true)
    assert.deepEqual(result.entries.map((entry) => entry.name), ['note.txt'])
    assert.equal(result.files.get('note.txt')?.toString(), 'note')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('readArchiveEntry previews a bounded prefix of gzip and rejects oversized zip listings', async () => {
  const gz = gzipSync('a'.repeat(1024))
  const preview = await readArchiveEntry('big.txt.gz', gz, 'big.txt', 100)
  assert.deepEqual(preview, { text: 'a'.repeat(100), truncated: true })
  assert.equal(await readArchiveEntry('big.txt.gz', gz, 'other.txt', 100), null)

  const zip = new AdmZip()
  for (let i = 0; i < 1001; i += 1) {
    zip.addFile(`f${i}.txt`, Buffer.from('x'))
  }
  assert.throws(() => listZipEntries(zip.toBuffer()), /entry limit exceeded/i)
})
