import assert from 'node:assert/strict'
import test from 'node:test'
import { Session, wordsFor, type SessionInput, type SessionRow } from '../src/index'
import { exampleCatalog, exampleSession } from './example'

const now = Date.UTC(2026, 11, 28, 9, 14)
const open = async (locale = 'en') => new Session(await wordsFor(locale))
const kinds = (rows: readonly SessionRow[]) => rows.map(({ kind }) => kind)
const rowsOf = async (change: Partial<SessionInput> = {}, locale?: string) => (
  (await open(locale)).view({ ...exampleSession(), ...change }, now).rows)
const find = <Kind extends SessionRow['kind']>(rows: readonly SessionRow[], kind: Kind) => {
  const row = rows.find((candidate) => candidate.kind === kind)
  assert.ok(row, `no ${kind} row`)
  return row as Extract<SessionRow, { kind: Kind }>
}

test('finished work is one line until a person opens it', async () => {
  const closed = await rowsOf()
  assert.deepEqual(kinds(closed), [
    'user', 'fold', 'assistant', 'divider', 'divider', 'user', 'fold', 'assistant', 'thinking',
  ])
  const fold = find(closed, 'fold')
  assert.equal(fold.label, 'Worked for 10m 0s')
  assert.equal(fold.agents, '1 agent')
  // A turn at work with nothing folded in it yet only counts its seconds.
  const folds = closed.flatMap(row => row.kind === 'fold' ? [[row.opens, row.since !== undefined]] : [])
  assert.deepEqual(folds, [[true, false], [false, true]])

  const opened = await rowsOf({ open: ['run-1'] })
  assert.deepEqual(kinds(opened).slice(1, 6), ['fold', 'assistant', 'tools', 'list', 'assistant'])
  const tools = find(opened, 'tools')
  assert.equal(tools.label, 'Ran 2 commands')
  assert.equal(tools.failed, true)

  const group = await rowsOf({ open: ['run-1', tools.group] })
  const box = find(group, 'list')
  assert.equal(box.box, 'tools')
  const work = box.rows.filter((row) => row.kind === 'work')
  assert.deepEqual(work.map(({ failed, icon, label }) => ({ failed, icon, label })), [
    { failed: false, icon: 'command', label: 'cat login.ts' }, { failed: true, icon: 'command', label: 'npm test' },
  ])

  // Agents stand in the conversation itself, not in a box.
  const agents = opened.find((row) => row.kind === 'list')
  assert.ok(agents?.kind === 'list' && agents.box === undefined && agents.rows[0]?.kind === 'subagent')
})

test('only the reply that ends a finished response has a footer', async () => {
  const rows = await rowsOf({ open: ['run-1'] })
  assert.deepEqual(rows.flatMap((row) => (row.kind === 'assistant' ? [row.done] : [])), [false, true, false])
})

test('a compaction and a handoff are dividers', async () => {
  const [compaction, handoff] = (await rowsOf()).filter((row) => row.kind === 'divider')
  assert.equal(compaction?.label, 'Context compacted 237K → 47K tokens')
  assert.deepEqual(handoff?.from, [{ driver: 'codex', label: 'Codex', name: '6.3 Astra' }])
  assert.deepEqual(handoff?.to, {
    driver: 'claudeAgent', label: 'Claude Work', name: 'Opus 5.6', initials: 'CW', color: '#7c3aed',
  })
})

test('a queued follow-up or a rolled-back turn cannot displace the live reply', async () => {
  const input = exampleSession()
  const session = await open()
  const before = session.view(input, now)
  const runs = [
    { id: 'undo', ordinal: 4, status: 'rolled_back' },
    ...input.runs, { id: 'queue', ordinal: 3, status: 'queued', requestedAt: new Date(now).toISOString() },
  ]
  const after = session.view({ ...input, runs }, now)
  assert.equal(after.workingSince, input.runs[1]?.startedAt)
  assert.deepEqual(after.rows, before.rows)
})

test('the pill counts the agents of the last turn and any that still work', async () => {
  const session = await open()
  const { items, runs, ...rest } = exampleSession()
  const first = { ...rest, items: items.slice(0, 6), runs: runs.slice(0, 1) }
  assert.equal(session.view(first, now).agents, '1 done')
  assert.equal(session.view({ ...rest, items, runs }, now).agents, undefined)
  const busy = items.map((row) => (
    row.item.type === 'subagent' ? { ...row, item: { ...row.item, status: 'running', completedAt: null } } : row))
  assert.equal(session.view({ ...rest, items: busy, runs }, now).agents, '1/1')
})

test('rows that did not change keep their object, so a screen redraws only what did', async () => {
  const session = await open()
  const first = session.view(exampleSession(), now)
  assert.deepEqual(session.view(exampleSession(), now), first)
})

test('the files a message names are chips, and nothing else that looks like one is', async () => {
  const session = exampleSession()
  const text = 'See [the page](/work/a%20b/Login.swift:42), `src/login.test.ts`, `npm test`, `v1.2`, '
    + '/Users/me/notes.md and [the site](https://example.com/login.ts).'
  const items = session.items.map((row) => (
    row.item['phase'] === 'final_answer' ? { ...row, item: { ...row.item, text } } : row))
  assert.deepEqual(find(await rowsOf({ items }), 'assistant').paths, {
    '/work/a b/Login.swift:42': { label: 'Login.swift · L42', icon: 'swift' },
    'src/login.test.ts': { label: 'login.test.ts', icon: 'typescript_test' },
    '/Users/me/notes.md': { label: 'notes.md', icon: 'markdown', bare: true },
  })
  assert.equal('paths' in find(await rowsOf(), 'assistant'), false)
})

test('an opened tool says what ran, what it printed and how it ended', async () => {
  const session = await open()
  const [, , , failed] = exampleSession().items
  assert.ok(failed)
  assert.deepEqual(session.detail(failed.item), { command: 'npm test', output: 'one failed', exit: 1 })
})

test('the words follow the language of the reader', async () => {
  const german = find(await rowsOf({}, 'de'), 'fold')
  assert.notEqual(german.label, 'Worked for 10m 0s')
  for (const locale of ['cs', 'de', 'es', 'fr', 'it']) {
    const session = await open(locale)
    const { agentList, ...other } = session.labels()
    // The French noun has the same spelling as the English one.
    assert.equal(agentList, { cs: 'Agenti', de: 'Agenten', es: 'Agentes', fr: 'Agents', it: 'Agenti' }[locale])
    const labels = Object.entries(other)
    const english = (await open()).labels()
    assert.deepEqual(labels.filter(([name, label]) => label === english[name as keyof typeof english]), [], locale)
  }
})

test('the model list is what the computer offers, with its favourites first', async () => {
  const models = (await open()).models({
    selection: { instanceId: 'claude-work', model: 'claude-opus-5-6', options: [{ id: 'effort', value: 'xhigh' }] },
    runtimeMode: 'full-access',
  }, { catalog: exampleCatalog() })
  const picker = models.picker()
  assert.equal(picker.rail, 'favorites')
  assert.deepEqual(picker.tabs.map(({ key }) => key), ['favorites', 'codex', 'claudeAgent', 'claude-work'])
  assert.deepEqual(picker.rows.map(({ label }) => label), ['Favorites', 'Claude Opus 5.6'])
  assert.deepEqual(picker.options.rows.map(({ id }) => id), ['effort', 'runtimeMode'])
  const { initials, name, summary } = picker.button
  assert.deepEqual([name, summary, initials], ['Opus 5.6', 'Extra High', 'CW'])
})

test('picking a model gives it the options the session has for it, and a star names the saved favourite', async () => {
  const selection = { instanceId: 'claude-work', model: 'claude-opus-5-6', options: [{ id: 'effort', value: 'xhigh' }] }
  const models = (await open()).models({ selection, runtimeMode: 'auto' }, { catalog: exampleCatalog() })
  // T3 remembers options per model, so another model starts with its own.
  assert.deepEqual(models.pick('claude-work:claude-sonnet-5-6'), {
    instanceId: 'claude-work', model: 'claude-sonnet-5-6',
  })
  assert.deepEqual(models.pick('claude-work:claude-opus-5-6'), selection)
  assert.equal(models.modeFor('claude-work:claude-sonnet-5-6'), 'auto')
  assert.deepEqual(models.setOption('effort', 'high')?.options, [{ id: 'effort', value: 'high' }])
  assert.deepEqual(models.star('claude-work:claude-opus-5-6'), [
    { provider: 'claude-work', model: 'claude-opus-5-6', favorite: false },
  ])
  assert.equal(models.star('codex:gpt-6.3-astra')[0]?.favorite, true)
})

test('unstar removes older T3 aliases only on the chosen account, and respects exact model names', async () => {
  const original = exampleCatalog()
  const catalog = {
    providers: original.providers.map(provider => provider.instanceId === 'claude-work' ? {
      ...provider, models: provider.models.map(model => model.slug !== 'claude-opus-5-6' ? model
        : { ...model, aliases: ['opus', 'claude-sonnet-5-6'] }),
    } : provider),
    settings: { ...original.settings, favorites: [
      { provider: 'claude-work', model: 'opus' },
      { provider: 'claudeAgent', model: 'claude-opus-5-6' },
      { provider: 'claude-work', model: 'claude-sonnet-5-6' },
    ] },
  }
  const models = (await open()).models({ selection: null }, { catalog })
  assert.deepEqual(models.star('claude-work:claude-opus-5-6'), [
    { provider: 'claude-work', model: 'claude-opus-5-6', favorite: false },
    { provider: 'claude-work', model: 'opus', favorite: false },
  ])
  assert.deepEqual(models.star('claude-work:claude-sonnet-5-6'), [
    { provider: 'claude-work', model: 'claude-sonnet-5-6', favorite: false },
  ])
})

test('the computer’s hidden models and disabled project providers stay out of favourites and search', async () => {
  const original = exampleCatalog()
  const catalog = {
    ...original, settings: {
      ...original.settings,
      favorites: [
        { provider: 'claude-work', model: 'claude-opus-5-6' },
        { provider: 'claudeAgent', model: 'claude-opus-5-6' },
      ],
      providerModelPreferences: { 'claude-work': { hiddenModels: ['claude-opus-5-6'] } },
      projectSettingsOverrides: { store: { providerInstances: { claudeAgent: { enabled: false } } } },
    },
  }
  const session = await open()
  const visible = (project: string, query: string) =>
    session.models({ selection: null, project, query, rail: 'favorites' }, { catalog })
      .picker().rows.flatMap(row => row.kind === 'model' ? [row.key] : [])
  assert.deepEqual(visible('print', ''), ['claudeAgent:claude-opus-5-6'])
  assert.deepEqual(visible('store', ''), [])
  assert.deepEqual(visible('store', 'opus'), [])
  assert.deepEqual(visible('store', 'sonnet'), ['claude-work:claude-sonnet-5-6'])
})

test('a computer older than the catalogue still lists its models, without stars or options', async () => {
  const selection = { instanceId: 'codex', model: 'gpt-6.3-astra' }
  const models = (await open()).models({ selection, runtimeMode: 'full-access' }, {
    providers: [
      { provider: 'codex', models: ['gpt-6.3-astra'] }, { provider: 'claudeAgent', models: ['claude-opus-5-6'] },
    ],
  })
  const picker = models.picker()
  assert.deepEqual(models.star('codex:gpt-6.3-astra'), [])
  assert.equal(picker.stars, false)
  assert.equal(picker.tabs.some(({ key }) => key === 'favorites'), false)
  assert.equal(picker.rail, 'codex')
  assert.equal(picker.options.rows.length, 0)
  assert.equal(picker.button.driver, 'codex')
})
