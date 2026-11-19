import assert from 'node:assert/strict'
import test from 'node:test'
import { sectionAnswer, sectionFeatureEnabled } from '../src/navigation/section-feature-flags'

const person = { isSuperAdmin: false }
const superuser = { isSuperAdmin: true }

test('Finance and Dev previews require platform superuser admission', () => {
  for (const section of ['finance', 'dev']) {
    assert.equal(sectionFeatureEnabled(section, person), false, section)
    assert.equal(sectionAnswer(section, person), 'redirect', section)
    assert.equal(sectionFeatureEnabled(section, superuser), true, section)
  }
})

test('ordinary sections remain available with no superuser entitlement', () => {
  for (const section of ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search', null, undefined]) {
    assert.equal(sectionFeatureEnabled(section, person), true, String(section))
  }
})
