import assert from 'node:assert/strict'
import test from 'node:test'
import { sectionAnswer, sectionFeatureEnabled } from '../src/navigation/section-feature-flags'

const person = { isSuperAdmin: false, features: { tables: true } }
const superuser = { isSuperAdmin: true, features: { tables: true } }

test('Finance and Dev previews require platform superuser admission', () => {
  for (const section of ['finance', 'dev']) {
    assert.equal(sectionFeatureEnabled(section, person), false, section)
    assert.equal(sectionAnswer(section, person), 'redirect', section)
    assert.equal(sectionFeatureEnabled(section, superuser), true, section)
  }
})

test('ordinary sections remain available with no superuser entitlement', () => {
  for (const section of ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search', 'tables', null, undefined]) {
    assert.equal(sectionFeatureEnabled(section, person), true, String(section))
  }
})

test('Tables follows the deployment switch, for a superuser too, and an absent switch is off', () => {
  for (const isSuperAdmin of [false, true]) {
    assert.equal(sectionAnswer('tables', { isSuperAdmin, features: { tables: false } }), 'notFound')
    assert.equal(sectionAnswer('tables', { isSuperAdmin, features: {} }), 'notFound')
    assert.equal(sectionAnswer('tables', { isSuperAdmin }), 'notFound')
    assert.equal(sectionAnswer('tables', { isSuperAdmin, features: { tables: true } }), 'open')
  }
  // The switch touches no other section.
  assert.equal(sectionAnswer('knowledge', { isSuperAdmin: false, features: { tables: false } }), 'open')
})
