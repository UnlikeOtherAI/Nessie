import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'

import { loadConfig, type AuthProviderConfig } from '../src/index.js'

const provider = (type: AuthProviderConfig['type'], enabled = true) => ({
  providerId: type,
  type,
  label: type,
  enabled,
})

const loadProviders = (t: TestContext, providers: unknown[]) => {
  const cwd = mkdtempSync(join(tmpdir(), 'nessie-auth-authority-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'nessie.config.json'), JSON.stringify({ auth: { providers } }))
  return loadConfig({ cwd, env: {}, argv: [] })
}

for (const type of ['oidc', 'custom', 'saml'] as const) {
  test(`configuration refuses active UOA together with ${type}`, (t) => {
    for (const providers of [
      [provider('uoa'), provider(type)],
      [provider(type), provider('uoa')],
    ]) {
      assert.throws(() => loadProviders(t, providers), /cannot be enabled together/)
    }
  })

  test(`configuration permits an inactive alternative to UOA or ${type}`, (t) => {
    assert.doesNotThrow(() => loadProviders(t, [provider('uoa'), provider(type, false)]))
    assert.doesNotThrow(() => loadProviders(t, [provider('uoa', false), provider(type)]))
  })
}

test('omitting enabled does not bypass provider authority validation', (t) => {
  const providers = ['uoa', 'oidc'].map((type) => ({ providerId: type, type, label: type }))
  assert.throws(() => loadProviders(t, providers), /cannot be enabled together/)
})

test('UOA can coexist with the separately guarded local bootstrap descriptor', (t) => {
  assert.doesNotThrow(() => loadProviders(t, [provider('uoa'), provider('local-bootstrap')]))
})
