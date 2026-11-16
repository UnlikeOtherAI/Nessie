import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const actorKey = JSON.stringify({ ...privateKey.export({ format: 'jwk' }), kid: 'synthetic-browser-test' })
const lifecycle = 'uoa_app_synthetic_lifecycle_fixture'
const runtime = 'uoa_app_synthetic_browser_fixture'
const validate = browser => spawnSync(process.execPath,
  ['infrastructure/compose/validate-uoa-billing-credentials.mjs'], {
    encoding: 'utf8', env: { ...process.env, UOA_BILLING_APP_KEY_NESSIE: lifecycle,
      UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: actorKey, UOA_BROWSER_RUNTIME_APP_KEY_NESSIE: browser },
  })

test('deployment requires a separate browser runtime credential without printing credentials', () => {
  for (const key of ['', 'malformed', lifecycle]) {
    const result = validate(key)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr.includes(actorKey), false)
    assert.equal(result.stderr.includes(lifecycle), false)
  }
  const valid = validate(runtime)
  assert.equal(valid.status, 0, valid.stderr)
  assert.equal(valid.stdout, '')
})
