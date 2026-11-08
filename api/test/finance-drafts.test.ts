import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema, FinanceDraftContentSchema, type FinanceClientResolution } from '@nessie/schemas'
import { financeDraftCalculation, acceptFinanceDraftSources, financeDraftReferenceKey } from '../src/services/finance-drafts/content.js'
import { financeDraftPolicyActor } from '../src/services/finance-drafts/access.js'
import { financeDraftHash } from '../src/services/finance-drafts/receipts.js'
import { registerFinanceDraftRoutes } from '../src/routes/finance-drafts.js'
import type { createFinanceDraftService } from '../src/services/finance-drafts/service.js'
import type { RouteDeps } from '../src/routes/types.js'

const id = '00000000-0000-4000-8000-000000000001'
const ref = { organizationId: id, teamId: id, provider: 'deepcrm' as const, authorityBindingId: id,
  nativeObjectId: 'business-object', nativeRecordId: 'commercial-party' }
const entered = <T>(value: T) => ({ value, source: { kind: 'entered' } })
const intent = () => FinanceDraftContentSchema.parse({ schemaVersion: 1,
  billTo: { role: 'business', reference: ref, commercial: {} }, serviceLocation: null, deliveryContact: null,
  payer: null, issuerIntent: {}, currency: entered('GBP'), issueDate: null, dueDate: null, terms: null,
  lines: [{ lineId: 'one', description: entered('Work'), quantity: entered('1'), unitPrice: entered('100'),
    discountPercent: entered('0'), tax: entered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '20' }] }) }],
  evidence: [] })

test('exact preview has no obligation, revenue, cash or issue admission', () => {
  const result = financeDraftCalculation(intent())
  assert.equal(result.preview?.grossAmount, '120.00')
  assert.equal(result.preview?.taxAmount, '20.00')
  assert.deepEqual(result.validation, { issueReadiness: 'unavailable', obligation: false,
    reasons: ['jurisdiction_rules_unavailable', 'issuer_incomplete', 'bill_to_incomplete'] })
  assert.equal('issued' in result, false)
  const broken = intent(); broken.lines[0]!.unitPrice.value = '999999999999999999'
  broken.lines[0]!.quantity.value = '999999999999'
  assert.throws(() => financeDraftCalculation(broken), { code: 'amount_out_of_range' })
})

test('accepted CRM fields require exact viewer values and revisions; unchanged historical evidence survives rename', () => {
  const content = intent()
  const source = { kind: 'crm' as const, reference: ref, fieldKey: 'displayName', authorityVersion: 'a1',
    schemaVersion: 's1', recordVersion: 'r1', observedAt: '2026-11-08T00:00:00.000Z' }
  content.billTo.commercial.legalName = { value: 'Commercial customer', source }
  const resolved: FinanceClientResolution = { binding: { ...ref, authorityId: id, namespaceId: id },
    client: { reference: ref, role: 'business', displayName: 'Commercial customer', contactFields: [],
      redactedKeys: [], schemaVersion: 's1', recordVersion: 'r1' }, provenance: { source: 'deepcrm',
      authorityVersion: 'a1', catalogSchemaVersion: 'c1', observedAt: '2026-11-08T00:01:00.000Z',
      visibility: 'current_viewer', financialRecords: 'unavailable' } }
  const reads = new Map([[financeDraftReferenceKey(ref), resolved]])
  acceptFinanceDraftSources(content, null, reads)
  assert.equal(content.billTo.commercial.legalName.source.kind, 'crm')
  const changed = structuredClone(content); changed.billTo.commercial.legalName!.value = 'Hidden guess'
  assert.throws(() => acceptFinanceDraftSources(changed, content, reads), { code: 'FINANCE_DRAFT_SOURCE_FIELD_DENIED' })
  resolved.client.displayName = 'New current name'; resolved.client.recordVersion = 'r2'
  assert.doesNotThrow(() => acceptFinanceDraftSources(structuredClone(content), content, reads))
  const reassigned = structuredClone(content)
  reassigned.billTo.reference = { ...ref, nativeRecordId: 'different-commercial-party' }
  assert.throws(() => acceptFinanceDraftSources(reassigned, content, reads),
    { code: 'FINANCE_DRAFT_SOURCE_FIELD_UNSUPPORTED' })
  assert.throws(() => acceptFinanceDraftSources(structuredClone(content), null, reads), { code: 'FINANCE_DRAFT_SOURCE_CHANGED' })
  const file = intent(); file.terms = { value: 'Thirty days', source: { kind: 'file', attachmentId: id, locator: 'page 1' } }
  assert.throws(() => acceptFinanceDraftSources(file, null, reads), { code: 'FINANCE_DRAFT_SOURCE_FILE_REQUIRED' })
})

test('native retry commitment preserves exact values while ignoring JSON member order; ambient project has no policy scope', () => {
  assert.equal(financeDraftHash({ a: 1, b: 2 }), financeDraftHash({ b: 2, a: 1 }))
  assert.notEqual(financeDraftHash({ amount: '1.00' }), financeDraftHash({ amount: '1' }))
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
    tenant: { organizationId: id, teamId: id, projectId: id }, actionContext: { requestId: 'test', channelId: id } })
  assert.equal(financeDraftPolicyActor(actor).tenant.projectId, undefined)
  assert.equal(financeDraftPolicyActor(actor).actionContext.channelId, undefined)
  assert.equal(financeDraftPolicyActor(actor).actor.actorId, id)
})

test('HTTP rejects pilot, CSRF, forged path/body and foreign query inputs before service writes', async t => {
  const app = Fastify(); t.after(() => app.close())
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'test' } })
  let pilot = false; let writes = 0
  const service = { save: async () => { writes++; throw Error('unreachable') } }
  const deps = { requireActorContext: () => actor, requireUserActor: () => true,
    requireSuperAdmin: async (_actor: unknown, reply: { code: (n: number) => { send: (v: unknown) => void } }) => {
      if (pilot) return true; reply.code(403).send({ error: { code: 'FORBIDDEN' } }); return false
    }, parseHeaderValue: (value: string | undefined) => value, isJsonContentType: () => true,
    config: { mode: 'hosted' }, allowedCorsOrigins: new Set(['https://app.example.test']) } as unknown as RouteDeps
  registerFinanceDraftRoutes(app, deps, service as unknown as ReturnType<typeof createFinanceDraftService>)
  const body = { contractVersion: 1, key: id, draftId: id, expectedRevision: 0, content: intent() }
  assert.equal((await app.inject({ method: 'PUT', url: '/api/finance/drafts/' + id, payload: body })).statusCode, 403)
  pilot = true
  assert.equal((await app.inject({ method: 'PUT', url: '/api/finance/drafts/' + id, payload: body })).statusCode, 403)
  const mismatch = await app.inject({ method: 'PUT', url: '/api/finance/drafts/00000000-0000-4000-8000-000000000002',
    headers: { origin: 'https://app.example.test' }, payload: body })
  assert.equal(mismatch.statusCode, 400)
  assert.equal((await app.inject({ url: '/api/finance/drafts?teamId=' + id })).statusCode, 400)
  assert.equal(writes, 0)
})
