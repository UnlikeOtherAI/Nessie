import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AgentHoursSchema,
  agentHoursAwayLine,
  agentHoursState,
  applicableGuidance,
  minutesUntilReopening,
  UiLanguageSchema,
  type AgentHours,
  type GuidanceLine,
} from '../index.js'

/**
 * Agent hours are a clock check in the hours' own zone
 * (docs/standards/member-agent-rules.md → "Agent hours"). Monday 16 November
 * 2026 is the reference week; Prague is UTC+1 then.
 */

const prague = (day: number, time: string): Date => {
  // 2026-11-16 is a Monday. Prague is UTC+1 in November.
  const [hours, minutes] = time.split(':').map(Number)
  return new Date(Date.UTC(2026, 10, 16 + day, hours! - 1, minutes!))
}

const weekdays: AgentHours = {
  days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '07:00', end: '20:00', timeZone: 'Europe/Prague',
}

test('open from the start minute, closed from the end minute', () => {
  assert.deepEqual(agentHoursState(weekdays, prague(0, '06:59')), {
    open: false, reopens: { dayOffset: 0, day: 'mon', start: '07:00' },
  })
  assert.deepEqual(agentHoursState(weekdays, prague(0, '07:00')), { open: true })
  assert.deepEqual(agentHoursState(weekdays, prague(0, '19:59')), { open: true })
  assert.deepEqual(agentHoursState(weekdays, prague(0, '20:00')), {
    open: false, reopens: { dayOffset: 1, day: 'tue', start: '07:00' },
  })
})

test('a day not chosen is closed, and the next chosen day is named', () => {
  assert.deepEqual(agentHoursState(weekdays, prague(5, '12:00')), {
    open: false, reopens: { dayOffset: 2, day: 'mon', start: '07:00' },
  })
  // Friday evening: back on Monday, three days on.
  const friday = agentHoursState(weekdays, prague(4, '21:00'))
  assert.deepEqual(friday, { open: false, reopens: { dayOffset: 3, day: 'mon', start: '07:00' } })
})

test('a single day whose start has passed reopens a week later', () => {
  const mondays: AgentHours = { ...weekdays, days: ['mon'] }
  assert.deepEqual(agentHoursState(mondays, prague(0, '21:00')), {
    open: false, reopens: { dayOffset: 7, day: 'mon', start: '07:00' },
  })
})

test('across midnight the early hours belong to the day the window started on', () => {
  const evenings: AgentHours = { days: ['fri'], start: '20:00', end: '02:00', timeZone: 'Europe/Prague' }
  assert.equal(agentHoursState(evenings, prague(4, '19:59')).open, false)
  assert.equal(agentHoursState(evenings, prague(4, '23:30')).open, true)
  assert.equal(agentHoursState(evenings, prague(5, '01:59')).open, true)
  assert.equal(agentHoursState(evenings, prague(5, '02:00')).open, false)
  // Friday at 01:00 is the tail of Thursday's window, which is not chosen.
  assert.equal(agentHoursState(evenings, prague(4, '01:00')).open, false)
})

test('the clock is the hours\' own zone, not the server\'s', () => {
  // 06:30 UTC on Monday is 07:30 in Prague and 01:30 in New York.
  const instant = new Date(Date.UTC(2026, 10, 16, 6, 30))
  assert.equal(agentHoursState(weekdays, instant).open, true)
  const newYork = agentHoursState({ ...weekdays, timeZone: 'America/New_York' }, instant)
  assert.deepEqual(newYork, { open: false, reopens: { dayOffset: 0, day: 'mon', start: '07:00' } })
  if (!newYork.open) assert.equal(minutesUntilReopening({ ...weekdays, timeZone: 'America/New_York' }, instant,
    newYork.reopens), 330)
})

test('equal times, no days and an unknown zone are refused', () => {
  assert.equal(AgentHoursSchema.safeParse({ ...weekdays, end: '07:00' }).success, false)
  assert.equal(AgentHoursSchema.safeParse({ ...weekdays, days: [] }).success, false)
  assert.equal(AgentHoursSchema.safeParse({ ...weekdays, days: ['mon', 'mon'] }).success, false)
  assert.equal(AgentHoursSchema.safeParse({ ...weekdays, timeZone: 'Mars/Olympus' }).success, false)
  assert.equal(AgentHoursSchema.safeParse(weekdays).success, true)
})

test('the away line is worded in every interface language and says when it is back', () => {
  const reopens = { dayOffset: 2, day: 'wed', start: '07:30' } as const
  for (const language of UiLanguageSchema.options) {
    const line = agentHoursAwayLine(language, reopens)
    assert.ok(line.length > 10, language)
    assert.ok(line.includes(language === 'en-US' ? '7:30 AM' : '07:30'), `${language}: ${line}`)
  }
  assert.equal(agentHoursAwayLine('en-GB', reopens), "I'm not answering at the moment. I'll be back on Wednesday at 07:30.")
  assert.equal(agentHoursAwayLine('cs', reopens), 'Teď neodpovídám. Zase odpovídám ve středu od 07:30.')
  assert.equal(agentHoursAwayLine('cs', { ...reopens, dayOffset: 1 }), 'Teď neodpovídám. Zase odpovídám zítra od 07:30.')
  assert.equal(agentHoursAwayLine('de', { ...reopens, dayOffset: 0 }),
    'Gerade antworte ich nicht. Ich bin heute ab 07:30 Uhr wieder da.')
  assert.ok(agentHoursAwayLine('es', { ...reopens, start: '01:00' }).includes('a partir de la 01:00'))
})

test('guidance applies to every agent or to the one it names, and is returned exactly as written', () => {
  const line = (text: string, agentId: string | null): GuidanceLine => ({
    id: crypto.randomUUID(), text, agentId, updatedAt: '2026-11-17T09:00:00.000Z', updatedByUserId: crypto.randomUUID(),
  })
  const digit = crypto.randomUUID()
  const basil = crypto.randomUUID()
  const memberLines = [line('Dávej nápovědy, ne odpovědi.', null), line('  Only Basil: no sweets.  ', basil)]
  const supervisedLines = [line("Don't discuss diets or weight. Tell him to ask us.", null)]
  assert.deepEqual(applicableGuidance({ agentId: digit, memberLines, supervisedLines, supervised: true }),
    ['Dávej nápovědy, ne odpovědi.', "Don't discuss diets or weight. Tell him to ask us."])
  assert.deepEqual(applicableGuidance({ agentId: basil, memberLines, supervisedLines, supervised: false }),
    ['Dávej nápovědy, ne odpovědi.', '  Only Basil: no sweets.  '])
})
