import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const execute = promisify(execFile)
const script = fileURLToPath(new URL('../../infrastructure/docker/publish-admin-archive.sh', import.meta.url))
const shell = process.platform === 'win32'
  ? resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/bash.exe') : '/bin/sh'
const shellPath = (path) => path.replaceAll('\\', '/')

test('archive survives replacement containers, concurrent publication and a conflicting immutable object', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-admin-archive-'))
  try {
    const archive = join(root, 'persisted')
    const seed = async (name, objects) => {
      const path = join(root, name)
      await mkdir(join(path, 'objects'), { recursive: true })
      await mkdir(join(path, 'manifests'), { recursive: true })
      await mkdir(join(path, 'notes'), { recursive: true })
      for (const [name, bytes] of Object.entries(objects)) await writeFile(join(path, 'objects', name), bytes)
      await writeFile(join(path, 'manifests', `${name}.json`), JSON.stringify(Object.keys(objects)))
      await writeFile(join(path, 'notes', `${name}.json`), JSON.stringify({ version: name, months: [] }))
      return path
    }
    const publish = (seed) => execute(shell, [shellPath(script)], { env: { ...process.env,
      NESSIE_ADMIN_ARCHIVE_SEED: shellPath(seed), NESSIE_ADMIN_ARCHIVE_PATH: shellPath(archive),
    } })
    const a = await seed('a', { 'shared.js': 'shared', 'a.js': 'first release' })
    const b = await seed('b', { 'shared.js': 'shared', 'b.js': 'second release' })
    await publish(a)
    await Promise.all([publish(b), publish(b)])
    assert.deepEqual((await readdir(join(archive, 'objects'))).sort(), ['a.js', 'b.js', 'shared.js'])
    assert.deepEqual((await readdir(join(archive, 'manifests'))).sort(), ['a.json', 'b.json'])
    assert.deepEqual((await readdir(join(archive, 'notes'))).sort(), ['a.json', 'b.json'])
    assert.equal(await readFile(join(archive, 'objects/a.js'), 'utf8'), 'first release')
    const conflict = await seed('conflict', { 'shared.js': 'changed immutable object' })
    await assert.rejects(publish(conflict), /immutable admin release file/)
    assert.equal(await readFile(join(archive, 'objects/shared.js'), 'utf8'), 'shared')
    assert.deepEqual((await readdir(join(archive, 'manifests'))).sort(), ['a.json', 'b.json'])
    assert.deepEqual((await readdir(archive)).sort(), ['manifests', 'notes', 'objects'])
  } finally { await rm(root, { recursive: true, force: true }) }
})
