import assert from 'node:assert/strict'
import test from 'node:test'
import { sectionFeatureEnabled } from '../src/navigation/section-feature-flags'

test('Finance and Dev previews require platform superuser admission', () => {
  for (const section of ['finance', 'dev']) {
    assert.equal(sectionFeatureEnabled(section, false), false, section)
    assert.equal(sectionFeatureEnabled(section, true), true, section)
  }
})

test('ordinary sections remain available with no superuser entitlement', () => {
  for (const section of ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search', null, undefined]) {
    assert.equal(sectionFeatureEnabled(section, false), true, String(section))
  }
})
