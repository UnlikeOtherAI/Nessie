import assert from 'node:assert/strict'
import test from 'node:test'

import type { CommsContactList, CommsCustomerImportBatch, CommsCustomerImportPeople } from '@nessie/schemas'
import { CustomerImportWriteError } from '@nessie/team-admin'

import { createContactServiceDeps } from '../src/services/comms/contacts/deps.js'
import type { CustomerImportDeps } from '../src/services/comms/customer-import/deps.js'
import { registerCommsContactRoutes } from '../src/routes/comms/contacts.js'
import { registerCommsCustomerImportRoutes } from '../src/routes/comms/customer-imports.js'
import { dbFixture } from './comms-customer-import-db-fixture.js'
import { connectClientsMcp } from './mcp-clients-parity-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('paired MCP stages and imports five people, replays one write and reads browser receipts', async (t) => {
  const f = await dbFixture(t)
  const people = Array.from({ length: 5 }, (_, index) =>
    ({ firstName: `Person ${index + 1}`, email: `person${index + 1}@example.test` }))
  const service: CustomerImportDeps = { ...f.deps, source: { ...f.deps.source, allowPairedAccess: true },
    textModel: { chatResult: async () => ({ text: JSON.stringify({ people }), finishReason: 'stop' }) } }
  const { call, url } = await connectClientsMcp(t, { prisma: f.prisma, actor: f.actor, projectId: f.project.id,
    externalOrgId: f.org.externalOrgId!, externalTeamId: f.team.externalTeamId! }, {
    contacts: createContactServiceDeps({ prisma: f.prisma, encryptionKeyRing: f.deps.encryption,
      deepCrm: { mcpUrl: '', identity: null }, embeddingModel: null }),
    imports: { service, apps: { linkedin: { clientId: 'fixture-app', clientSecret: 'synthetic' }, mailchimp: null },
      secretResolver: { resolve: async () => null } },
  }, (app, deps) => {
    registerCommsCustomerImportRoutes(app, deps, f.deps)
    registerCommsContactRoutes(app, deps, { resolveProvider: async () => f.provider })
  })
  const run = <T = CommsCustomerImportBatch>(name: string, args: Record<string, unknown>) =>
    call<T>(`nessie_clients_import_${name}`, args)

  const signIn = await run<{ authorizeUrl: string; sessionId: string }>('source_connect', { provider: 'linkedin' })
  const authorizeUrl = new URL(signIn.authorizeUrl)
  assert.equal(authorizeUrl.hostname, 'www.linkedin.com')
  assert.equal(authorizeUrl.searchParams.get('redirect_uri'), `${url}/api/comms/import-sources/linkedin/callback`)
  assert.ok(authorizeUrl.searchParams.get('state'))
  assert.equal((await run<{ status: string }>('sources_get', { kind: 'session', sessionId: signIn.sessionId })).status, 'pending')
  assert.equal((await run<{ code: string }>('sources_get', { kind: 'audiences', sessionId: signIn.sessionId })).code,
    'IMPORT_REMOTE_UNAUTHORIZED')

  const document = await f.document()
  const documents = await run<{ sources: Array<{ versionId: string }> }>('sources_get', { kind: 'documents' })
  assert.deepEqual(documents.sources.map(source => source.versionId), [document.version.id])
  const saved = await run('create', { destinationConfirmed: true, source: {
    kind: 'document', pageId: document.page.id, versionId: document.version.id,
  } })
  assert.equal(saved.source.kind, 'document')
  assert.equal((await run('configure', { action: 'prepare', importId: saved.id })).selection?.headerRow, 1)
  assert.equal((await run('run', { action: 'cancel', importId: saved.id })).state, 'cancelled')

  const uploadSource = { kind: 'upload', filename: 'Contacts.csv',
    contentBase64: Buffer.from('Name,Email\nSample person,sample@example.test\n').toString('base64') }
  assert.equal((await run<{ code: string }>('create', { destinationConfirmed: true,
    source: { ...uploadSource, contentBase64: '!!!' } })).code, 'INVALID_SOURCE')
  const uploaded = await run('create', { destinationConfirmed: true, source: uploadSource })
  assert.equal(uploaded.source.kind, 'upload')
  const uploadPreview = await run('configure', { action: 'prepare', importId: uploaded.id })
  assert.equal(uploadPreview.selection?.headerRow, 1)
  assert.equal((await run('run', { action: 'cancel', importId: uploaded.id })).state, 'cancelled')

  const batch = await run('create', { destinationConfirmed: true,
    source: { kind: 'text', text: people.map(person => `${person.firstName} ${person.email}`).join('\n') } })
  assert.equal(batch.state, 'source', JSON.stringify(batch))
  const importId = batch.id
  assert.equal((await run('get', { importId })).source.kind, 'text')
  assert.equal((await run('run', { action: 'read_next', importId })).state, 'source')
  const preview = await run('configure', { action: 'preview', importId, selection: { sheet: 'Text', headerRow: 1 } })
  assert.equal(preview.columns[2]?.header, 'Email')
  const incomplete = await run<{ code: string }>('configure', { action: 'map', importId,
    mappings: [{ column: 0, destination: { kind: 'existing', key: 'name' } }] })
  assert.equal(incomplete.code, 'INVALID_MAPPING')
  const propertiesByHeader = new Map([['First name', 'name'], ['Email', 'email']])
  const mapped = await run('configure', { action: 'map', importId, mappings: preview.columns.map(({ index, header }) => {
    const key = propertiesByHeader.get(header)
    return { column: index, destination: key ? { kind: 'existing', key } : { kind: 'ignore' } }
  }) })
  assert.ok(mapped.mappingHash, JSON.stringify(mapped))
  const staged = await run<CommsCustomerImportPeople>('get', { view: 'people', importId })
  assert.equal(staged.total, 5)
  const list = await call<CommsContactList>('nessie_clients_contactlist_write', { action: 'create', name: 'Fixture import list' })
  assert.ok(list.id)
  const chosen = await run('configure', { action: 'choose', importId, includedOrdinals: staged.people.map(row => row.ordinal), listId: list.id })
  assert.equal(chosen.listId, list.id)
  const confirmed = await run('run', { action: 'confirm', importId })
  assert.equal(confirmed.state, 'ready', JSON.stringify(confirmed))
  const stale = await run<{ code: string }>('run', { action: 'execute_next_page', importId, mappingHash: 'f'.repeat(64) })
  assert.equal(stale.code, 'IMPORT_MAPPING_CHANGED')

  const createRecord = f.provider.import!.createRecord
  const attempts: string[] = []
  f.provider.import!.createRecord = async (input) => {
    if (input.values.email === people[0]!.email) {
      attempts.push(input.idempotencyKey)
      if (attempts.length === 1) throw new CustomerImportWriteError(false, 'WRITE_UNCERTAIN')
    }
    return createRecord(input)
  }
  const page = await run('run', { action: 'execute_next_page', importId, mappingHash: confirmed.mappingHash })
  assert.equal(page.counts?.imported, 4, JSON.stringify(page))
  assert.equal(page.counts.uncertain, 1)
  const issues = await run<{ csv: string }>('get', { view: 'issues', importId })
  assert.match(issues.csv, /WRITE_UNCERTAIN/)
  const row = page.rows.find(receipt => receipt.retryEligible)
  assert.ok(row)
  const retried = await run('run', { action: 'retry_row', importId, mappingHash: confirmed.mappingHash, ordinal: row.ordinal })
  assert.equal(retried.counts?.imported, 5, JSON.stringify(retried))
  assert.deepEqual(attempts, [attempts[0], attempts[0]])
  const receipt = await fetch(`${url}/api/v1/comms/customer-imports/${importId}`)
  assert.equal(receipt.status, 200)
  assert.equal((await receipt.json() as { data: CommsCustomerImportBatch }).data.counts.imported, 5)
  const lists = await fetch(`${url}/api/v1/comms/contact-lists`)
  assert.equal(lists.status, 200)
  const listResult = await lists.json() as { data: { lists: CommsContactList[] } }
  assert.equal(listResult.data.lists.find(item => item.id === list.id)?.count, 5)
})
