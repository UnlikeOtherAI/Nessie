import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { recoverLocalUploads } from './local-storage-recovery.js'

test('two local launchers recover old bytes without replacing a shared object', async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'nessie-recovery-'))
  t.after(() => rm(fixture, { recursive: true, force: true }))
  const source = join(fixture, 'checkout', '.nessie', 'storage')
  const shared = join(fixture, 'shared')
  await mkdir(join(source, 'documents'), { recursive: true })
  const name = join('documents', 'a')
  await writeFile(join(source, name), 'original')
  await Promise.all([recoverLocalUploads(source, shared), recoverLocalUploads(source, shared)])
  assert.equal(await readFile(join(shared, name), 'utf8'), 'original')
  await writeFile(join(source, name), 'different')
  await assert.rejects(recoverLocalUploads(source, shared), /conflicting bytes/)
  assert.equal(await readFile(join(shared, name), 'utf8'), 'original')
  assert.equal(await readFile(join(source, name), 'utf8'), 'different')
  await assert.rejects(recoverLocalUploads(source, join(source, 'nested')), /separate/)
})
