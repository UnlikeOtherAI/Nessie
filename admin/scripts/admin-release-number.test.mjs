import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, rm, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const execute = promisify(execFile)
const script = fileURLToPath(new URL('../../infrastructure/docker/number-admin-release.sh', import.meta.url))

test('deployment allocates SemVer once per bundle across replicas, restarts, rollback and recovery', {
  skip: process.platform !== 'linux' && 'Requires the production POSIX shell and kernel flock; run on Linux',
}, async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-admin-versions-'))
  const archive = join(root, 'archive')
  const seed = async (id, base = '1.0.0') => {
    const path = join(root, id)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'release-id'), id.repeat(64))
    await writeFile(join(path, 'release-base'), base)
    await writeFile(join(path, 'current.json'), JSON.stringify({ schema: 1, version: id.repeat(64), manifestSha256: 'f'.repeat(64) }))
    return path
  }
  const deploy = async (seed) => {
    await mkdir(join(archive, '.public/notes'), { recursive: true })
    const id = await readFile(join(seed, 'release-id'), 'utf8')
    await writeFile(join(archive, '.public/notes', id + '.json'), '{"schema":1,"audience":"system","months":[]}')
    const pointer = join(seed, 'pointer.json')
    await execute('/bin/sh', [script], { env: { ...process.env,
      NESSIE_ADMIN_ARCHIVE_SEED: seed, NESSIE_ADMIN_ARCHIVE_PATH: archive, NESSIE_ADMIN_VERSION_POINTER: pointer,
    } })
    const result = JSON.parse(await readFile(pointer, 'utf8'))
    assert.equal(result.manifestSha256, 'f'.repeat(64), 'numbering preserves verified manifest identity')
    assert.equal(JSON.parse(await readFile(join(archive, 'releases', `${result.version}.json`))).releaseVersion,
      result.releaseVersion)
    return result.releaseVersion
  }
  const history = async () => JSON.parse(await readFile(join(archive, 'release-history.json'), 'utf8'))
  try {
    const a = await seed('a')
    assert.equal(await deploy(a), '1.0.0')
    const b = await seed('b')
    assert.deepEqual(await Promise.all(Array.from({ length: 12 }, () => deploy(b))), Array(12).fill('1.0.1'))
    assert.equal(await deploy(a), '1.0.0', 'unchanged images and rollback retain their number')
    assert.equal(await deploy(await seed('c', '1.1.0')), '1.1.0')
    assert.equal(await deploy(await seed('d')), '1.1.1', 'stale branch bases cannot reset the deployed series')
    const e = await seed('e', '2.0.0')
    assert.equal(await deploy(e), '2.0.0')
    await unlink(join(archive, 'releases', `${'e'.repeat(64)}.json`))
    assert.equal(await deploy(await seed('f')), '2.0.1')
    assert.deepEqual((await history()).releases.map((release) => release.releaseVersion),
      ['2.0.1', '1.1.1', '1.1.0', '1.0.1', '1.0.0'], 'an unfinished allocation is omitted from the history')
    assert.equal(await deploy(e), '2.0.0', 'a crash after ledger commit repairs metadata without consuming a number')
    assert.equal(await deploy(a), '1.0.0')
    assert.deepEqual(await history(), {
      schema: 1,
      releases: [
        ['f', '2.0.1'], ['e', '2.0.0'], ['d', '1.1.1'], ['c', '1.1.0'], ['b', '1.0.1'], ['a', '1.0.0'],
      ].map(([id, releaseVersion]) => ({ schema: 1, version: id.repeat(64), releaseVersion })),
    }, 'repair and rollback keep each release in its original position')
    const ledger = await readFile(join(archive, '.release-ledger'), 'utf8')
    await unlink(join(archive, '.release-ledger'))
    await assert.rejects(deploy(b), /without their ledger/)
    await writeFile(join(archive, '.release-ledger'), `${ledger}${'a'.repeat(64)} 2.0.2\n`)
    await assert.rejects(deploy(b), 'duplicate identities fail closed')
    await writeFile(join(archive, '.release-ledger'), 'corrupt state\n')
    await assert.rejects(deploy(b), 'invalid state fails closed')
  } finally { await rm(root, { recursive: true, force: true }) }
})
