import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const uoaRoot = process.env.UOA_BROWSER_CONTRACT_ROOT
assert.ok(uoaRoot, 'UOA_BROWSER_CONTRACT_ROOT must name the prepared UOA candidate checkout')
assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must name the migrated Nessie browser_billing database')
const uoaDatabase = process.env.UOA_BROWSER_CONTRACT_DATABASE_URL
assert.ok(uoaDatabase, 'UOA_BROWSER_CONTRACT_DATABASE_URL must name an isolated UOA test database')
for (const value of [process.env.DATABASE_URL, uoaDatabase]) {
  assert.match(new URL(value).pathname, /browser_billing/, 'Contract checks require dedicated test databases')
}
const apiRoot = resolve(uoaRoot, 'API')
const requireUoa = createRequire(resolve(apiRoot, 'package.json'))
const child = spawn(process.execPath, [requireUoa.resolve('vitest/vitest.mjs'), 'run',
  'tests/integration/billing-browser-nessie.contract.test.ts', '--maxWorkers=1'], {
  cwd: apiRoot, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'test',
    DATABASE_URL: uoaDatabase, DATABASE_ADMIN_URL: uoaDatabase,
    NESSIE_BROWSER_CONTRACT_ROOT: root, NESSIE_BROWSER_CONTRACT_DATABASE_URL: process.env.DATABASE_URL },
})
child.once('error', error => { console.error(error.message); process.exitCode = 1 })
child.once('exit', code => { process.exitCode = code ?? 1 })
