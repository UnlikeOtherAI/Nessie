import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

test('durability gate rejects a launcher that overrides the canonical upload store', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-state-gate-'))
  const put = (name, text) => {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  try {
    put('scripts/lint-local-state-paths.mjs', readFileSync(new URL('./lint-local-state-paths.mjs', import.meta.url)))
    put('packages/config/src/config-loader.ts', "const LOCAL_STORAGE_PATH = join(homedir(), '.nessie', 'storage')")
    put('packages/runtime/src/storage/index.ts', "const DEFAULT_LOCAL_PATH = join(homedir(), '.nessie', 'storage')")
    const keys = "resolve(homedir(), '.nessie', 'local-keys')"
    put('cli/src/local-config.ts', `localPath: baseConfig.storage.localPath\n${keys}`)
    const run = () => spawnSync(process.execPath, [join(root, 'scripts/lint-local-state-paths.mjs')], {
      encoding: 'utf8',
    })
    assert.equal(run().status, 0)
    put('cli/src/local-config.ts', `localPath: paths.storageDir\n${keys}`)
    assert.notEqual(run().status, 0)
    assert.match(run().stderr, /canonical configured storage/)
    put('cli/src/local-config.ts', `localPath: baseConfig.storage.localPath\ndockerDataDir: 'old'\n${keys}`)
    assert.notEqual(run().status, 0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
