import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  restoreWorkspace,
  saveWorkspace,
} from '../.github/actions/install-dependencies/host-nvme-cache.mjs'

test('host NVMe workspace cache saves unpacked root node_modules and restores via top-level symlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-nvme-ws-'))
  try {
    const cacheDir = join(root, 'cache')
    const srcWs = join(root, 'ws-save')
    const dstWs = join(root, 'ws-restore')

    mkdirSync(join(srcWs, 'node_modules', 'lodash'), { recursive: true })
    mkdirSync(join(srcWs, 'node_modules', '@nessie', 'schemas'), { recursive: true })
    mkdirSync(join(srcWs, 'node_modules', '@prisma', 'client'), { recursive: true })
    mkdirSync(join(srcWs, 'node_modules', '.prisma', 'client'), { recursive: true })
    mkdirSync(join(srcWs, 'admin', 'node_modules', 'local-dep'), { recursive: true })
    mkdirSync(dstWs, { recursive: true })

    writeFileSync(join(srcWs, 'node_modules', 'lodash', 'index.js'), 'module.exports = 42\n')
    writeFileSync(join(srcWs, 'node_modules', '@nessie', 'schemas', 'index.js'), 'export const ok = true\n')
    writeFileSync(join(srcWs, 'node_modules', '@prisma', 'client', 'index.js'), 'export const p = 1\n')
    writeFileSync(join(srcWs, 'node_modules', '.prisma', 'client', 'gen.js'), 'ephemeral\n')
    writeFileSync(join(srcWs, 'admin', 'node_modules', 'local-dep', 'index.js'), 'local\n')

    const key = 'abc123def456'
    const save = saveWorkspace({
      cacheDir,
      key,
      workspaceRoot: srcWs,
      paths: ['node_modules', 'admin/node_modules'],
    })
    assert.equal(save.saved, true)

    // Ephemeral .prisma must not be kept in the shared unpacked store.
    assert.throws(() => lstatSync(join(cacheDir, `unpacked-v2-${key}`, 'node_modules', '.prisma')))

    // Second save for same key is a no-op.
    const dup = saveWorkspace({ cacheDir, key, workspaceRoot: srcWs, paths: ['node_modules'] })
    assert.equal(dup.saved, false)
    assert.equal(dup.reason, 'already-present')

    const restored = restoreWorkspace({ cacheDir, key, workspaceRoot: dstWs })
    assert.equal(restored.hit, true)
    assert.equal(restored.linkedCount, 1)

    // Third-party package is symlinked into the shared unpacked NVMe store.
    assert.equal(lstatSync(join(dstWs, 'node_modules', 'lodash')).isSymbolicLink(), true)
    assert.equal(readFileSync(join(dstWs, 'node_modules', 'lodash', 'index.js'), 'utf8'), 'module.exports = 42\n')

    // @nessie, @prisma, and sub-package node_modules stay real local files (not symlinks).
    assert.equal(lstatSync(join(dstWs, 'node_modules', '@nessie')).isSymbolicLink(), false)
    assert.equal(lstatSync(join(dstWs, 'node_modules', '@prisma')).isSymbolicLink(), false)
    assert.equal(lstatSync(join(dstWs, 'admin', 'node_modules', 'local-dep')).isSymbolicLink(), false)
    assert.equal(readFileSync(join(dstWs, 'admin', 'node_modules', 'local-dep', 'index.js'), 'utf8'), 'local\n')

    // Missing key returns hit=false.
    assert.deepEqual(restoreWorkspace({ cacheDir, key: 'missing', workspaceRoot: dstWs }), {
      hit: false,
      linkedCount: 0,
    })

    // Other candidates can save concurrently while this job still uses its restored links.
    utimesSync(join(cacheDir, `unpacked-v2-${key}`), 0, 0)
    for (const otherKey of ['later-lockfile', 'another-lockfile']) {
      assert.equal(saveWorkspace({ cacheDir, key: otherKey, workspaceRoot: srcWs }).saved, true)
    }
    assert.equal(readFileSync(join(dstWs, 'node_modules', 'lodash', 'index.js'), 'utf8'), 'module.exports = 42\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
