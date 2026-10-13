import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { InstalledJourneyOperationSchema } from './fixtures/chatgpt-installed-operations.js'
import { assertInstalledFixtureDatabase } from './fixtures/chatgpt-installed-server.js'

test('installed companion refuses ordinary databases and arbitrary native/auth control input', () => {
  assert.throws(() => assertInstalledFixtureDatabase(undefined))
  assert.throws(() => assertInstalledFixtureDatabase('postgresql://localhost/nessie_shared'))
  assert.equal(assertInstalledFixtureDatabase('postgresql://localhost/nessie_chatgpt_installed_68c7'),
    'postgresql://localhost/nessie_chatgpt_installed_68c7')
  assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-pair' }).success, true)
  for (const extra of [{ token: 'forbidden' }, { command: 'other-program' }, { stateDir: '/other-account' },
    { env: { OPENAI_API_KEY: 'forbidden' } }, { credentials: {} }]) {
    assert.equal(InstalledJourneyOperationSchema.safeParse({ operation: 'native-start', ...extra }).success, false)
  }
  const inventory = { operation: 'inventory', executorId: randomUUID(), profileId: randomUUID(),
    providerModelId: 'fixture-model' }
  assert.equal(InstalledJourneyOperationSchema.safeParse(inventory).success, true)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ ...inventory, ready: true }).success, false)
  assert.equal(InstalledJourneyOperationSchema.safeParse({ ...inventory, timeoutMs: 120001 }).success, false)
})
