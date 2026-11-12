import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadConfig } from '@nessie/config'
import { assertExternalStorage, migrateLegacyStorageOnce, migrateLocalStorage } from './local-storage.js'

test('two disposable checkouts use canonical storage and copied uploads survive source removal', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-cli-blobs-'))
  try {
    const first = join(root, 'first')
    const second = join(root, 'second')
    const source = join(first, '.nessie', 'storage')
    const destination = join(root, 'durable')
    mkdirSync(source, { recursive: true })
    mkdirSync(second)
    writeFileSync(join(source, 'upload'), 'saved bytes')
    const options = { argv: [], env: { NESSIE_STORAGE_LOCAL_PATH: destination } }
    const a = loadConfig({ ...options, cwd: first }).storage.localPath!
    const b = loadConfig({ ...options, cwd: second }).storage.localPath!
    assert.equal(a, b)
    assert.equal(loadConfig({ argv: [], env: {}, cwd: first }).storage.localPath,
      loadConfig({ argv: [], env: {}, cwd: second }).storage.localPath)
    assert.equal(migrateLocalStorage(source, a), 1)
    assert.equal(migrateLocalStorage(source, a), 0)
    assert.equal(readFileSync(join(source, 'upload'), 'utf8'), 'saved bytes')
    rmSync(first, { recursive: true })
    assert.equal(readFileSync(join(b, 'upload'), 'utf8'), 'saved bytes')
    assertExternalStorage(a, second)
    assert.throws(() => assertExternalStorage(join(second, 'storage'), second), /outside/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('interrupted copies retry and collisions preserve both originals', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-cli-copy-'))
  try {
    const source = join(root, 'source')
    const destination = join(root, 'destination')
    mkdirSync(source)
    mkdirSync(join(destination, '.nessie-migration'), { recursive: true })
    writeFileSync(join(destination, '.nessie-migration', 'interrupted'), 'partial')
    writeFileSync(join(source, 'upload'), 'original')
    assert.equal(migrateLocalStorage(source, destination), 1)
    writeFileSync(join(source, 'upload'), 'different')
    assert.throws(() => migrateLocalStorage(source, destination), /different bytes/)
    assert.equal(readFileSync(join(destination, 'upload'), 'utf8'), 'original')
    assert.equal(readFileSync(join(source, 'upload'), 'utf8'), 'different')
    assert.ok(existsSync(join(destination, '.nessie-migration', 'interrupted')))
    assert.throws(() => migrateLocalStorage(source, join(source, 'nested')), /overlap/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('completed automatic migration never resurrects subsequently deleted uploads', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-cli-receipt-'))
  try {
    const source = join(root, 'old')
    const destination = join(root, 'new')
    const receipts = join(root, 'receipts')
    mkdirSync(source)
    writeFileSync(join(source, 'upload'), 'bytes')
    assert.equal(migrateLegacyStorageOnce(source, destination, receipts), 1)
    rmSync(join(destination, 'upload'))
    assert.equal(migrateLegacyStorageOnce(source, destination, receipts), 0)
    assert.equal(existsSync(join(destination, 'upload')), false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('read-only originals remain read-only after a flushed copy', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-cli-readonly-'))
  const source = join(root, 'source')
  const destination = join(root, 'destination')
  const original = join(source, 'upload')
  mkdirSync(source)
  writeFileSync(original, 'read-only original')
  chmodSync(original, 0o444)
  try {
    assert.equal(migrateLocalStorage(source, destination), 1)
    assert.equal(readFileSync(join(destination, 'upload'), 'utf8'), 'read-only original')
    assert.equal(readFileSync(original, 'utf8'), 'read-only original')
    assert.equal(statSync(original).mode & 0o200, 0)
  } finally {
    chmodSync(original, 0o600)
    rmSync(root, { recursive: true, force: true })
  }
})
