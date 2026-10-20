import assert from 'node:assert/strict'
import test from 'node:test'
import { uniqueInstallationIndex } from './installations.mjs'

const origin = 'https://app.example.test'
const name = 'Nessie Help'
test('installation reuse requires the same exact displayed name and origin', () => {
  const rows = [{ name: 'Nessie Help extra', origin }, { name, origin: `${origin}.other.test` },
    { name, origin: `${origin}:8443` }, { name: 'Other agent', origin }, { name, origin }]
  assert.equal(uniqueInstallationIndex(rows, name, origin), 4)
  assert.equal(uniqueInstallationIndex(rows.slice(0, 4), name, origin), null)
  assert.equal(uniqueInstallationIndex([], name, origin), null)
})

test('duplicate or unreadable installation identities refuse before a create or open action', () => {
  assert.throws(() => uniqueInstallationIndex([{ name, origin }, { name, origin }], name, origin),
    { code: 'AMBIGUOUS_INSTALLATION' })
  for (const row of [{ name, origin: '' }, { name: '', origin }, { name, origin: null }]) {
    assert.throws(() => uniqueInstallationIndex([row], name, origin), { code: 'INSTALLATION_TABLE_INVALID' })
  }
})
