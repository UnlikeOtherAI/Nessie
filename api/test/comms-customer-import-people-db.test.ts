import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ModelClient } from '@nessie/runtime'
import { sealSecret } from '@nessie/runtime'
import { CommsCustomerImportBatchSchema, CommsCustomerImportPeopleSchema, type CommsCustomerImportMapping } from '@nessie/schemas'
import { chooseCustomerImportPeople, detectImportSelection, prepareCustomerImport } from '../src/services/comms/customer-import/auto-prepare.js'
import { executeCustomerImportPage } from '../src/services/comms/customer-import/execution.js'
import { listCustomerImportPeople } from '../src/services/comms/customer-import/people.js'
import { confirmCustomerImport, createCustomerImport } from '../src/services/comms/customer-import/preparation.js'
import { readCustomerImport } from '../src/services/comms/customer-import/view.js'
import { dbFixture, errorCode } from './comms-customer-import-db-fixture.js'
import { property } from './comms-customer-import-values.js'

/**
 * From a staged table to people a person checks, chooses and adds
 * (docs/client-import-api.md → "Review and choice"), against real Postgres
 * with a stub CRM and a scripted mapping model.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

// An export with a notes preamble before its header, as LinkedIn's Connections.csv has, and a blank line in the data.
const EXPORT = [
  'Notes:',
  '"When exporting your connection data, some email addresses are missing, by design."',
  '',
  'First Name,Last Name,Email Address,Company',
  'Jana,Nováková,jana@example.test,Acme s.r.o.',
  '太郎,山田,taro@example.test,',
  ',,,',
  'Existing,Person,existing@example.test,Old Co',
  'No,Email,not-an-email,Delta',
  'Same,Again,JANA@example.test,Acme',
].join('\n')

/** A model that maps the two name columns to the name, the address to the email, and ignores the rest. */
const mapper = (mappings: CommsCustomerImportMapping[]) =>
  ({ chatJson: async () => ({ mappings }) }) as unknown as Pick<ModelClient, 'chatJson'>
const NAME_SPLIT: CommsCustomerImportMapping[] = [
  { column: 0, destination: { kind: 'existing', key: 'name' } },
  { column: 1, destination: { kind: 'existing', key: 'name' } },
  { column: 2, destination: { kind: 'existing', key: 'email' } },
  { column: 3, destination: { kind: 'ignore' } },
]

const prepared = async (t: test.TestContext) => {
  const f = await dbFixture(t)
  // The CRM keeps a person's name as one value, as DeepCRM's standard template does.
  f.live.properties[0] = property('name', { isName: true, required: true, type: 'personal_name', providerType: 'personal_name' })
  f.deps.modelClient = mapper(NAME_SPLIT)
  const created = await createCustomerImport(f.deps, f.actor, f.upload(EXPORT))
  const batch = await prepareCustomerImport(f.deps, f.actor, created.id)
  return { f, batch }
}

dbTest('prepare finds the heading under a preamble, joins a name split over two columns and checks every row', async (t) => {
  const { f, batch } = await prepared(t)
  assert.deepEqual(batch.selection, { sheet: batch.sheets[0]!.name, headerRow: 4 })
  assert.equal(batch.state, 'mapping'); assert.ok(batch.mappingHash); assert.equal(batch.suggestion.state, 'suggested')
  assert.deepEqual(batch.validation?.counts, { total: 6, imported: 0, skipped: 1, invalid: 2, failed: 0, uncertain: 0, pending: 3 })
  assert.equal(f.writes.length, 0)

  const people = CommsCustomerImportPeopleSchema.parse(await listCustomerImportPeople(f.deps, f.actor, batch.id))
  // The blank line is left out and counted; every other row is there, in source order, as its own text.
  assert.deepEqual([people.total, people.addable, people.blank, people.nextCursor], [5, 3, 1, null])
  assert.deepEqual(people.people.map((person) => [person.ordinal, person.name, person.details, person.issue?.code ?? null]), [
    [5, 'Jana Nováková', ['jana@example.test'], null],
    [6, '太郎 山田', ['taro@example.test'], null],
    [8, 'Existing Person', ['existing@example.test'], null],
    [9, 'No Email', ['not-an-email'], 'INVALID_EMAIL'],
    [10, 'Same Again', ['JANA@example.test'], 'FILE_DUPLICATE'],
  ])
  const firstPage = await listCustomerImportPeople(f.deps, f.actor, batch.id, 0, 2)
  assert.deepEqual(firstPage.people.map((person) => person.ordinal), [5, 6]); assert.equal(firstPage.nextCursor, 6)
  assert.deepEqual((await listCustomerImportPeople(f.deps, f.actor, batch.id, 6, 2)).people.map((person) => person.ordinal), [8, 9])
  // The staged people are their owner's: nobody else can list them.
  await assert.rejects(listCustomerImportPeople(f.deps, { ...f.actor, actor: { ...f.actor.actor, actorId: randomUUID() } }, batch.id),
    errorCode('IMPORT_NOT_FOUND'))
})

dbTest('only the chosen rows are written; made and already-existing people join the chosen list', async (t) => {
  const { f, batch } = await prepared(t)
  const list = await f.prisma.commsContactList.create({ data: { organizationId: f.org.id, teamId: f.team.id, name: 'Workshop guests' } })
  f.provider.findByIdentity = async (identity) => identity.email === 'existing@example.test' ? [f.summary('old-record')] : []

  await assert.rejects(chooseCustomerImportPeople(f.deps, f.actor, batch.id, { includedOrdinals: [5, 99], listId: null }),
    errorCode('INVALID_CHOICE'))
  await assert.rejects(chooseCustomerImportPeople(f.deps, f.actor, batch.id, { includedOrdinals: [5], listId: randomUUID() }),
    errorCode('CONTACT_LIST_NOT_FOUND'))
  // The person unticked row 6 and kept the two others that can be added.
  let chosen = await chooseCustomerImportPeople(f.deps, f.actor, batch.id, { includedOrdinals: [8, 5, 5], listId: list.id })
  assert.deepEqual([chosen.chosenRows, chosen.listId, chosen.counts.total], [2, list.id, 2])
  chosen = CommsCustomerImportBatchSchema.parse(await confirmCustomerImport(f.deps, f.actor, batch.id))
  assert.equal(chosen.state, 'ready')

  const done = await executeCustomerImportPage(f.deps, f.actor, batch.id, chosen.mappingHash!)
  assert.equal(done.state, 'completed')
  assert.deepEqual(done.counts, { total: 2, imported: 1, skipped: 1, invalid: 0, failed: 0, uncertain: 0, pending: 0 })
  assert.equal(done.existingRows, 1)
  // One record made, with the name joined in column order; the row left out was never converted or checked.
  assert.deepEqual(f.writes.map((write) => write.values), [{ name: { full: 'Jana Nováková' }, email: 'jana@example.test' }])
  assert.deepEqual(done.rows.map((row) => [row.ordinal, row.outcome, row.code, row.recordKey?.recordId ?? null]), [
    [5, 'imported', null, 'record-1'], [8, 'skipped', 'EXISTING_IDENTITY', 'old-record'],
  ])
  const members = await f.prisma.commsContactListMember.findMany({ where: { listId: list.id }, orderBy: { providerRecordId: 'asc' } })
  assert.deepEqual(members.map((row) => [row.providerRecordId, row.authorityId, row.addedByUserId]), [
    ['old-record', f.authority.id, f.actor.actor.actorId], ['record-1', f.authority.id, f.actor.actor.actorId],
  ])
  // Once writes have started the choice is fixed, as the mapping is.
  await assert.rejects(chooseCustomerImportPeople(f.deps, f.actor, batch.id, { includedOrdinals: null, listId: null }),
    errorCode('IMPORT_IMMUTABLE'))
})

dbTest('a list removed mid-import does not undo the contact; without a choice every row is in', async (t) => {
  const { f, batch } = await prepared(t)
  const list = await f.prisma.commsContactList.create({ data: { organizationId: f.org.id, teamId: f.team.id, name: 'Gone soon' } })
  await chooseCustomerImportPeople(f.deps, f.actor, batch.id, { includedOrdinals: null, listId: list.id })
  const ready = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(ready.chosenRows, null); assert.equal(ready.counts.total, 6)
  await f.prisma.commsContactList.delete({ where: { id: list.id } })
  let run = await executeCustomerImportPage(f.deps, f.actor, batch.id, ready.mappingHash!)
  run = await executeCustomerImportPage(f.deps, f.actor, batch.id, ready.mappingHash!)
  assert.equal(run.state, 'completed'); assert.equal(run.listId, null)
  assert.deepEqual(run.counts, { total: 6, imported: 3, skipped: 1, invalid: 2, failed: 0, uncertain: 0, pending: 0 })
  assert.equal(f.writes.length, 3)
})

dbTest('without a usable mapping prepare leaves the person at the mapping step, and a new mapping resets the choice', async (t) => {
  const f = await dbFixture(t)
  let batch = await prepareCustomerImport(f.deps, f.actor, (await createCustomerImport(f.deps, f.actor, f.upload(EXPORT))).id)
  assert.equal(batch.suggestion.state, 'manual_required'); assert.equal(batch.mappingHash, null); assert.equal(batch.validation, null)
  await assert.rejects(listCustomerImportPeople(f.deps, f.actor, batch.id), errorCode('IMPORT_MAPPING_REQUIRED'))

  // A proposal the CRM's rules refuse (no name mapped) is the person's to finish, never an error.
  f.deps.modelClient = mapper(NAME_SPLIT.map((mapping) => ({ column: mapping.column, destination: { kind: 'ignore' as const } })))
  batch = await prepareCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.suggestion.state, 'suggested'); assert.equal(batch.mappingHash, null)

  // In a CRM whose name is plain text, two columns on one property stay refused.
  f.deps.modelClient = mapper(NAME_SPLIT)
  batch = await prepareCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.suggestion.state, 'manual_required'); assert.equal(batch.suggestion.code, 'MODEL_OUTPUT_INVALID')

  f.live.properties[0] = property('name', { isName: true, required: true, type: 'personal_name', providerType: 'personal_name' })
  batch = await prepareCustomerImport(f.deps, f.actor, batch.id)
  await chooseCustomerImportPeople(f.deps, f.actor, batch.id, { includedOrdinals: [5], listId: null })
  batch = await prepareCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.chosenRows, null); assert.equal(batch.counts.total, 6)
})

dbTest('staging sealed before rows could be chosen still opens, with every row in', async (t) => {
  const { f, batch } = await prepared(t)
  const { openImportStaging } = await import('../src/services/comms/customer-import/staging.js')
  const row = await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } })
  const { remote: _remote, included: _included, ...older } = openImportStaging(f.deps.encryption, row)
  await f.prisma.commsCustomerImportBatch.update({ where: { id: batch.id }, data: {
    stagingCiphertext: sealSecret(f.deps.encryption, JSON.stringify(older), `comms.customer-import.${batch.id}`),
  } })
  const read = await readCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(read.chosenRows, null); assert.equal(read.reading, null); assert.equal(read.validation?.counts.total, 6)
})

test('a heading is the first row with two values, or the first with any in a one-column table', () => {
  const sheet = (name: string, rows: Array<Array<string | null>>) => ({
    name, columns: Math.max(...rows.map((row) => row.length)),
    rows: rows.map((values, index) => ({ ordinal: index + 1, values, issues: [] })),
  })
  assert.deepEqual(detectImportSelection([sheet('Notes', [['Notes:'], [null]]), sheet('People', [['Name', 'Email'], ['A', 'a@x']])]),
    { sheet: 'People', headerRow: 1 })
  assert.deepEqual(detectImportSelection([sheet('S', [['Poznámky'], [null, null], ['Jméno', 'E-mail'], ['A', 'a@x']])]),
    { sheet: 'S', headerRow: 3 })
  assert.deepEqual(detectImportSelection([sheet('Emails', [['Email'], ['a@x'], ['b@x']])]), { sheet: 'Emails', headerRow: 1 })
  assert.equal(detectImportSelection([sheet('Empty', [['Only a heading', 'and another']])]), null)
})
