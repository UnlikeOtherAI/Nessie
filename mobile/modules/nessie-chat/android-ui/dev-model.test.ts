import assert from 'node:assert/strict'
import test from 'node:test'

import {
  availabilityText, defaultWeek, inUseText, loadText, machineGroup, orderedSessions, parseSettings, pauseText,
  pauseUntil, pullText, sessionLabel, sessionMachines, settingsValid, stageReason, stageTone, ticketKey, usageJson,
  weekValid,
} from './dev/devModel'
import { devCount, devText, devWord } from './dev/devStrings'

const english = { language: 'en-GB' }
const czech = { language: 'cs' }

test('Dev says its states in the selected language and falls back to English', () => {
  assert.equal(devText(english, 'work.title'), 'Work')
  assert.equal(devText(czech, 'workStage.needs_you'), devText(czech, 'workStage.needs_you'))
  assert.notEqual(devText(czech, 'workStage.needs_you'), 'Needs you')
  assert.equal(devText({ language: 'pt' }, 'work.title'), 'Work')
  assert.equal(devText(english, 'machines.inUse', { running: '2', limit: '3' }), '2 of 3 in use')
  assert.equal(devCount(english, 'work.sessions', 1), '1 session')
  assert.equal(devCount(english, 'work.sessions', 4), '4 sessions')
  assert.equal(devCount(czech, 'work.sessions', 3), devText(czech, 'work.sessions_few', { count: '3' }))
  assert.notEqual(devCount(czech, 'work.sessions', 3), devCount(czech, 'work.sessions', 5).replace('5', '3'))
  // A code from a newer server is shown as it came, never as a catalogue key.
  assert.equal(devWord(english, 'workStage', 'on_hold_somewhere'), 'on hold somewhere')
  assert.equal(devWord(english, 'workStage', 'review'), 'In review')
})

test('a ticket row says its stage, reason, key and machines once', () => {
  assert.equal(stageTone('needs_you'), 'warning')
  assert.equal(stageTone('something_new'), 'muted')
  assert.equal(stageReason(english, { stageReason: 'slots_full' }), 'No free slot on its machine')
  assert.equal(stageReason(english, { stageReason: 'not_a_reason' }), null)
  assert.equal(stageReason(english, { stageReason: null }), null)
  assert.equal(ticketKey({ key: 'WEB-12', taskId: 't' }), 'WEB-12')
  assert.equal(ticketKey({ key: 't', taskId: 't' }), null)
  assert.deepEqual(sessionMachines([{ machine: { label: 'Maxis' } }, { machine: null }, { machine: { label: 'Maxis' } }]), ['Maxis'])
  assert.equal(sessionLabel(english, { state: 'waiting', waiting: { kind: 'approval' } }), 'Needs approval')
  assert.equal(sessionLabel(english, { state: 'idle', waiting: null }), 'Between steps')
  assert.equal(pullText(english, { state: 'open', checks: 'failing' }), 'Checks fail')
  assert.equal(pullText(english, { state: 'open', checks: null }), 'Open')
  assert.equal(pullText(english, { state: 'merged', checks: 'passing' }), 'Merged')
  const rows = orderedSessions([{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'gone' }])
  assert.deepEqual(rows.map(row => [row.session.id, row.child]), [['a', false], ['b', true], ['c', false]])
})

test('a machine row says what it takes now, why not and how hard it works', () => {
  assert.equal(availabilityText(english, { available: true, reason: null, changesAt: null }, 'Taking work'), 'Taking work')
  assert.equal(availabilityText(english, { available: false, reason: 'not_lent', changesAt: null }, 'x'), 'Not lent to the team')
  assert.match(availabilityText(english, { eligible: false, reason: 'outside_hours', changesAt: '2026-12-08T20:00:00.000Z' }, 'x'),
    /^Outside its hours · until /)
  assert.equal(availabilityText(english, { eligible: false, reason: null, changesAt: null }, 'x'), 'Cannot take it')
  assert.equal(inUseText(english, { running: 1, limit: 4 }), '1 of 4 in use')
  assert.equal(loadText(english, { load: { cpu: 41.6, memoryUsedBytes: 8, memoryTotalBytes: 16 } }), 'CPU 42% · memory 50%')
  assert.equal(loadText(english, { load: null }), 'No reading')
  assert.equal(machineGroup({ settings: { kind: 'team' }, viewer: { owns: true } }), 'team')
  assert.equal(machineGroup({ settings: { kind: 'personal' }, viewer: { owns: true } }), 'own')
  assert.equal(machineGroup({ settings: { kind: 'personal' }, viewer: { owns: false } }), 'shared')
})

test('a machine\'s settings are sent only when the server would take them', () => {
  const stored = {
    kind: 'personal', maxSessions: 3, lendToTeam: true,
    sessions: { enabled: true, hours: { mode: 'outside', hours: { timeZone: 'Europe/Prague', days: {
      mon: { start: '07:00', end: '20:00' }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null } } } },
    builds: { enabled: false, hours: null },
  }
  const settings = parseSettings(stored)
  assert.equal(settingsValid(settings), true)
  assert.deepEqual(usageJson(settings.sessions), stored.sessions)
  assert.deepEqual(usageJson(settings.builds), stored.builds)
  const week = settings.sessions.week!
  assert.equal(weekValid({ ...week, days: { ...week.days, mon: { start: '20:00', end: '07:00' } } }), false)
  assert.equal(weekValid({ ...week, days: { ...week.days, mon: { start: '7:00', end: '20:00' } } }), false)
  assert.equal(weekValid({ ...week, days: { ...week.days, mon: null } }), false, 'a schedule needs a day')
  assert.equal(settingsValid({ ...settings, sessions: { enabled: true, mode: 'any', week: null } }), true)
  assert.equal(settingsValid({ ...settings, sessions: { enabled: true, mode: 'within', week: null } }), false)
  assert.equal(settingsValid({ ...settings, maxSessions: 65 }), false)
  assert.equal(settingsValid({ ...settings, maxSessions: 0 }), false)
  const start = defaultWeek('Europe/London')
  assert.equal(weekValid(start), true)
  assert.deepEqual([start.days.fri, start.days.sat], [{ start: '09:00', end: '17:00' }, null])
})

test('a pause names who started it and until when', () => {
  assert.equal(pauseText(english, { until: null, by: { name: 'Ondrej' } }),
    'Ondrej paused all work on this machine until someone resumes it. Running steps were stopped; sessions and their folders are kept.')
  assert.match(pauseText(english, { until: '2026-12-09T08:00:00.000Z', by: null }), /^All work on this machine is paused until /)
  const now = new Date(2026, 11, 8, 15, 30)
  assert.equal(new Date(pauseUntil('hour', now)).getTime() - now.getTime(), 3_600_000)
  const tomorrow = new Date(pauseUntil('tomorrow', now))
  assert.deepEqual([tomorrow.getDate(), tomorrow.getHours(), tomorrow.getMinutes()], [9, 8, 0])
})
