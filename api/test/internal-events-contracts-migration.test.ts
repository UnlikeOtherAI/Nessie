import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  INTERNAL_EVENT_COUNTED_WAKE_OUTCOMES,
  INTERNAL_EVENT_NAME_PATTERN,
  InternalEventScopeKindSchema,
} from '@nessie/schemas'

// The internal-event vocabularies live twice (docs/standards/internal-events.md):
// as Zod the code parses with, and as CHECKs and partial indexes the database
// refuses with. This reads every migration in the order `migrate deploy`
// applies them and holds each one's LATEST definition to the Zod side, as
// ticket-work-contracts-migration.test.ts does for ticket work, so a scope
// kind or a name rule added on one side only fails here and not in a write.

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const migrationsDir = resolve(apiDir, 'prisma/migrations')

const executableSql = (sql: string): string =>
  sql.split('\n').map((line) => line.replace(/--.*$/, '')).join('\n')

const migrations = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^\d+_/.test(entry.name))
  .map((entry) => entry.name)
  .sort()
  .map((name) => ({ name, sql: executableSql(readFileSync(resolve(migrationsDir, name, 'migration.sql'), 'utf8')) }))

/** The latest definition of a constraint or index, to the end of its clause or statement. */
const latest = (kind: 'constraint' | 'index', name: string): string => {
  const pattern = kind === 'constraint'
    ? new RegExp(String.raw`(DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?|CONSTRAINT\s+)"?${name}"?`, 'g')
    : new RegExp(String.raw`(DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?|CREATE\s+(?:UNIQUE\s+)?INDEX\s+)"?${name}"?`, 'g')
  let found: { dropped: boolean; migration: string; rest: string } | null = null
  for (const migration of migrations) {
    for (const match of migration.sql.matchAll(pattern)) {
      found = {
        dropped: /^DROP/i.test(match[1]!),
        migration: migration.name,
        rest: migration.sql.slice(match.index! + match[0].length),
      }
    }
  }
  assert.ok(found, `${kind} ${name} is defined by a migration`)
  assert.equal(found.dropped, false, `${kind} ${name} was dropped by ${found.migration} and not defined again`)
  const end = found.rest.search(kind === 'constraint' ? /\n\s*(?:CONSTRAINT\b|\);)|;/ : /;/)
  return (end === -1 ? found.rest : found.rest.slice(0, end)).replace(/\s+/g, ' ')
}

const quotedStringsInList = (body: string, columnPattern: string): string[] => {
  const listMatch = body.match(
    new RegExp(`${columnPattern}\\s*(?:IN\\s*\\(([^)]*)\\)|=\\s*ANY\\s*\\(\\s*(?:\\(\\s*)?ARRAY\\[([^\\]]*)\\])`),
  )
  assert.ok(listMatch, `expected IN or ANY(ARRAY[...]) list for ${columnPattern} in: ${body}`)
  return [...(listMatch[1] ?? listMatch[2]!).matchAll(/'([^']*)'/g)].map((value) => value[1]!)
}

test('the scope kind CHECK is exactly the Zod scope vocabulary', () => {
  const body = latest('constraint', 'agent_triggers_scope_kind_chk')
  const values = quotedStringsInList(body, '"?scope_kind"?')
  assert.deepEqual([...values].sort(), [...InternalEventScopeKindSchema.options].sort())
})

test('the event name CHECK is exactly the catalogue\'s name pattern', () => {
  const body = latest('constraint', 'agent_triggers_event_name_chk')
  const pattern = body.match(/"?event_name"?\s*~\s*'([^']*)'/)
  assert.ok(pattern, 'the CHECK matches a pattern')
  assert.equal(pattern[1], INTERNAL_EVENT_NAME_PATTERN.source)
})

test('a catalogue trigger has all four columns, and only an event trigger may', () => {
  const body = latest('constraint', 'agent_triggers_internal_event_shape_chk')
  for (const column of ['event_name', 'scope_kind', 'scope_ref']) {
    assert.match(body, new RegExp(`"?${column}"?\\s+IS NULL`), `${column} is null for every other row`)
    assert.match(body, new RegExp(`"?${column}"?\\s+IS NOT NULL`), `${column} is set for a catalogue trigger`)
  }
  assert.match(body, /"?scope_exclusive"?\s*=\s*false/)
  assert.match(body, /"?type"?\s*=\s*'event'::(?:public\.)?"AgentTriggerType"/)
})

test('a fire reads one partial index, and the exclusive one frees the slot of a trigger that is not live', () => {
  const live = latest('index', 'agent_triggers_internal_event_live_idx')
  assert.match(live, /\("?event_name"?,\s*"?scope_kind"?,\s*"?scope_ref"?\)/)
  assert.match(
    live,
    /WHERE\s+\(*"?event_name"?\s+IS NOT NULL\)?\s+AND\s+\(*"?enabled"?\s*=\s*true\)?\s+AND\s+\(*"?status"?\s*=\s*'active'(?:::(?:public\.)?"AgentTriggerStatus")?\)?/,
  )
  const exclusive = latest('index', 'agent_triggers_internal_event_one_live')
  assert.match(
    exclusive,
    /^ ON (?:"?public"?\.)?"?agent_triggers"? (?:USING btree )?\("?event_name"?,\s*"?scope_kind"?,\s*"?scope_ref"?\)/,
  )
  assert.match(
    exclusive,
    /WHERE\s+\(*"?scope_exclusive"?\s*=\s*true\)?\s+AND\s+\(*"?enabled"?\s*=\s*true\)?\s+AND\s+\(*"?status"?\s*=\s*'active'(?:::(?:public\.)?"AgentTriggerStatus")?\)?/,
  )
  assert.ok(
    migrations.some(({ sql }) => /CREATE\s+UNIQUE\s+INDEX\s+"?agent_triggers_internal_event_one_live"?/.test(sql)),
    'the exclusive index is unique',
  )
})

test('a wake limit counts exactly the outcomes that cost a run, through a partial index of its own', () => {
  const index = latest('index', 'agent_trigger_deliveries_subject_wake_idx')
  assert.match(
    index,
    /^ ON (?:"?public"?\.)?"?agent_trigger_deliveries"? (?:USING btree )?\("?trigger_id"?,\s*"?subject_key"?,\s*"?created_at"?\)/,
  )
  const outcomes = quotedStringsInList(index, `\\(*"?payload"?\\s*->>\\s*'outcome'(?:::text)?\\)*`)
  assert.match(index, /WHERE\s+\(*"?subject_key"?\s+IS NOT NULL/)
  assert.deepEqual(outcomes, [...INTERNAL_EVENT_COUNTED_WAKE_OUTCOMES])
})
