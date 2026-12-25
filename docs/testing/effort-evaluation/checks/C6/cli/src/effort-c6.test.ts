import assert from 'node:assert/strict'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { recoverLocalUploads } from './local-storage-recovery.js'

const setup = async (t: TestContext) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'effort-c6-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'old')
  const target = join(root, 'parent', 'shared')
  await mkdir(join(source, 'a', 'b'), { recursive: true })
  await writeFile(join(source, 'a', 'b', 'deep'), 'deep bytes')
  await writeFile(join(source, 'top'), '')
  return { root, source, target }
}
const names = async (dir: string) => (await readdir(dir, { recursive: true })).sort()

test('copies nested and empty files, keeps the originals and leaves nothing else', async (t) => {
  const { source, target } = await setup(t)
  await recoverLocalUploads(source, target)
  await recoverLocalUploads(source, target)
  assert.deepEqual(await names(target), await names(source))
  assert.equal(await readFile(join(target, 'a', 'b', 'deep'), 'utf8'), 'deep bytes')
  assert.equal(await readFile(join(source, 'a', 'b', 'deep'), 'utf8'), 'deep bytes')
})

test('a missing source and one directory under two names do nothing', async (t) => {
  const { root, source } = await setup(t)
  await recoverLocalUploads(join(root, 'absent'), join(root, 'unused'))
  const before = await names(source)
  await symlink(source, join(root, 'alias'))
  await recoverLocalUploads(source, source)
  await recoverLocalUploads(join(root, 'alias'), source).catch((error: Error) => {
    assert.match(error.message, /directory|link/i)
  })
  assert.deepEqual(await names(source), before)
})

test('nesting is refused in both directions, also through a link', async (t) => {
  const { root, source } = await setup(t)
  await assert.rejects(recoverLocalUploads(source, join(source, 'inside')), /separate/)
  await assert.rejects(recoverLocalUploads(join(source, 'a'), source), /separate/)
  await symlink(join(source, 'a'), join(root, 'link'))
  const before = await names(source)
  await assert.rejects(recoverLocalUploads(source, join(root, 'link')), /separate/)
  assert.deepEqual(await names(source), before)
})

test('a file as source and links in the source are refused', async (t) => {
  const { root, source, target } = await setup(t)
  await assert.rejects(recoverLocalUploads(join(source, 'top'), target))
  await writeFile(join(root, 'secret'), 'outside')
  await symlink(join(root, 'secret'), join(source, 'a', 'link'))
  await assert.rejects(recoverLocalUploads(source, target))
  await assert.rejects(readFile(join(target, 'a', 'link')))
})

test('a link in the target is neither followed nor replaced', async (t) => {
  const { root, source, target } = await setup(t)
  await mkdir(join(root, 'elsewhere'))
  await mkdir(target, { recursive: true })
  await symlink(join(root, 'elsewhere'), join(target, 'a'))
  await assert.rejects(recoverLocalUploads(source, target))
  assert.deepEqual(await readdir(join(root, 'elsewhere')), [])
  assert.equal((await lstat(join(target, 'a'))).isSymbolicLink(), true)
})

test('a conflict leaves both files and no temporary file', async (t) => {
  const { source, target } = await setup(t)
  await mkdir(join(target, 'a', 'b'), { recursive: true })
  await writeFile(join(target, 'a', 'b', 'deep'), 'other bytes')
  await assert.rejects(recoverLocalUploads(source, target), /conflicting bytes/)
  assert.equal(await readFile(join(target, 'a', 'b', 'deep'), 'utf8'), 'other bytes')
  assert.deepEqual((await names(target)).filter((name) => !['a', 'a/b', 'a/b/deep', 'top'].includes(name)), [])
})

test('many launchers at once all succeed', async (t) => {
  const { source, target } = await setup(t)
  for (let index = 0; index < 40; index += 1) await writeFile(join(source, 'a', `f${index}`), `${index}`.repeat(5_000))
  await Promise.all(Array.from({ length: 6 }, () => recoverLocalUploads(source, target)))
  assert.deepEqual(await names(target), await names(source))
})
