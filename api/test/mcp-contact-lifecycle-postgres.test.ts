import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient, type AgentAccessScope } from '@prisma/client'
import { createLivePersonDisplayResolver, upsertContactSuggestion } from '@nessie/team-admin'

import type { McpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { registerCommsCrmRecordRoutes } from '../src/routes/comms/crm-records.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createContactServiceDeps } from '../src/services/comms/contacts/deps.js'
import { CrmRecordError } from '../src/services/comms/crm-records/provider.js'
import { createCrmRecordService } from '../src/services/comms/crm-records/service.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { actorFor, contactsApp, crmRecord, seedContacts, stubCrm } from './comms-contacts-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('paired HTTP tools apply the People routes’ authority, revisions and results', async t => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const crm = stubCrm()
  const person = crmRecord('deepcrm', 'person-1', { displayName: 'Alice', lifecycle: 'lead' })
  crm.records.set(person.key.recordId, person)
  let observedStage: unknown
  const listByLifecycle = crm.provider.listByLifecycle.bind(crm.provider)
  crm.provider.listByLifecycle = async input => {
    observedStage = input
    const page = await listByLifecycle(input)
    const records = page.records.filter(record => record.lifecycle === input.stage)
    return { ...page, records, total: records.length }
  }
  const resolveRecordProvider: NonNullable<Parameters<typeof contactsApp>[3]> = async () => ({
    schema: async () => ({ objectId: 'person', objectType: 'person', nameField: 'name', schemaVersion: '1', fields: [] }),
    list: async () => ({ records: [], nextCursor: null }),
    get: async id => ({ id, displayName: person.displayName, version: '1', values: {}, redactedKeys: [] }),
    create: async () => { throw new Error('Unexpected CRM create') },
    update: async () => { throw new Error('Unexpected CRM update') },
    delete: async () => { throw new Error('Unexpected CRM delete') },
    restore: async () => { throw new Error('Unexpected CRM restore') },
    defineField: async () => { throw new Error('Unexpected CRM field change') },
    updateField: async () => { throw new Error('Unexpected CRM field change') },
    archiveField: async () => { throw new Error('Unexpected CRM field change') },
  })
  const api = contactsApp(prisma, seed, crm, resolveRecordProvider)
  const { app } = api
  t.after(() => app.close())
  const contacts = createContactServiceDeps({ prisma, encryptionKeyRing: 'test-contact-encryption-key',
    deepCrm: { mcpUrl: 'https://crm.example.test/mcp', identity: null }, embeddingModel: null,
    personDisplays: createLivePersonDisplayResolver(), resolveProvider: async () => crm.provider, resolveRecordProvider,
  })
  const businessId = randomUUID()
  let requiresNativeConfirmation = true
  let business = { id: businessId, displayName: 'Harbour', version: '1', values: {}, redactedKeys: [],
    deletedAt: null as string | null }
  const records = createCrmRecordService({ prisma, encryptionKeyRing: 'test-contact-encryption-key',
    secretResolver: { resolve: async () => null }, deepCrm: contacts.deepCrm,
    resolveProvider: async input => ({
      ...await resolveRecordProvider(input),
      schema: async () => ({ objectId: 'business', objectType: 'company', nameField: 'name',
        schemaVersion: 'f'.repeat(64), fields: [] }),
      list: async ({ recordState }) => ({ records: Boolean(business.deletedAt) === (recordState === 'deleted')
        ? [business] : [], nextCursor: null }),
      get: async (id, options) => {
        if (id !== businessId || business.deletedAt && !options?.includeDeleted) {
          throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
        }
        return business
      },
      delete: async (id, version) => {
        if (input.viewer.userId === seed.responder.id) throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
        if (requiresNativeConfirmation) return { state: 'confirmation', tool: 'crm_record_delete',
          args: { id, expected_version: Number(version) }, requestState: 'native-delete-challenge',
          message: 'Delete record?' }
        business = { ...business, version: '2', deletedAt: new Date().toISOString() }
        return { state: 'done', recordId: businessId }
      },
      restore: async () => {
        if (input.viewer.userId === seed.responder.id) throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
        business = { ...business, version: '3', deletedAt: null }
        return { state: 'done', recordId: businessId }
      },
    }),
  })
  const broadcasts: string[] = []
  app.addHook('preHandler', async (request, reply) => {
    if (request.url !== '/mcp') return
    const checked = await verifyAgentAccessCredential(prisma, request.headers.authorization?.slice(7) ?? '')
    if (!checked.ok) return reply.code(401).send({ code: checked.code })
    request.actorContext = checked.actorContext
    request.agentCredential = checked.credential
  })
  const routeDeps = {
    prisma, config: { mode: 'local', api: { publicUrl: 'http://127.0.0.1:5660' },
      integrations: { deepCrmMcpUrl: contacts.deepCrm.mcpUrl } },
    encryptionKeyRing: 'test-contact-encryption-key',
    realtimeHub: { publishWs: async () => { broadcasts.push('contact change') } },
    requireActorContext: () => actorFor(seed.organizationId, seed.manager.id),
  } as unknown as RouteDeps
  registerMcpEndpointRoutes(app, routeDeps, undefined, { contacts, crm: { records } } as McpClientsRuntime)
  registerCommsCrmRecordRoutes(app, routeDeps, records)
  const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: seed.teamA } })
  await prisma.projectMember.createMany({ data: [seed.manager, seed.responder].map(user => ({
    projectId, userId: user.id,
  })) })
  const pair = async (userId: string, scopes: AgentAccessScope[]) => (await mintAgentAccessCredential(prisma, {
    organizationId: seed.organizationId, userId, projectId, teamId: seed.teamA, label: 'Contacts test', scopes,
  })).token
  const manager = await pair(seed.manager.id, ['clients_read', 'clients_write'])
  const member = await pair(seed.responder.id, ['clients_read', 'clients_write'])
  const noScopes = await pair(seed.manager.id, ['boards_read'])
  const origin = await app.listen({ host: '127.0.0.1', port: Number(process.env.NESSIE_API_PORT ?? 0) })
  const call = async (name: string, args: Record<string, unknown> = {}, token = manager) => {
    const reply = await fetch(`${origin}/mcp`, { method: 'POST', headers: {
      authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream',
      'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18',
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: `nessie_clients_${name.startsWith('crm_') ? name : `contact_${name}`}`,
        arguments: args } }), signal: AbortSignal.timeout(30_000) })
    const body = await reply.text()
    assert.equal(reply.status, 200, body)
    const event = body.split('\n').find(line => line.startsWith('data: '))
    assert.ok(event, body)
    return JSON.parse(JSON.parse(event.slice(6)).result.content[0].text)
  }
  const read = async (path: string) => {
    const response = await api.get(`/api/v1/comms/${path}`)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data
  }
  const authority = await seed.authority(seed.teamA, 'deepcrm')
  const [a, b, c, foreign] = await Promise.all([
    seed.hear(seed.endpoints.mail, { provider: 'email', from: 'alice@example.test' }),
    seed.hear(seed.endpoints.mail, { provider: 'email', from: 'bob@example.test' }),
    seed.hear(seed.endpoints.mail, { provider: 'email', from: 'charlie@example.test' }),
    seed.hear(seed.endpoints.sales, { provider: 'email', from: 'private@example.test' }),
  ])
  const key = { kind: 'person', provider: 'deepcrm', objectId: 'person', recordId: person.key.recordId }
  const assign = { contactId: a.contactId, identityId: a.id, assignment: {
    requestId: randomUUID(), expectedRevision: 1, expectedTarget: null, target: key,
  } }
  assert.equal((await call('identity_assign', assign, member)).code, 'CONTACT_FORBIDDEN')
  assert.equal((await call('identity_assign', { ...assign,
    assignment: { ...assign.assignment, expectedRevision: 2 } })).code, 'CONTACT_CHANGED')
  assert.equal((await call('identity_assign', assign)).target?.recordId, key.recordId)
  assert.equal((await read(`contacts/${a.contactId}`)).contact.identities[0].assignment.recordId, key.recordId)
  assert.equal((await call('assignments_list', key, noScopes)).scope, 'clients_read')
  assert.equal((await call('assignments_list', key)).identities[0].id, a.id)

  const linkKey = (id: string) => ({ provider: 'deepcrm', orgId: seed.organizationId, teamId: seed.teamA, recordId: id })
  const link = { action: 'link', contactId: b.contactId, link: { key: linkKey(key.recordId) } }
  assert.equal((await call('record_link_set', link, member)).code, 'CONTACT_FORBIDDEN')
  assert.equal((await call('record_link_set', { ...link, contactId: foreign.contactId })).code, 'CONTACT_NOT_FOUND')
  // The person assignment owns Alice's active link. Use a separate native record for Bob.
  const bob = crmRecord('deepcrm', 'person-2', { displayName: 'Bob' })
  crm.records.set(bob.key.recordId, bob)
  const linked = await call('record_link_set', { ...link, link: { key: linkKey(bob.key.recordId) } })
  assert.equal(linked.key.recordId, bob.key.recordId)
  assert.equal((await read(`contacts/${b.contactId}`)).contact.recordLink.key.recordId, bob.key.recordId)
  const unlink = { action: 'unlink', contactId: b.contactId }
  assert.equal((await call('record_link_set', unlink, member)).code, 'CONTACT_FORBIDDEN')
  assert.deepEqual(await call('record_link_set', unlink), { unlinked: true })
  assert.equal((await read(`contacts/${b.contactId}`)).contact.recordLink, null)

  const mergeInput = async () => ({ action: 'merge', contactId: b.contactId, merge: { mergedContactId: c.contactId,
    survivorRevision: (await read(`contacts/${b.contactId}`)).contact.revision,
    mergedRevision: (await read(`contacts/${c.contactId}`)).contact.revision,
  } })
  const merge = await mergeInput()
  assert.equal((await call('merge_act', merge, member)).code, 'CONTACT_FORBIDDEN')
  assert.equal((await call('merge_act', { ...merge,
    merge: { ...merge.merge, survivorRevision: merge.merge.survivorRevision + 1 } })).code, 'CONTACT_CHANGED')
  const merged = await call('merge_act', merge)
  assert.equal(merged.survivorId, b.contactId)
  const retryMerge = { action: 'retry_crm', mergeId: merged.mergeId }
  const unmerge = { action: 'unmerge', mergeId: merged.mergeId }
  assert.equal((await call('merge_act', retryMerge, noScopes)).scope, 'clients_write')
  assert.equal((await call('merge_act', retryMerge)).crm.state, 'not_requested')
  assert.equal((await call('merge_act', unmerge, member)).code, 'CONTACT_FORBIDDEN')
  assert.equal((await call('merge_act', unmerge)).restoredContactId, c.contactId)
  assert.equal((await read(`contacts/${c.contactId}`)).contact.identities[0].id, c.id)
  assert.equal((await call('merge_act', await mergeInput())).survivorId, b.contactId)
  const split = { action: 'split', contactId: b.contactId, identityId: c.id }
  assert.equal((await call('merge_act', split, member)).code, 'CONTACT_FORBIDDEN')
  const separated = await call('merge_act', split)
  assert.equal((await read(`contacts/${separated.contactId}`)).contact.identities[0].id, c.id)

  await upsertContactSuggestion(prisma, { kind: 'link', contactId: b.contactId, teamId: seed.teamA,
    organizationId: seed.organizationId, authorityId: authority.id, providerRecordId: bob.key.recordId,
    recordType: 'person', evidence: [{ kind: 'crm_email', identityId: b.id, authorityId: authority.id,
      providerRecordId: bob.key.recordId }],
  })
  assert.equal((await call('suggestion_list', {}, noScopes)).scope, 'clients_read')
  const suggestionId = (await call('suggestion_list')).rows[0].id
  const dismiss = { action: 'dismiss', suggestionId }
  const reopen = { action: 'reopen', suggestionId }
  assert.equal((await call('suggestion_set', dismiss, member)).code, 'CONTACT_FORBIDDEN')
  assert.equal((await call('suggestion_set', dismiss)).status, 'dismissed')
  assert.equal((await read('contact-suggestions?status=dismissed')).rows[0].id, suggestionId)
  assert.equal((await call('suggestion_set', reopen, member)).code, 'CONTACT_FORBIDDEN')
  assert.equal((await call('suggestion_set', reopen)).status, 'open')
  assert.equal((await call('list', { countsOnly: true }, noScopes)).scope, 'clients_read')
  assert.deepEqual(await call('list', { countsOnly: true }), await read('contacts/counts'))
  assert.equal((await call('list', { listId: randomUUID(), stage: 'lead' })).code, 'VALIDATION_ERROR')
  assert.equal((await call('list', { endpointId: seed.endpoints.sales.id })).code, 'NOT_FOUND')
  const channelPage = await call('list', { endpointId: seed.endpoints.mail.id })
  assert.deepEqual(channelPage, await read(`contacts?endpointId=${seed.endpoints.mail.id}`))
  assert.ok(channelPage.rows.length)
  const stagePage = await call('list', { stage: 'lead' })
  assert.deepEqual(stagePage, await read(`contacts?teamId=${seed.teamA}&stage=lead`))
  assert.equal(stagePage.rows.length, 1)
  assert.equal((observedStage as { stage: string }).stage, 'lead')
  assert.equal(broadcasts.length, 9)

  const charlie = crmRecord('deepcrm', 'person-3', { displayName: 'Charlie' })
  crm.records.set(charlie.key.recordId, charlie)
  await seed.link(b.contactId, authority.id, bob.key.recordId)
  await seed.link(separated.contactId, authority.id, charlie.key.recordId)
  crm.merge = { state: 'approval_required', error: 'DeepCRM needs approval' }
  const crmMerge = await call('merge_act', { action: 'merge', contactId: b.contactId, merge: {
    mergedContactId: separated.contactId,
    survivorRevision: (await read(`contacts/${b.contactId}`)).contact.revision,
    mergedRevision: (await read(`contacts/${separated.contactId}`)).contact.revision,
    crm: { keepRecordOf: 'survivor', mergeRecords: true },
  } })
  assert.equal(crmMerge.crm.state, 'approval_required')
  const retryCrmMerge = { action: 'retry_crm', mergeId: crmMerge.mergeId }
  assert.equal((await call('merge_act', retryCrmMerge, member)).code, 'CONTACT_FORBIDDEN')
  assert.equal((await call('merge_act', retryCrmMerge)).crm.state, 'approval_required')
  crm.merge = { state: 'done', ref: 'crm-change' }
  assert.equal((await call('merge_act', retryCrmMerge)).crm.state, 'done')
  assert.equal((await read(`contacts/${b.contactId}`)).contact.merges[0].crm.state, 'done')

  const selected = { kind: 'businesses', recordId: businessId }
  const recordPath = `crm-records/businesses/deepcrm/${seed.teamA}/records/${businessId}`
  const detail = await call('crm_record_get', selected)
  const lifecycleInput = (current: typeof detail) => ({ ...selected, record: {
    authorityVersion: current.schema.authorityVersion, schemaVersion: current.schema.schemaVersion,
    version: current.record.version, confirmed: true,
  } })
  const deletion = { ...lifecycleInput(detail), action: 'delete' }
  assert.equal((await call('crm_record_lifecycle', deletion, member)).code, 'CRM_UNAUTHORIZED')
  assert.equal((await call('crm_record_lifecycle', { ...deletion,
    record: { ...deletion.record, version: '2' } })).code, 'CRM_RECORD_CHANGED')
  const pending = await call('crm_record_lifecycle', deletion)
  assert.equal(pending.state, 'confirmation')
  assert.equal((await read(recordPath)).record.deletedAt, null)
  assert.equal((await call('crm_confirm', { target: 'record', kind: selected.kind,
    confirmation: { continuation: pending.continuation, confirmed: true } }, member)).code, 'CRM_CONFIRMATION_INVALID')
  requiresNativeConfirmation = false
  assert.equal((await call('crm_record_lifecycle', deletion)).state, 'done')
  assert.equal((await call('crm_record_get', selected)).code, 'CRM_RECORD_NOT_FOUND')
  const deleted = await call('crm_record_get', { ...selected, includeDeleted: true })
  assert.ok(deleted.record.deletedAt)
  assert.equal((await read(`${recordPath}?includeDeleted=true`)).record.deletedAt, deleted.record.deletedAt)
  assert.equal((await call('crm_record_list', { kind: selected.kind, recordState: 'deleted' })).records[0].id, businessId)
  const restoration = { ...lifecycleInput(deleted), action: 'restore' }
  assert.equal((await call('crm_record_lifecycle', restoration, member)).code, 'CRM_UNAUTHORIZED')
  assert.equal((await call('crm_record_lifecycle', restoration)).state, 'done')
  assert.equal((await read(recordPath)).record.deletedAt, null)
})
