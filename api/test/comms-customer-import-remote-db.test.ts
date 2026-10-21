import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelClient, ModelMessage, ModelOptions } from '@nessie/runtime'
import { COMMS_CUSTOMER_IMPORT_LIMITS, type CommsCustomerImportCreate } from '@nessie/schemas'
import { createCustomerImport, previewCustomerImport } from '../src/services/comms/customer-import/preparation.js'
import { prepareCustomerImport } from '../src/services/comms/customer-import/auto-prepare.js'
import { continueCustomerImportRead } from '../src/services/comms/customer-import/remote-read.js'
import type { RemoteContactSource, RemoteSourceRef } from '../src/services/comms/customer-import/remote.js'
import { CustomerImportError } from '../src/services/comms/customer-import/errors.js'
import { openImportStaging } from '../src/services/comms/customer-import/staging.js'
import { dbFixture, errorCode } from './comms-customer-import-db-fixture.js'

/**
 * Sources that are not a file — another service read a page at a time, and
 * pasted text read by the model — staged as the same table an upload becomes
 * (docs/client-import-api.md → "Sources"). Real Postgres; the service and the
 * model are scripted.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

/** A service holding `pages` of people, recording every call made to it. */
const service = (pages: Array<Array<Array<string | null>>>) => {
  const calls: string[] = []
  const refs: RemoteSourceRef[] = []
  const source: RemoteContactSource = {
    open: async () => { calls.push('open'); return { label: 'Newsletter', headers: ['Email', 'First Name'], fields: ['email_address', 'FNAME'], cursor: pages.length ? '0' : null } },
    page: async ({ cursor, fields }) => {
      calls.push(`page:${cursor}:${fields.join('+')}`)
      const index = Number(cursor)
      return { rows: pages[index]!, cursor: index + 1 < pages.length ? String(index + 1) : null }
    },
    close: async () => { calls.push('close') },
  }
  return { calls, refs, source }
}
const mailchimp = (teamId: string): CommsCustomerImportCreate => ({ teamId, destinationConfirmed: true,
  source: { kind: 'mailchimp', sessionId: '00000000-0000-4000-8000-000000000001', audienceId: 'a1b2c3' } })

dbTest('another service is read a page at a time into one staged table, and nothing else starts before it ends', async (t) => {
  const f = await dbFixture(t)
  const remote = service([[['jana@example.test', 'Jana'], ['taro@example.test', '太郎']], [['  ', null], ['x'.repeat(4001), 'Long']]])
  f.deps.remoteSourceFor = async (actor, teamId, ref) => {
    assert.equal(actor.actor.actorId, f.actor.actor.actorId); assert.equal(teamId, f.team.id)
    remote.refs.push(ref)
    return remote.source
  }
  let batch = await createCustomerImport(f.deps, f.actor, mailchimp(f.team.id))
  assert.equal(batch.state, 'reading'); assert.deepEqual(batch.reading, { rows: 0 })
  assert.deepEqual([batch.source.kind, batch.source.label, batch.source.filename], ['mailchimp', 'Newsletter', ''])
  assert.deepEqual(remote.refs[0], { kind: 'mailchimp', sessionId: '00000000-0000-4000-8000-000000000001', target: 'a1b2c3' })
  await assert.rejects(previewCustomerImport(f.deps, f.actor, batch.id, { sheet: 'Contacts', headerRow: 1 }), errorCode('IMPORT_STILL_READING'))
  await assert.rejects(prepareCustomerImport(f.deps, f.actor, batch.id), errorCode('IMPORT_STILL_READING'))

  batch = await continueCustomerImportRead(f.deps, f.actor, batch.id)
  assert.equal(batch.state, 'source'); assert.equal(batch.reading, null)
  assert.deepEqual(batch.sheets, [{ name: 'Contacts', rows: 5, columns: 2 }])
  // The source is resolved afresh for the read, with the fields it named when it was opened, and closed once at the end.
  assert.deepEqual(remote.calls, ['open', 'page:0:email_address+FNAME', 'page:1:email_address+FNAME', 'close'])
  const stage = openImportStaging(f.deps.encryption, await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } }))
  assert.deepEqual(stage.workbook[0]!.rows.map((row) => [row.ordinal, row.values, row.issues]), [
    [1, ['Email', 'First Name'], []], [2, ['jana@example.test', 'Jana'], []], [3, ['taro@example.test', '太郎'], []],
    // Blank text is no value, and a value too long to stage marks its row rather than being cut.
    [4, [null, null], []], [5, [null, 'Long'], [{ column: 0, code: 'CELL_ERROR' }]],
  ])
  // No credential is ever staged, and a finished read asks the service nothing more.
  assert.doesNotMatch(JSON.stringify(stage), /token|secret/i)
  assert.equal((await continueCustomerImportRead(f.deps, f.actor, batch.id)).state, 'source')
  assert.equal(remote.calls.length, 4)
})

dbTest('a sign-in that ended stops the read where it stands, and an oversized source is refused whole', async (t) => {
  const f = await dbFixture(t)
  const remote = service([[['a@example.test', 'A']], [['b@example.test', 'B']]])
  let allowed = true
  f.deps.remoteSourceFor = async () => {
    if (!allowed) throw new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'The sign-in has ended. Connect again.')
    return remote.source
  }
  const batch = await createCustomerImport(f.deps, f.actor, mailchimp(f.team.id))
  allowed = false
  await assert.rejects(continueCustomerImportRead(f.deps, f.actor, batch.id), errorCode('IMPORT_REMOTE_UNAUTHORIZED'))
  // Nothing was read, so nothing was lost: the batch still waits at its first page.
  assert.deepEqual((await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } })).state, 'reading')

  const many = Array.from({ length: COMMS_CUSTOMER_IMPORT_LIMITS.rows / 2 + 1 }, (_, index) => [`p${index}@example.test`, 'P'])
  const big = service([many, many])
  f.deps.remoteSourceFor = async () => big.source
  const oversized = await createCustomerImport(f.deps, f.actor, mailchimp(f.team.id))
  await assert.rejects(continueCustomerImportRead(f.deps, f.actor, oversized.id), errorCode('IMPORT_REMOTE_TOO_LARGE'))
  assert.equal(big.calls.at(-1), 'close')
  // A server without the source wired says so instead of failing.
  delete f.deps.remoteSourceFor
  await assert.rejects(createCustomerImport(f.deps, f.actor, mailchimp(f.team.id)), errorCode('IMPORT_REMOTE_UNAVAILABLE'))
})

const model = (answer: (messages: ModelMessage[], options?: ModelOptions) => { text: string; finishReason?: 'stop' | 'length' }) =>
  ({ chatResult: async (messages: ModelMessage[], options?: ModelOptions) => answer(messages, options) }) as unknown as Pick<ModelClient, 'chatResult'>
const pasted = (teamId: string, text: string): CommsCustomerImportCreate =>
  ({ teamId, destinationConfirmed: true, source: { kind: 'text', text } })

// Mixed languages, a signature, slang and a typo: what a person actually pastes.
const NOTES = [
  'Ahoj, posílám kontakty z veletrhu: Jana Nováková (Acme s.r.o.), jana@acme.cz, +420 605 123 456.',
  '山田太郎さん — 営業部長, taro@example.co.jp',
  'btw also met Marek from Brno Robotcs, no email yet lol',
].join('\n')

dbTest('pasted text is read by the model into the same staged table, billed to the person and team that asked', async (t) => {
  const f = await dbFixture(t)
  let asked: { messages: ModelMessage[]; options: ModelOptions | undefined } | null = null
  f.deps.textModel = model((messages, options) => {
    asked = { messages, options }
    return { text: JSON.stringify({ people: [
      { firstName: 'Jana', lastName: 'Nováková', email: 'jana@acme.cz', phone: '+420605123456', company: 'Acme s.r.o.' },
      { firstName: '太郎', lastName: '山田', email: 'taro@example.co.jp', jobTitle: '営業部長' },
      { firstName: 'Marek', company: 'Brno Robotcs', email: '' },
      { firstName: ' ', lastName: null },
    ] }), finishReason: 'stop' }
  })
  const batch = await createCustomerImport(f.deps, f.actor, pasted(f.team.id, NOTES))
  assert.equal(batch.state, 'source'); assert.equal(batch.source.kind, 'text'); assert.equal(batch.reading, null)
  assert.deepEqual(batch.sheets, [{ name: 'Text', rows: 4, columns: 6 }])
  const stage = openImportStaging(f.deps.encryption, await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } }))
  assert.deepEqual(stage.workbook[0]!.rows.map((row) => row.values), [
    ['First name', 'Last name', 'Email', 'Phone', 'Company', 'Job title'],
    ['Jana', 'Nováková', 'jana@acme.cz', '+420605123456', 'Acme s.r.o.', null],
    ['太郎', '山田', 'taro@example.co.jp', null, null, '営業部長'],
    // An entry with nothing in it is not a person; an empty value is no value.
    ['Marek', null, null, null, 'Brno Robotcs', null],
  ])
  // The text goes to the model as data, whole and unaltered, under an instruction that says so.
  assert.match(asked!.messages[0]!.content, /untrusted/); assert.equal(asked!.messages[1]!.content, NOTES)
  assert.equal(asked!.options?.usage?.systemComponent, 'clients-text-people')
  assert.equal(asked!.options?.usage?.teamId, f.team.id); assert.equal(asked!.options?.usage?.userId, f.actor.actor.actorId)
  assert.deepEqual(asked!.options?.responseFormat, { type: 'json_object' })
  // The pasted text itself is kept nowhere readable: only its hash names the source.
  const stored = await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } })
  assert.doesNotMatch(JSON.stringify(stored.source) + stored.stagingCiphertext, /veletrhu|Nováková/)
})

dbTest('a cut-off, empty, unreadable or unavailable reading stages nothing', async (t) => {
  const f = await dbFixture(t)
  const before = await f.prisma.commsCustomerImportBatch.count({ where: { organizationId: f.org.id } })
  const attempt = (answer: Parameters<typeof model>[0] | null) => {
    f.deps.textModel = answer ? model(answer) : null
    return createCustomerImport(f.deps, f.actor, pasted(f.team.id, NOTES))
  }
  // A cut-off answer would lose the people after the cut, so it is refused rather than staged short.
  await assert.rejects(attempt(() => ({ text: '{"people":[{"firstName":"Jana"}', finishReason: 'length' })), errorCode('IMPORT_TEXT_TOO_LONG'))
  await assert.rejects(attempt(() => ({ text: '{"people":[]}', finishReason: 'stop' })), errorCode('IMPORT_TEXT_NO_PEOPLE'))
  await assert.rejects(attempt(() => ({ text: 'Here are the people you asked for.' })), errorCode('IMPORT_TEXT_FAILED'))
  await assert.rejects(attempt(() => ({ text: '{"people":"none"}' })), errorCode('IMPORT_TEXT_FAILED'))
  await assert.rejects(attempt(() => { throw new Error('credits exhausted') }), errorCode('IMPORT_TEXT_FAILED'))
  await assert.rejects(attempt(null), errorCode('IMPORT_TEXT_UNAVAILABLE'))
  assert.equal(await f.prisma.commsCustomerImportBatch.count({ where: { organizationId: f.org.id } }), before)
})
