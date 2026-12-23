import assert from 'node:assert/strict'
import test from 'node:test'
import type { OwnAgentHours } from '@nessie/schemas'

import { agentsBack } from '../src/components/features/member-rules/agents-back'

// docs/standards/member-agent-rules.md → "What the member is told": outside
// their hours a member reads when agents answer again, before writing.

const hours = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], end: '19:00', start: '07:00', timeZone: 'Europe/Prague' }
const closed = (reopens: OwnAgentHours['reopens']): OwnAgentHours => ({ hours, open: false, reopens } as OwnAgentHours)

test('agents that answer now, and a member with no hours, say nothing', () => {
  assert.equal(agentsBack(undefined, 'en-GB'), null)
  assert.equal(agentsBack(null, 'en-GB'), null)
  assert.equal(agentsBack({ hours: null, open: true, reopens: null }, 'en-GB'), null)
  assert.equal(agentsBack({ hours, open: true, reopens: null } as OwnAgentHours, 'en-GB'), null)
  assert.equal(agentsBack(closed(null), 'en-GB'), null)
})

test('outside the hours: later today, tomorrow, or on a named day, at the hour they start', () => {
  const today = agentsBack(closed({ day: 'wed', dayOffset: 0, start: '07:00' }), 'en-GB')
  assert.deepEqual([today?.when, today?.day], ['today', 'Wednesday'])
  assert.match(today?.time ?? '', /^0?7:00$/)
  assert.equal(agentsBack(closed({ day: 'thu', dayOffset: 1, start: '07:30' }), 'en-GB')?.when, 'tomorrow')
  const monday = agentsBack(closed({ day: 'mon', dayOffset: 3, start: '16:15' }), 'en-GB')
  assert.deepEqual([monday?.when, monday?.day, monday?.time], ['later', 'Monday', '16:15'])
  // The day and the hour are written the way the reader's language writes them.
  const czech = agentsBack(closed({ day: 'sun', dayOffset: 2, start: '07:00' }), 'cs')
  assert.equal(czech?.day, 'neděle')
  assert.match(czech?.time ?? '', /^0?7:00$/)
})
