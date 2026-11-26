import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema, type FinanceClientBinding, type CrmField } from '@nessie/schemas'
import { registerFinanceClientRoutes } from '../src/routes/finance-clients.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { createFinanceClientService } from '../src/services/finance-clients/service.js'
import { projectFinanceClientRecord, financeClientObjectId, readFinanceClientRole } from
  '../src/services/finance-clients/roles.js'
import { financeClientNamespaceHash } from '../src/services/finance-clients/binding.js'
import { canonicalFinanceCrmEndpoint } from '../src/services/finance-clients/namespace.js'
import { financeClientCursorContext, readFinanceClientCursor, sealFinanceClientCursor } from
  '../src/services/finance-clients/cursor.js'
import type { CommsCrmAuthority } from '@prisma/client'
import type { CrmAuthorityProvider } from '../src/services/comms/crm-records/authority-provider.js'

const id = '00000000-0000-4000-8000-000000000001'
const actor = () => AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'finance-request',
    uoaIdentity: { subject: 'current-viewer', organizationId: 'external-org', teamId: 'external-team',
      tokenVersion: 1 }, uoaTeamRoles: { 'external-team': 'member' } } })
const binding: FinanceClientBinding = { organizationId: id, teamId: id, provider: 'deepcrm',
  authorityBindingId: id, authorityId: id, namespaceId: id }
const reference = { organizationId: id, teamId: id, provider: 'deepcrm', authorityBindingId: id,
  nativeObjectId: 'company-native', nativeRecordId: 'record-1' }
const authority = (): CommsCrmAuthority => ({ id, organizationId: id, teamId: id, provider: 'deepcrm',
  connectionRef: 'deep-crm', providerAccountId: null, externalOrgId: 'external-org', externalTeamId: 'external-team',
  objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails', phoneAttribute: 'phones',
  profileModel: null, profileSetup: null, relationWrite: null, createdAt: new Date(0), updatedAt: new Date(0) })
const field = (key: string, type: CrmField['type'] = 'text'): CrmField => ({ key, type, label: key,
  description: '', multiple: false, required: false, readOnly: false, custom: true, archivable: true,
  options: [], hasDefault: false })
const schema = { objectId: 'company-native', objectType: 'company', nameField: 'name', schemaVersion: 'schema-1',
  fields: [field('name'), field('email', 'email'), field('phone', 'phone'), field('turnover', 'currency')] }

test('ordinary CRM revisions and token refresh never enter binding identity; exact namespace facts do', () => {
  const original = authority()
  const hash = financeClientNamespaceHash(original, id)
  for (const patch of [{ updatedAt: new Date() }, { profileModel: { version: 1 } },
    { objectType: 'renamed-person' }, { displayNameAttribute: 'new-name' }])
    assert.equal(financeClientNamespaceHash({ ...original, ...patch }, id), hash)
  for (const patch of [{ id: 'new-authority' }, { externalOrgId: 'another-org' },
    { externalTeamId: 'another-team' }, { connectionRef: 'replacement' }, { provider: 'hubspot' as const }])
    assert.notEqual(financeClientNamespaceHash({ ...original, ...patch }, id), hash)
  assert.notEqual(financeClientNamespaceHash(original, 'new-endpoint-generation'), hash)
})

test('exact endpoints retain path, reject credentials/query and do not treat display labels as continuity', () => {
  assert.equal(canonicalFinanceCrmEndpoint('https://API.DeepCRM.live:443/mcp'), 'https://api.deepcrm.live/mcp')
  for (const value of ['http://api.deepcrm.live/mcp', 'https://user:secret@api.deepcrm.live/mcp',
    'https://api.deepcrm.live/mcp?token=private', 'https://api.deepcrm.live/mcp#another'])
    assert.throws(() => canonicalFinanceCrmEndpoint(value), { code: 'FINANCE_CLIENT_NAMESPACE_UNPROVEN' })
})

test('projection removes redacted name/contact fields and all monetary/relationship/profile values', () => {
  const record = { id: 'same-native', displayName: 'must-not-leak', version: '4',
    values: { name: 'must-not-leak', email: 'hidden@example.test', phone: '+442079460123',
      turnover: { amount: '2000000', currency: 'GBP' }, relationship: 'hidden-business' },
    redactedKeys: ['name', 'email'] }
  const result = projectFinanceClientRecord(binding, 'business', schema, record)
  assert.equal(result.displayName, null)
  assert.deepEqual(result.contactFields, [{ key: 'phone', label: 'phone', type: 'phone', value: '+442079460123' }])
  assert.equal(JSON.stringify(result).includes('must-not-leak'), false)
  assert.equal(JSON.stringify(result).includes('hidden@example.test'), false)
  assert.equal(JSON.stringify(result).includes('2000000'), false)
  assert.equal(JSON.stringify(result).includes('hidden-business'), false)
})

test('native cursors bind viewer, subject, team, role, query, limit, binding and observed revisions', () => {
  const query = { role: 'business' as const, authorityBindingId: id, query: 'Harbour', limit: 25 }
  const context = financeClientCursorContext(actor(), binding, query, 'authority-1', 'schema-1')
  const token = sealFinanceClientCursor('isolated-test-ring', 'native-page-2', context)!
  assert.equal(readFinanceClientCursor('isolated-test-ring', token, context), 'native-page-2')
  assert.equal(token.includes('native-page-2'), false)
  for (const patch of [{ actorId: 'other' }, { subject: 'other' }, { teamId: 'other' }, { bindingId: 'other' },
    { role: 'person' }, { queryHash: 'different-query' }, { limit: 100 }])
    assert.throws(() => readFinanceClientCursor('isolated-test-ring', token, { ...context, ...patch }),
      { code: 'FINANCE_CLIENT_CURSOR_INVALID' })
  for (const patch of [{ authorityVersion: 'authority-2' }, { schemaVersion: 'schema-2' }])
    assert.throws(() => readFinanceClientCursor('isolated-test-ring', token, { ...context, ...patch }),
      { code: 'FINANCE_CLIENT_SOURCE_CHANGED' })
  assert.throws(() => readFinanceClientCursor('wrong-ring', token, context), { code: 'FINANCE_CLIENT_CURSOR_INVALID' })
})

test('only exact business/person objects can become client readers; runtime native-ID mismatch refuses', async () => {
  const catalog = { objects: [{ id: 'company-native', key: 'company', label: 'Companies', nameField: 'name' },
    { id: 'person-native', key: 'person', label: 'People', nameField: 'name' },
    { id: 'location-native', key: 'location', label: 'Locations', nameField: 'name' }],
    relations: [], schemaVersion: 'catalog-1', capabilities: { records: { state: 'ready' as const },
      objectDefinition: { state: 'ready' as const }, associationMetadata: { state: 'ready' as const },
      associationWrite: { state: 'ready' as const } } }
  assert.equal(financeClientObjectId('business', authority(), null, catalog), 'company-native')
  assert.equal(financeClientObjectId('person', authority(), null, catalog), 'person-native')
  assert.throws(() => financeClientObjectId('person', authority(),
    { version: 1, objects: {}, relations: {}, presentations: [] }, catalog),
  { code: 'FINANCE_CLIENT_ROLE_UNCONFIGURED' })
  const provider = { record: async () => ({ schema: async () => ({ ...schema, objectId: 'reused-slug-new-id' }) }) }
  await assert.rejects(readFinanceClientRole(provider as unknown as CrmAuthorityProvider, catalog, 'company-native'),
    { code: 'FINANCE_CLIENT_SCHEMA_MISMATCH' })
})

test('HTTP pilot gate rejects ordinary owners, agents and revoked eligibility before protected delivery', async t => {
  const app = Fastify()
  let current = actor()
  let pilot = false
  let reads = 0
  let retireDuringRead = false
  const service = { capabilities: async () => {
    reads += 1
    if (retireDuringRead) pilot = false
    return { state: 'unavailable', code: 'FINANCE_CLIENT_UNAVAILABLE' }
  }, search: async () => { reads += 1; throw Error('unreachable') },
  resolve: async () => { reads += 1; throw Error('unreachable') },
  transitionNamespace: async () => { reads += 1; return { namespaceId: id } } }
  const deps = { requireActorContext: () => current,
    requireUserActor: (value: typeof current, reply: { code: (status: number) => { send: (v: unknown) => void } }) => {
      if (value.actor.actorType === 'user') return true
      reply.code(403).send({ error: { code: 'HUMAN_REQUIRED' } }); return false
    },
    requireSuperAdmin: async (_value: unknown, reply: { code: (status: number) => { send: (v: unknown) => void } }) => {
      if (pilot) return true
      reply.code(403).send({ error: { code: 'FORBIDDEN' } }); return false
    },
    parseHeaderValue: (value: string | undefined) => value,
    isJsonContentType: () => true, config: { mode: 'hosted' },
    allowedCorsOrigins: new Set(['https://app.example.test']),
  } as unknown as RouteDeps
  registerFinanceClientRoutes(app, deps, service as unknown as ReturnType<typeof createFinanceClientService>)
  t.after(() => app.close())
  const url = '/api/finance/clients/capabilities'
  assert.equal((await app.inject({ url })).statusCode, 403)
  assert.equal(reads, 0, 'organisation owner is not platform pilot admission')
  pilot = true
  assert.equal((await app.inject({ url })).statusCode, 200)
  retireDuringRead = true
  assert.equal((await app.inject({ url })).statusCode, 403)
  current = AuthorizedActionContextSchema.parse({ ...actor(), actor: { actorType: 'agent', actorId: id } })
  pilot = true
  const beforeAgent = reads
  assert.equal((await app.inject({ url })).statusCode, 403)
  assert.equal(reads, beforeAgent)
  current = actor()
  const forged = '/api/finance/clients?role=business&authorityBindingId=' + id + '&teamId=' + id
  assert.equal((await app.inject({ url: forged })).statusCode, 400)
  const beforeCsrf = reads
  assert.equal((await app.inject({ method: 'POST', url: '/api/finance/clients/namespace-transition',
    headers: { origin: 'https://evil.example' },
    payload: { expectedNamespaceId: id, endpoint: 'https://api.deepcrm.live/mcp', confirmed: true } })).statusCode, 403)
  assert.equal(reads, beforeCsrf)
  assert.equal((await app.inject({ method: 'POST', url: '/api/finance/clients',
    payload: { reference } })).statusCode, 404, 'no CRM or financial write operation is registered')
})
