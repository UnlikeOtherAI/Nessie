import assert from 'node:assert/strict'
import test from 'node:test'

import { HomeWidgetDesignSchema, homeWidgetSvgProblem, type HomeWidgetDesign } from '@nessie/schemas'

import { changeHomeWidgetDesign } from '../src/services/home-widgets/design-changes.js'
import { readableAnswer } from '../src/services/home-widgets/designer.js'
import { homeWidgetTools } from '../src/services/home-widgets/reader.js'
import { HOME_WIDGET_STARTER_LANGUAGES } from '../src/services/home-widgets/starter-words.js'
import { homeWidgetStarters } from '../src/services/home-widgets/starters.js'
import { homeWidgetTapProblems } from '../src/services/home-widgets/taps.js'
import { fillHomeWidgetArguments, keepHomeWidgetValues } from '../src/services/home-widgets/values.js'

const first = (): HomeWidgetDesign => structuredClone(homeWidgetStarters('en')[0]!.design)
const problemsOf = (design: unknown): string => {
  const parsed = HomeWidgetDesignSchema.safeParse(design)
  return parsed.success ? '' : parsed.error.issues.map(issue => `${issue.path.join('/')}: ${issue.message}`).join('\n')
}

test('every starter is a design the phone accepts, in every language, and reads a real tool', () => {
  const tools = homeWidgetTools(true)
  for (const language of HOME_WIDGET_STARTER_LANGUAGES) {
    for (const { key, design } of homeWidgetStarters(language)) {
      assert.equal(problemsOf(design), '', `${language} ${key}`)
      for (const source of design.data) assert.ok(tools.has(source.tool), `${key} reads ${source.tool}`)
    }
  }
})

test('a widget can only read: no writing, browser, approval-deciding or file tool is offered', () => {
  const tools = homeWidgetTools(true)
  assert.ok(tools.size > 100)
  for (const [name, { tool }] of tools) {
    assert.equal(tool.effect, 'read', name)
    assert.equal(tool.effectForInput, undefined, name)
  }
  for (const name of ['nessie_task_comment_add', 'nessie_approval_decide', 'nessie_approvals_list']) {
    assert.equal(tools.has(name), false, name)
  }
})

test('a design needs all three sizes, so it can be resized', () => {
  const design = first() as unknown as { layouts: Record<string, unknown> }
  delete design.layouts.medium
  assert.match(problemsOf(design), /layouts\/medium/)
})

test('a value the data does not give, a missing sample and a website link are refused by name', () => {
  const design = first()
  design.layouts.small = { type: 'text', text: '{{next.attendees}} {{row.title}}' }
  assert.match(problemsOf(design), /next\.attendees/)
  assert.match(problemsOf(design), /row\.title/)
  const unsampled = first()
  unsampled.sample = {}
  assert.match(problemsOf(unsampled), /sample values for next/)
  const linked = first()
  linked.link = 'https://example.com'
  assert.match(problemsOf(linked), /A link is a Nessie path/)
  linked.link = '//example.com'
  assert.match(problemsOf(linked), /A link is a Nessie path/)
})

test('every tap of the starters opens a page of Nessie', () => {
  for (const { key, design } of homeWidgetStarters('en')) {
    assert.deepEqual(homeWidgetTapProblems(design, { readAt: '', sources: {} } as never), [], key)
  }
})

test('a tap may open a page, start something, or follow the data, and one that opens nothing is said', () => {
  const said = (link: string, path = '/calendar') => {
    const design = first()
    design.data = [{ id: 'work', tool: 'x', arguments: {}, rows: { at: 'events', columns: { path: 'path' }, max: 3 } }]
    design.sample = { work: { rows: [{ path: '/calendar' }] } }
    design.layouts.large = { type: 'column', children: [{ type: 'list', source: 'work', max: 3,
      row: { type: 'row', link, children: [] } }] }
    return homeWidgetTapProblems(design, { sources: { work: { rows: [{ path }] } } } as never).join('\n')
  }
  const project = '/projects/3f0c2a10-0000-4000-8000-000000000001'
  for (const link of ['/compose/ticket', '/channels/new', `${project}/board`, `${project}/board?task={{row.path}}`,
    '/channels/{{row.path}}', '{{row.path}}']) assert.equal(said(link), '', link)
  assert.equal(said('{{row.path}}', 'https://meet.example.test/a'), '')
  assert.match(said('/tickets'), /\/layouts\/large\/children\/0\/row: \/tickets is not a page/)
  assert.match(said('/channels/unread'), /not a page/)
  assert.match(said('/projects/<id>/board'), /not a page/)
  assert.match(said('/compose/ticket?title=Hi'), /does not read title/)
  assert.match(said('{{row.path}}', 'APP-42'), /"APP-42", which is no address/)
})

test('a drawing the phone cannot draw is refused with what to use instead', () => {
  const wrap = (inside: string) => `<svg viewBox="0 0 10 10">${inside}</svg>`
  assert.equal(homeWidgetSvgProblem(wrap('<path d="M0 0H10"/>')), null)
  for (const inside of ['<filter id="b"/>', '<g filter="url(#b)"/>', '<mask id="m"/>', '<image href="x"/>',
    '<text>Hi</text>', '<script>1</script>', '<use href="https://example.com/a.svg#b"/>', '<pattern id="p"/>']) {
    assert.ok(homeWidgetSvgProblem(wrap(inside)), inside)
  }
  assert.match(homeWidgetSvgProblem('<svg><path d="M0 0"/></svg>') ?? '', /viewBox/)
})

test('dates in a stored read follow the person\'s own clock', () => {
  const clock = { now: new Date('2026-03-28T23:30:00Z'), timeZone: 'Europe/Prague', userId: 'someone' }
  assert.deepEqual(fillHomeWidgetArguments({ a: '{{today}}', b: ['{{today+1}}', '{{ dayStart + 1 }}'], c: '{{me}}',
    d: '{{now-2}}', e: '{{weekStart}}', f: '{{monthStart+1}}', g: 'plain', h: 5 }, clock), {
    // 00:30 on Sunday 29 March in Prague, the day the clocks change.
    a: '2026-03-29', b: ['2026-03-30', '2026-03-29T22:00:00.000Z'], c: 'someone',
    d: '2026-03-28T21:30:00.000Z', e: '2026-03-23', f: '2026-04-01', g: 'plain', h: 5,
  })
})

test('only the named values leave the server', async () => {
  const kept = await keepHomeWidgetValues({ id: 'work', tool: 'x', arguments: {},
    values: { next: 'events[0].title | not_null(@, \'none\')' },
    rows: { at: 'events[?!done]', columns: { title: 'title', who: 'owner.name' }, max: 2 } },
  { secret: 'no', events: [{ title: 'A', owner: { name: 'Hana', email: 'h@example.test' } },
    { title: 'B', done: true }, { title: 'C' }, { title: 'D' }] })
  assert.deepEqual(kept, { ok: true, content: { values: { count: 3, next: 'A' },
    rows: [{ title: 'A', who: 'Hana' }, { title: 'C', who: null }] } })
})

test('a sum of values is one value, and a function that does not exist is said', async () => {
  const source = { id: 'inbox', tool: 'x', arguments: {} }
  assert.deepEqual(await keepHomeWidgetValues({ ...source, values: { total: 'sum([direct, shared])' } },
    { direct: 2, shared: 1 }), { ok: true, content: { values: { total: 3 } } })
  const unknown = await keepHomeWidgetValues({ ...source, values: { total: 'add(direct, shared)' } }, { direct: 2 })
  assert.match(unknown.ok ? '' : unknown.reason, /^total: Unknown function/)
})

test('an answer without the list is no rows; a list where one value belongs is said', async () => {
  const source = { id: 'work', tool: 'x', arguments: {}, rows: { at: 'events', columns: { title: 'title' } } }
  assert.deepEqual(await keepHomeWidgetValues(source, {}), { ok: true, content: { values: { count: 0 }, rows: [] } })
  const wrong = await keepHomeWidgetValues({ ...source, rows: undefined, values: { all: 'events' } }, { events: [1] })
  assert.match(wrong.ok ? '' : wrong.reason, /all is a list/)
  const broken = await keepHomeWidgetValues({ ...source, rows: undefined, values: { all: 'events[' } }, {})
  assert.match(broken.ok ? '' : broken.reason, /^all: /)
})

test('a change touches only its path, on a copy', () => {
  const design = first()
  const changed = changeHomeWidgetDesign(design, [{ path: '/background/color', value: '#000000' },
    { path: '/background/layers/0' }, { path: '/background/layers/-', value: { type: 'picture' } }])
  assert.ok(changed.ok)
  const next = changed.design as HomeWidgetDesign
  assert.equal(next.background.color, '#000000')
  assert.deepEqual(next.background.layers?.map(layer => layer.type), ['drawing', 'picture'])
  assert.notEqual(design.background.color, '#000000')
  assert.equal(changeHomeWidgetDesign(design, [{ path: '/layouts/huge/size', value: 1 }]).ok, false)
  assert.equal(changeHomeWidgetDesign(design, [{ path: '/__proto__/x', value: 1 }]).ok, false)
})

test('a long answer is shortened by its lists and stays JSON', () => {
  const answer = { items: Array.from({ length: 500 }, (_, index) => ({ index, text: 'x'.repeat(900) })) }
  const written = readableAnswer(answer)
  assert.ok(written.length <= 14_000)
  assert.equal((JSON.parse(written) as { items: unknown[] }).items.at(-1), '… 492 more')
})
