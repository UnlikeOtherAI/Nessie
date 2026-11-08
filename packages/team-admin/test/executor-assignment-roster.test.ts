import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTeamRosterMembers, UoaRosterUnavailableError } from '../src/uoa-org-roster.js'

test('assignment roster subjects remain exact opaque references, with no whitespace aliases', () => {
  for (const subject of ['', '   ', '\t', ' original', 'original ', '\toriginal', null, 1]) {
    assert.throws(() => parseTeamRosterMembers({ data: [{ subject }] }), UoaRosterUnavailableError)
  }
  const subjects = ['opaque/One', 'opaque/one', 'subject:one/two', 'subject:one%2Ftwo']
  assert.deepEqual(parseTeamRosterMembers({ data: subjects.map(subject => ({ subject,
    status: 'ACTIVE', orgRole: 'member', teamRole: 'member' })) }).map(member => member.uoaSub), subjects)
})
