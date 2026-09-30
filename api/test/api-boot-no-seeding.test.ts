import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

/** Route construction owns no BOOT or global reconciliation; actual process proof is separate. */
const bootSource = readFileSync(
  resolve(import.meta.dirname, '../src/index.ts'),
  'utf8',
)

const RECONCILE_ONLY_WORK = [
  'seedDefaultPolicies',
  'backfillProtectedMcpToolGrants',
  'reconcilePersonalAssistantDefaultToolGrantsAtStartup',
  'runRefreshCredentialSweep',
]

for (const symbol of RECONCILE_ONLY_WORK) {
  test(`boot does not run ${symbol}`, () => {
    assert.equal(
      bootSource.includes(symbol),
      false,
      `${symbol} belongs to runReconcile (api/src/db/reconcile-cli.ts), not to boot`,
    )
  })
}

test('local startup has no global reconciliation exception', () => {
  assert.equal(bootSource.includes('runReconcile('), false)
})

test('route construction does not create process authority or maintenance', () => {
  const start = bootSource.indexOf('export const buildApp =')
  const end = bootSource.indexOf('export const startApiServer', start)
  assert.ok(start >= 0 && end > start, 'the actual route constructor and process entry point are present')
  const construction = bootSource.slice(start, end)
  assert.equal(construction.includes('startApiProcessControl('), false)
  assert.equal(construction.includes('.startMaintenance('), false)
})
