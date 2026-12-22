import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { z } from 'zod'

import {
  CREATE_TICKET_ALIASES, CREATE_TICKET_SURFACE_DIFFERENCES, CreateTicketInputSchema, createTicketFields,
  createTicketFieldsFor, createTicketWireFields, type CreateTicketField, type CreateTicketSurface,
} from '../task-create.js'

// Creating a ticket has one input schema, parsed by `POST /api/v1/tasks`, the
// Personal Assistant's `ticket_create` and the paired `nessie_task_create`
// (docs/plans/2026-12-09-nessie-ontology/step5-verb-ticket-create.md). These
// are the checks that need no door: the fields, the alias table (TK-V2), the
// saved-argument bank (TK-V3) and what a door may differ in. The doors
// themselves are held to the schema by api/test/ticket-create-parity.test.ts.

type Outcome = { accepted: boolean; commandInput?: Record<string, unknown>; path?: string }
type Saved = {
  cases: {
    name: string
    arguments: Record<string, unknown>
    before: Record<string, Outcome>
    after: Record<string, Outcome>
    changed?: Record<string, Record<string, string>>
    gained?: Record<string, { fields: string[]; why: string }>
    newlyAccepted?: Record<string, string>
    newlyRefused?: Record<string, string>
  }[]
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/ticket-create.saved-arguments.json', import.meta.url), 'utf8'))
const SURFACES: readonly CreateTicketSurface[] = ['route', 'builtin', 'mcp']
const ID = '3f1e2d4c-5b6a-4c7d-8e9f-0a1b2c3d4e5f'
const OTHER = '5a22821a-5315-4ee2-82f4-f859450fa686'

/** A valid value for each field, so a full argument can be built and then dented. */
const VALID = {
  title: 'Fix login', purpose: 'Why', detail: 'How', projectId: ID, boardId: ID, parentTaskId: ID,
  dependsOnTaskIds: [ID], typeId: ID,
  labelIds: [ID], priority: 'high', dueDate: '2026-12-24T10:00:00Z', assigneeUserId: ID, assigneeAgentId: ID,
  ownerUserId: ID, iterationId: ID, storyPoints: 3, attachmentIds: [ID],
} as const

/** What a door does with arguments now: its offered shape, then the one schema. */
const through = (surface: CreateTicketSurface, input: unknown): Outcome => {
  const offered = z.object(createTicketFieldsFor(surface)).safeParse(input)
  const parsed = offered.success ? CreateTicketInputSchema.safeParse(offered.data) : offered
  return parsed.success
    ? {
        accepted: true,
        commandInput: JSON.parse(JSON.stringify(parsed.data,
          (_key, value: unknown) => (value instanceof Date ? value.toISOString() : value))),
      }
    : { accepted: false, path: parsed.error.issues[0]?.path.join('.') ?? '' }
}

/** A command input as JSON: no absent keys, and no due date where there is none. */
const comparable = (input: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(
  Object.entries(input).filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => [key, key === 'dueDate' ? new Date(value as string).toISOString() : value]))

test('the one schema holds every argument of creating a ticket, and nothing that is not one', () => {
  // The fields TK-V1 names, and the three the route always took beside them.
  assert.deepEqual(Object.keys(createTicketFields), [
    'title', 'purpose', 'detail', 'projectId', 'boardId', 'parentTaskId', 'dependsOnTaskIds', 'typeId', 'labelIds', 'priority', 'dueDate',
    'assigneeUserId', 'assigneeAgentId', 'ownerUserId', 'iterationId', 'storyPoints', 'attachmentIds',
  ])
  for (const field of ['title', 'purpose', 'detail', 'projectId', 'boardId', 'parentTaskId', 'typeId', 'labelIds', 'priority',
    'assigneeUserId', 'assigneeAgentId', 'iterationId']) {
    assert.ok(field in createTicketFields, `${field} is an argument`)
  }
  // Custom field values and the starting column are not arguments of the verb
  // on any door: they are set once the ticket exists.
  assert.ok(!('fieldValues' in createTicketFields) && !('columnId' in createTicketFields))
  const parsed = CreateTicketInputSchema.parse({ ...VALID })
  assert.deepEqual(Object.keys(parsed).sort(), Object.keys(createTicketFields).sort())
})

test('a title is trimmed and never blank; an id is a UUID; points are a whole number', () => {
  assert.equal(CreateTicketInputSchema.parse({ title: '  Fix login  ' }).title, 'Fix login')
  for (const title of ['', '   ', 42, null]) assert.equal(CreateTicketInputSchema.safeParse({ title }).success, false, String(title))
  for (const field of ['projectId', 'boardId', 'parentTaskId', 'typeId', 'assigneeUserId', 'assigneeAgentId', 'ownerUserId', 'iterationId'] as const) {
    assert.equal(CreateTicketInputSchema.safeParse({ title: 'x', [field]: 'main' }).success, false, field)
  }
  for (const storyPoints of [-1, 1.5, '3', null]) {
    assert.equal(CreateTicketInputSchema.safeParse({ title: 'x', storyPoints }).success, false, String(storyPoints))
  }
  assert.equal(CreateTicketInputSchema.parse({ title: 'x', storyPoints: 0 }).storyPoints, 0)
})

test('TK-V2: an alias and its field parse to one command input', () => {
  const entries = Object.entries(CREATE_TICKET_ALIASES) as [CreateTicketField, readonly string[]][]
  assert.ok(entries.length > 0, 'the alias table is read, so it must not be empty')
  for (const [field, aliases] of entries) {
    for (const alias of aliases) {
      // The alias is the field's own type, offered by every door.
      assert.equal((createTicketWireFields as Record<string, unknown>)[alias], createTicketFields[field], `${alias} has the type of ${field}`)
      assert.ok(!(alias in createTicketFields), `${alias} is not a field of its own`)
      for (const surface of SURFACES) {
        assert.ok(alias in createTicketFieldsFor(surface), `${surface} offers ${alias}`)
        assert.deepEqual(through(surface, { title: 'x', [alias]: ID }), through(surface, { title: 'x', [field]: ID }), `${surface}: ${alias}`)
      }
      // Both names, one value: fine. Two values: refused on the alias, in words.
      assert.deepEqual(through('route', { title: 'x', [field]: ID, [alias]: ID }).commandInput, { title: 'x', [field]: ID, dueDate: null })
      const split = CreateTicketInputSchema.safeParse({ title: 'x', [field]: ID, [alias]: OTHER })
      assert.equal(split.success, false)
      assert.deepEqual(split.success === false && split.error.issues.map(({ path }) => path), [['parentTicketId']])
    }
  }
  // A name that is neither a field nor an alias is not an argument: it is dropped, never stored.
  assert.deepEqual(CreateTicketInputSchema.parse({ title: 'x', columnId: ID, fieldValues: { [ID]: 1 }, ticketId: ID }),
    { title: 'x', dueDate: null })
})

test('TK-V3: every saved argument shape parses as the fixture records, through the door it was saved from', () => {
  assert.ok(saved.cases.length >= 30)
  for (const item of saved.cases) {
    assert.deepEqual(Object.keys(item.after).sort(), Object.keys(item.before).sort(), `${item.name}: each saved shape is checked on its door`)
    for (const [surface, outcome] of Object.entries(item.after)) {
      assert.deepEqual(through(surface as CreateTicketSurface, structuredClone(item.arguments)), outcome, `${item.name} on ${surface}`)
    }
  }
})

test('TK-V3: nothing changed from before that the fixture does not explain', () => {
  for (const item of saved.cases) {
    for (const [surface, before] of Object.entries(item.before)) {
      const after = item.after[surface]!
      if (before.accepted && !after.accepted) {
        assert.ok(item.newlyRefused?.[surface], `${item.name}: ${surface} newly refuses`)
        continue
      }
      if (!before.accepted && after.accepted) {
        assert.ok(item.newlyAccepted?.[surface], `${item.name}: ${surface} newly accepts`)
        continue
      }
      if (!before.accepted || !after.accepted) continue
      const was = comparable(before.commandInput ?? {})
      const now = comparable(after.commandInput ?? {})
      const changed = Object.keys(was).filter((field) => JSON.stringify(was[field]) !== JSON.stringify(now[field]))
      const gained = Object.keys(now).filter((field) => !(field in was))
      assert.deepEqual(changed.sort(), Object.keys(item.changed?.[surface] ?? {}).sort(), `${item.name}: ${surface} changed fields`)
      assert.deepEqual(gained.sort(), [...(item.gained?.[surface]?.fields ?? [])].sort(), `${item.name}: ${surface} gained fields`)
    }
  }
  // The gains this sweep exists for: a field one door used to drop is honoured there now.
  for (const [name, surface, field] of [
    ['builtin: storyPoints, which it used to drop', 'builtin', 'storyPoints'],
    ['builtin: parentTaskId, which it used to drop', 'builtin', 'parentTaskId'],
    ['mcp: parentTicketId, which it used to drop', 'mcp', 'parentTaskId'],
    ['mcp: assigneeUserId and assigneeAgentId, which it used to drop', 'mcp', 'assigneeUserId'],
  ] as const) {
    const item = saved.cases.find((entry) => entry.name === name)!
    assert.ok(item.before[surface]?.accepted && !(field in item.before[surface]!.commandInput!), `${name} was dropped`)
    assert.ok(field in item.after[surface]!.commandInput!, `${name} is kept now`)
  }
})

test('a door offers the one schema with only its declared differences', () => {
  const wire = Object.keys(createTicketWireFields)
  for (const surface of SURFACES) {
    const { notOffered = [] } = CREATE_TICKET_SURFACE_DIFFERENCES[surface] as { notOffered?: readonly string[] }
    for (const name of notOffered) assert.ok(wire.includes(name), `${surface} can only leave out an argument`)
    assert.deepEqual(Object.keys(createTicketFieldsFor(surface)),
      wire.filter((name) => !notOffered.includes(name)), surface)
    assert.deepEqual(Object.keys(createTicketFieldsFor(surface)), Object.keys(createTicketFieldsFor(surface)), `${surface} is stable`)
  }
  // The route and the builtin offer everything. A program has no conversation to take a project from.
  assert.deepEqual(Object.keys(createTicketFieldsFor('route')), wire)
  assert.deepEqual(Object.keys(createTicketFieldsFor('builtin')), wire)
  assert.deepEqual(Object.keys(createTicketFieldsFor('mcp')), wire.filter((name) => name !== 'attachmentIds'))

  for (const surface of SURFACES) {
    assert.equal(z.object(createTicketFieldsFor(surface)).safeParse(VALID).success, true, `${surface} takes a full argument`)
  }
  const withoutProject = (surface: CreateTicketSurface) =>
    z.object(createTicketFieldsFor(surface)).safeParse({ ...VALID, projectId: undefined })
  assert.equal(withoutProject('route').success && withoutProject('builtin').success, true)
  assert.equal(withoutProject('mcp').success, false, 'MCP requires a project')

  // The words a door writes are for fields it offers, and nothing else.
  assert.throws(() => createTicketFieldsFor('mcp', { attachmentIds: 'No door may describe a field it does not offer.' }),
    /mcp does not offer attachmentIds/)
  // A word for a field is that field's: the description lands on the offered field and nothing else moves.
  const described = createTicketFieldsFor('mcp', { title: 'The ticket\'s title.' })
  assert.equal((described.title as z.ZodTypeAny).description, "The ticket's title.")
  assert.equal((described.title as z.ZodTypeAny)._def.typeName, createTicketFields.title._def.typeName)
  assert.equal((described.purpose as z.ZodTypeAny).description, undefined)
})

test('a due date is read from any date a person can type, and null is none', () => {
  const due = (dueDate: unknown) => CreateTicketInputSchema.parse({ title: 'x', dueDate }).dueDate
  assert.deepEqual(due('2026-12-24T10:00:00Z'), new Date('2026-12-24T10:00:00Z'))
  assert.deepEqual(due('2026-12-31'), new Date('2026-12-31T00:00:00.000Z'))
  assert.equal(due(null), null)
  assert.equal(due(undefined), null)
  assert.equal(CreateTicketInputSchema.safeParse({ title: 'x', dueDate: 'soon' }).success, false)
  // A door whose transport parses the offered shape first (MCP's does) must not
  // turn a cleared due date into the epoch on the way.
  const preParsed = z.object(createTicketFieldsFor('mcp')).parse({ title: 'x', projectId: ID, dueDate: null })
  assert.equal('dueDate' in preParsed ? preParsed.dueDate : undefined, undefined)
})
