import assert from 'node:assert/strict'
import test from 'node:test'

import { createPlanCapabilities, namesOn, type PlanPageTools, type PlanSnapshot } from '../src/components/features/calendar/plan-site-agent'
import type { PlanEntry } from '../src/components/features/calendar/plan-entries'

/**
 * The page tools of the Calendar's Mine and Shifts (WebMCP): they read what is
 * drawn and call the page's own handlers, by references an inspection mints
 * and the next change of the page ends. docs/testing/site-agent-capabilities.md.
 */

const start = new Date('2026-11-23T08:00:00.000Z')
const end = new Date('2026-11-23T16:00:00.000Z')
const shift: PlanEntry = { id: 's1', kind: 'shift', title: 'Install', start, end, allDay: false, canChange: true, draft: true,
  where: 'Harbour', to: '/calendar/events/s1' }
const dentist: PlanEntry = { id: 'connected:g1', kind: 'busy', title: 'Dentist', start, end, allDay: false, canChange: false }

const shifts: PlanSnapshot = {
  part: 'shifts', view: 'week', from: start.toISOString(), to: end.toISOString(), by: 'person', canPlan: true,
  items: [{ entry: shift, people: ['Jana'], warning: 'Jana is away.', open: 1 }],
}
const mine: PlanSnapshot = {
  part: 'mine', view: 'day', from: start.toISOString(), to: end.toISOString(), items: [{ entry: dentist, people: [] }],
  toPlan: [{ id: 't1', title: 'Order pumps', projectId: 'p1', due: null }],
}

const fixture = (initial: PlanSnapshot | null) => {
  let shown = initial
  const calls: [string, unknown][] = []
  const record = (name: string) => (value: unknown) => { calls.push([name, value]) }
  const tools = createPlanCapabilities({
    snapshot: () => shown, show: record('show'), open: record('open'), begin: record('begin'),
  } as PlanPageTools)
  const run = (name: string, input: Record<string, unknown> = {}) =>
    tools.find((tool) => tool.name === name)!
      .execute(input, { signal: new AbortController().signal }) as Record<string, unknown>
  const inspect = () => run('calendar_inspect') as { items: { ref: string }[]; toPlan?: { ref: string }[] }
  return { tools, run, calls, inspect, change: (next: PlanSnapshot | null) => { shown = next } }
}

test('one tool reads, three act on the page, and none claims to save or send', () => {
  const { tools } = fixture(shifts)
  const kinds = tools.map((tool) => [tool.name, tool.annotations?.readOnlyHint, tool.annotations?.consequentialHint])
  assert.deepEqual(kinds, [
    ['calendar_inspect', true, false], ['calendar_show', false, false], ['calendar_open', false, false], ['calendar_new', false, false],
  ])
})

test('an inspection says what the page says, with references and no ids', () => {
  const seen = fixture(shifts).run('calendar_inspect')
  const [item] = seen.items as Record<string, unknown>[]
  assert.equal(seen.rows, 'person')
  assert.equal(seen.canPlan, true)
  const { ref, ...rest } = item!
  assert.equal(typeof ref, 'string')
  assert.deepEqual(rest, {
    title: 'Install', kind: 'shift', start: start.toISOString(), end: end.toISOString(), allDay: false, where: 'Harbour',
    people: ['Jana'], stillNeeds: 1, draft: true, warning: 'Jana is away.',
  })
  assert.ok(!JSON.stringify(seen).includes('s1'))
})

test('a reference opens its page once, and ends with what was on screen', () => {
  const f = fixture(shifts)
  const { ref } = f.inspect().items[0]!
  assert.deepEqual(f.run('calendar_open', { ref }), { status: 'dispatched' })
  assert.deepEqual(f.calls, [['open', shift]])
  assert.deepEqual(f.run('calendar_open', { ref }), { status: 'failed', error: 'current_calendar_reference_required' })
  const next = f.inspect().items[0]!.ref
  f.change({ ...shifts })
  assert.deepEqual(f.run('calendar_open', { ref: next }), { status: 'failed', error: 'current_calendar_reference_required' })
  // What is on a connected calendar has no page of its own here.
  f.change(mine)
  assert.deepEqual(f.run('calendar_open', { ref: f.inspect().items[0]!.ref }), { status: 'failed', error: 'calendar_item_has_no_page' })
})

test('showing changes the view, the day and the rows in one go', () => {
  const f = fixture(shifts)
  assert.deepEqual(f.run('calendar_show', { view: 'month', day: '2026-12-01', rows: 'crew' }), { status: 'dispatched' })
  assert.deepEqual(f.calls, [['show', { view: 'month', day: new Date(2026, 11, 1), by: 'crew' }]])
  assert.equal(f.run('calendar_show', { view: 'year' }).error, 'calendar_view_unknown')
  assert.equal(f.run('calendar_show', { day: '2026-13-01' }).error, 'calendar_day_invalid')
  assert.equal(f.run('calendar_show', {}).error, 'calendar_change_required')
  f.change(mine)
  assert.equal(f.run('calendar_show', { rows: 'crew' }).error, 'calendar_rows_unknown')
})

test('a new event opens in the dialog, and a shift only for somebody who plans them', () => {
  const f = fixture(shifts)
  const span = { start: start.toISOString(), end: end.toISOString() }
  assert.deepEqual(f.run('calendar_new', { kind: 'shift', ...span, title: ' Night ' }), { status: 'dispatched' })
  assert.deepEqual(f.calls, [['begin', { kind: 'shift', start, end, title: 'Night' }]])
  assert.equal(f.run('calendar_new', { kind: 'block', ...span }).error, 'calendar_kind_not_allowed')
  assert.equal(f.run('calendar_new', { kind: 'shift', start: span.end, end: span.start }).error, 'calendar_time_invalid')
  f.change({ ...shifts, canPlan: false })
  assert.equal(f.run('calendar_new', { kind: 'shift', ...span }).error, 'calendar_kind_not_allowed')

  const own = fixture(mine)
  assert.equal(own.run('calendar_new', { kind: 'shift', ...span }).error, 'calendar_kind_not_allowed')
  const ticket = own.inspect().toPlan![0]!.ref
  assert.deepEqual(own.run('calendar_new', { kind: 'block', ...span, ticket }), { status: 'dispatched' })
  assert.deepEqual(own.calls, [['begin', {
    kind: 'block', start, end, title: 'Order pumps', task: { id: 't1', title: 'Order pumps' }, projectId: 'p1',
  }]])
})

test('nothing is read while the page shows nothing', () => {
  assert.equal(fixture(null).run('calendar_inspect').error, 'current_calendar_required')
  assert.deepEqual(namesOn(dentist, [], { nameOf: () => 'x' }), [])
})
