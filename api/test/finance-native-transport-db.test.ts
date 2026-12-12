import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { FinanceNativeTransportContextSchema, FinanceNativeTransportDocumentsSchema,
  FinanceNativeMutationResultSchema, FinanceNativeRecoveredOperationSchema } from '@nessie/schemas/finance-native-transport'
import { registerFinanceNativeRoutes, type FinanceNativeRouteOptions } from '../src/routes/finance-native.js'
import { financeDocumentOperations } from '../src/routes/finance-native-composition.js'
import { createFinanceNativeTransportServices } from '../src/services/finance-native-transport/services.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { fenceTransactionBoundary } from './finance-native-commit-fence.fixture.js'
import { createFinanceNativeCoreFixture } from './finance-native-core-fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'
import { issueJourneySession } from './fixtures/finance-journey-session.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = financeNamespaceDbAvailable ? test : test.skip
const appFor = (f: Awaited<ReturnType<typeof createFinanceNativeCoreFixture>>, options?: FinanceNativeRouteOptions) => {
  const app = Fastify()
  registerFinanceNativeRoutes(app, { prisma: f.prisma, encryptionKeyRing: f.serviceDeps.encryptionKeyRing,
    requireActorContext: () => f.state.actor,
    requireUserActor: () => true, allowedCorsOrigins: new Set(['https://nessie.test']),
    config: { mode: 'local' }, parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
    isJsonContentType: () => true } as unknown as RouteDeps, options)
  return app
}
const headers = { origin: 'https://nessie.test', 'content-type': 'application/json' }

dbTest('signed context bounds discovery and rechecks authority and the exact grants after reading the ledger', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  await f.configure()
  const revoked = await f.grant({ resourceType: 'finance_invoice', action: 'edit' })
  await f.grant({ resourceType: 'finance_settlement', action: 'link' })
  await createPolicyRule(f.prisma, { organizationId: f.org.id, scope: 'team', scopeId: f.sibling.id,
    resourceType: 'finance_credit', action: 'create', effect: 'allow', createdBy: f.actor.actor.actorId,
    bindings: [{ actorType: 'user', actorId: f.actor.actor.actorId }] })
  const { session, authenticate } = await issueJourneySession(f)
  let completedTransactions = 0
  let afterFirstRead: (() => Promise<void>) | undefined
  const prisma = fenceTransactionBoundary(f.prisma, { afterCommit: async () => {
    if (++completedTransactions === 1) await afterFirstRead?.()
  } })
  const app = Fastify(); t.after(() => app.close())
  app.addHook('preHandler', async (request, reply) => { await authenticate(request, reply) })
  registerFinanceNativeRoutes(app, { prisma, requireActorContext: request => request.actorContext,
    requireUserActor: actor => actor.actor.actorType === 'user' } as RouteDeps)
  const read = (suffix = '') => {
    completedTransactions = 0
    return app.inject({ url: '/api/v1/finance/native/context' + suffix,
      headers: { authorization: 'Bearer ' + session.token } })
  }
  const beforeRequests = f.human.state.signedRequests
  const initial = await read()
  assert.equal(initial.statusCode, 200, initial.body)
  assert.equal(initial.headers['cache-control'], 'private, no-store')
  const data = FinanceNativeTransportContextSchema.parse(initial.json().data)
  assert.deepEqual(data, { contractVersion: 1, organizationId: f.org.id, teamId: f.team.id,
    ledger: { id: f.ledgerId }, effects: 'unavailable', customerAvailability: 'not_asserted',
    admittedActions: [{ resourceType: 'finance_issuer', action: 'admin' },
      { resourceType: 'finance_invoice', action: 'edit' }, { resourceType: 'finance_settlement', action: 'link' }] })
  assert.equal(completedTransactions, 2)
  const requests = f.human.state.signedRequests - beforeRequests
  assert.ok(requests > 0 && requests <= 4, `Signed entitlement requests: ${requests}`)

  const invalid = await read('?unexpected=1')
  assert.equal(invalid.statusCode, 400, invalid.body)
  assert.equal(invalid.json().error.code, 'FINANCE_NATIVE_INVALID_REQUEST')
  assert.equal(completedTransactions, 0)

  afterFirstRead = async () => {
    await f.prisma.policyRule.update({ where: { id: revoked.id }, data: { effect: 'deny' } })
    await f.grant({ resourceType: 'finance_credit', action: 'view' })
  }
  const changed = await read()
  assert.equal(changed.statusCode, 200, changed.body)
  assert.deepEqual(changed.json().data.admittedActions, [data.admittedActions[0], data.admittedActions[2]])
  assert.equal(completedTransactions, 2)

  afterFirstRead = async () => {
    await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
      data: { revokedAt: new Date() } })
  }
  const denied = await read()
  assert.equal(denied.statusCode, 403, denied.body)
  assert.equal(denied.json().error.code, 'FINANCE_NATIVE_AUTHORITY_DENIED')
  assert.doesNotMatch(denied.body, new RegExp(f.ledgerId))
})

dbTest('signed UOA current member discovers independent actions and configures without a view grant', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const app = appFor(f); t.after(() => app.close())
  const beforeRequests = f.human.state.signedRequests
  const response = await app.inject('/api/v1/finance/native/context')
  assert.equal(response.statusCode, 200)
  const context = FinanceNativeTransportContextSchema.parse(response.json().data)
  assert.equal(context.teamId, f.team.id); assert.equal(context.ledger, null)
  assert.ok(context.admittedActions.some(pair => pair.resourceType === 'finance_issuer' && pair.action === 'admin'))
  assert.ok(!context.admittedActions.some(pair => pair.resourceType === 'finance_issuer' && pair.action === 'view'))
  assert.equal(context.effects, 'unavailable')
  // The shared authority fixture validates the real RSA-signed UOA assertions, original assurance and active team.
  const discoveryRequests = f.human.state.signedRequests - beforeRequests
  assert.ok(discoveryRequests > 0 && discoveryRequests <= 4, `Signed entitlement requests: ${discoveryRequests}`)
  const configured = await app.inject({ method: 'PUT', url: '/api/v1/finance/native/issuer', headers, payload: f.setup })
  assert.equal(configured.statusCode, 200)
  assert.ok(f.human.state.signedRequests > beforeRequests + discoveryRequests, 'writes prepare fresh signed UOA authority')
  const first = FinanceNativeMutationResultSchema.parse(configured.json().data)
  const replay = await app.inject({ method: 'PUT', url: '/api/v1/finance/native/issuer', headers, payload: f.setup })
  assert.deepEqual(replay.json().data, { receipt: first.receipt, replayed: true })
  assert.equal((await app.inject('/api/v1/finance/native/issuer?ledgerId=' + f.ledgerId)).statusCode, 403)
  const after = FinanceNativeTransportContextSchema.parse((await app.inject('/api/v1/finance/native/context')).json().data)
  assert.deepEqual(after.ledger, { id: f.ledgerId })
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
})

dbTest('strict original payload and selected-team snapshot are enforced through actual API registration', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.configure()
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  const app = appFor(f); t.after(() => app.close())
  const invalid = await app.inject({ method: 'PUT', url: '/api/v1/finance/native/issuer', headers,
    payload: { ...f.setup, authority: true } })
  assert.equal(invalid.statusCode, 400); assert.equal(invalid.json().error.code, 'FINANCE_NATIVE_INVALID_REQUEST')
  assert.doesNotMatch(invalid.body, /authority|Fixture/)
  const read = await app.inject({ method: 'POST', url: '/api/v1/finance/native/invoices/query', headers,
    payload: { snapshot: { ledgerId: f.ledgerId } } })
  assert.equal(read.statusCode, 200)
  const documents = FinanceNativeTransportDocumentsSchema.parse(read.json().data)
  assert.deepEqual(documents.page.documents, []); assert.equal(documents.coverage.disputes, 'unavailable')
  assert.equal(documents.filter, null); assert.equal(documents.snapshot.teamId, f.team.id)
  const hidden = await app.inject({ method: 'POST', url: '/api/v1/finance/native/invoices/query', headers,
    payload: { snapshot: { ledgerId: randomUUID() } } })
  assert.equal(hidden.statusCode, 404)
  const stale = await app.inject({ method: 'PUT', url: '/api/v1/finance/native/issuer', headers,
    payload: { ...f.setup, key: randomUUID() } })
  assert.equal(stale.statusCode, 409); assert.equal(stale.json().error.code, 'FINANCE_NATIVE_STALE_ISSUER')
})

dbTest('response loss preserves committed receipt; recovery is read-only and requires only current resource view', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const services = createFinanceNativeTransportServices(f.prisma)
  const app = appFor(f, { services: { ...services, configureFinanceNativeIssuer: async (...args) => {
    await services.configureFinanceNativeIssuer(...args)
    throw Error('Lost response containing private source diagnostics')
  } } }); t.after(() => app.close())
  const lost = await app.inject({ method: 'PUT', url: '/api/v1/finance/native/issuer', headers, payload: f.setup })
  assert.equal(lost.statusCode, 503); assert.doesNotMatch(lost.body, /Lost response|private source/)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 1)
  const recoveryUrl = '/api/v1/finance/native/operations/' + f.setup.key + '?ledgerId=' + f.ledgerId + '&action=issuer.configure'
  assert.equal((await app.inject(recoveryUrl)).statusCode, 403)
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  const recovered = await app.inject(recoveryUrl)
  assert.equal(recovered.statusCode, 200)
  const result = FinanceNativeRecoveredOperationSchema.parse(recovered.json().data)
  assert.equal(result.receipt?.key, f.setup.key); assert.equal(result.customerAvailability, 'not_asserted')
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 1)
  const missing = await app.inject('/api/v1/finance/native/operations/' + randomUUID()
    + '?ledgerId=' + f.ledgerId + '&action=issuer.configure')
  assert.equal(missing.json().data.receipt, null)
})

dbTest('current original revocation withholds a held service result', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.configure()
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  const services = createFinanceNativeTransportServices(f.prisma)
  const app = appFor(f, { services: { ...services, readFinanceNativeIssuer: async (...args) => {
    const result = await services.readFinanceNativeIssuer(...args)
    await f.prisma.uoaAssuranceCredential.update({ where: { id: f.human.identity.assuranceCredentialId },
      data: { revokedAt: new Date() } })
    return result
  } } }); t.after(() => app.close())
  const held = await app.inject('/api/v1/finance/native/issuer?ledgerId=' + f.ledgerId)
  assert.equal(held.statusCode, 403); assert.doesNotMatch(held.body, /Fixture|commercialProfile|accounts@/)
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), 1)
})

dbTest('admitted create policy with absent writer remains unavailable and writes no obligation', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  const { command } = await f.saveDraft()
  const app = appFor(f); t.after(() => app.close())
  const before = await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } })
  const response = await app.inject({ method: 'POST', url: '/api/v1/finance/native/invoices', headers, payload: command })
  assert.equal(response.statusCode, 503); assert.equal(response.json().error.code, 'FINANCE_NATIVE_UNAVAILABLE')
  assert.equal(await f.prisma.financeNativeOperation.count({ where: { ledgerId: f.ledgerId } }), before)
  assert.equal(await f.prisma.financeNativeDocument.count({ where: { ledgerId: f.ledgerId } }), 0)
})

dbTest('a team member sees admitted actions and still needs approval to issue', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'create' }, f.actor.actor.actorId,
    { requiresApproval: true })
  const { command } = await f.saveDraft()
  const app = appFor(f); t.after(() => app.close())
  const approval = await app.inject({ method: 'POST', url: '/api/v1/finance/native/invoices', headers, payload: command })
  assert.equal(approval.statusCode, 403); assert.equal(approval.json().error.code, 'FINANCE_NATIVE_APPROVAL_REQUIRED')
  await f.prisma.user.update({ where: { id: f.actor.actor.actorId }, data: { superAdmin: false } })
  const response = await app.inject('/api/v1/finance/native/context')
  assert.equal(response.statusCode, 200)
  assert.ok(!response.json().data.admittedActions.some((pair: { resourceType: string; action: string }) =>
    pair.resourceType === 'finance_invoice' && pair.action === 'create'))
})

dbTest('operation-id read uses its own action view and preserves exact snapshot absence, never key substitution', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const accepted = await f.configure()
  const app = appFor(f); t.after(() => app.close())
  const path = '/api/v1/finance/native/operation-ids/' + accepted.receipt.id + '?ledgerId=' + f.ledgerId
  assert.equal((await app.inject(path)).statusCode, 403)
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  const current = await app.inject(path)
  assert.equal(current.statusCode, 200)
  assert.deepEqual(current.json().data.receipt, accepted.receipt)
  assert.equal(current.json().data.absence, null)
  const before = await app.inject(path + '&throughSequence=0')
  assert.equal(before.statusCode, 200)
  assert.equal(before.json().data.receipt, null)
  assert.equal(before.json().data.absence, 'no_committed_receipt_in_snapshot')
  const wrongIdentity = await app.inject('/api/v1/finance/native/operation-ids/' + f.setup.key + '?ledgerId=' + f.ledgerId)
  assert.equal(wrongIdentity.statusCode, 404, 'an attempt key is not an operation id')
})

dbTest('canonical bounded series inventory uses current issuer view independently of configuration authority', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close); await f.initialize()
  const app = appFor(f); t.after(() => app.close())
  const path = '/api/v1/finance/native/series?ledgerId=' + f.ledgerId
  assert.equal((await app.inject(path)).statusCode, 403)
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  const read = await app.inject(path)
  assert.equal(read.statusCode, 200)
  assert.equal(read.json().data.length, 1)
  assert.equal(read.json().data[0].id, f.series.seriesId)
  assert.equal(read.json().data[0].nextNumber, '1')
})

dbTest('UUID spelling cannot lose a committed response or change the original exact command hash', async t => {
  const f = await createFinanceNativeCoreFixture(); t.after(f.close)
  const app = appFor(f); t.after(() => app.close())
  const command = { ...f.setup, ledgerId: f.setup.ledgerId.toUpperCase(), key: f.setup.key.toUpperCase() }
  const response = await app.inject({ method: 'PUT', url: '/api/v1/finance/native/issuer', headers, payload: command })
  assert.equal(response.statusCode, 200)
  const accepted = FinanceNativeMutationResultSchema.parse(response.json().data)
  assert.equal(accepted.receipt.ledgerId, f.ledgerId)
  assert.equal(accepted.receipt.key, f.setup.key)
  assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/finance/native/issuer', headers, payload: command }))
    .json().data.replayed, true)
  await f.grant({ resourceType: 'finance_issuer', action: 'view' })
  const recovered = await app.inject('/api/v1/finance/native/operations/' + command.key
    + '?ledgerId=' + command.ledgerId + '&action=issuer.configure')
  assert.equal(recovered.statusCode, 200)
  assert.deepEqual(recovered.json().data.receipt, accepted.receipt)
  const changed = await app.inject({ method: 'PUT', url: '/api/v1/finance/native/issuer', headers, payload: f.setup })
  assert.equal(changed.statusCode, 409)
  assert.equal(changed.json().error.code, 'FINANCE_NATIVE_OPERATION_COLLISION')
})


dbTest('a numbered invoice is recoverable across sessions before it appears among issued invoices', async t => {
  const f = await createFinanceNativeCoreFixture()
  t.after(f.close)
  await f.initialize()
  await f.grant({ resourceType: 'finance_invoice', action: 'view' })
  await f.grant({ resourceType: 'finance_invoice', action: 'create' })
  const { command } = await f.saveDraft()
  const prefix = '/api/v1/finance/native'
  const app = appFor(f, { lifecycle: financeDocumentOperations(f.serviceDeps, f.files) })
  t.after(() => app.close())
  const post = (path: string, payload: object) => app.inject({ method: 'POST', url: prefix + path, headers, payload })
  const revision = await app.inject(prefix + '/drafts/' + command.draftId + '/revision?ledgerId=' + f.ledgerId)
  assert.equal(revision.statusCode, 200)
  assert.deepEqual(revision.json().data, { ledgerId: f.ledgerId, draftId: command.draftId,
    revision: command.expectedDraftRevision, draftHash: command.expectedDraftHash })
  const first = await post('/invoices/prepare', command)
  assert.equal(first.statusCode, 200, 'the numbered preparation must be reachable through the registered API')
  const numbered = FinanceNativeMutationResultSchema.parse(first.json().data)
  assert.equal(numbered.receipt.action, 'invoice.prepare')
  const replay = await post('/invoices/prepare', command)
  assert.deepEqual(replay.json().data, { receipt: numbered.receipt, replayed: true })
  const query = new URLSearchParams({ ledgerId: f.ledgerId, kind: 'invoice', draftId: command.draftId })
  const result = await app.inject(prefix + '/preparations?' + query)
  assert.equal(result.statusCode, 200)
  const queue = result.json().data
  assert.equal(queue.preparations.length, 1)
  assert.equal(queue.preparations[0].documentId, numbered.receipt.resultId)
  assert.equal(queue.preparations[0].state, 'prepared')
  assert.equal(queue.nextCursor, null)
  const inventory = await post('/invoices/query', { snapshot: { ledgerId: f.ledgerId } })
  assert.equal(inventory.statusCode, 200)
  const issued = FinanceNativeTransportDocumentsSchema.parse(inventory.json().data)
  assert.deepEqual(issued.page.documents, [])
  const invalid = await app.inject(prefix + '/preparations?' + query + '&cursor=invalid')
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error.code, 'FINANCE_NATIVE_READ_INVALID_CURSOR')
  const wrongTeam = await app.inject(prefix + '/preparations/' + numbered.receipt.resultId + '?ledgerId=' + randomUUID()
    + '&kind=invoice')
  assert.equal(wrongTeam.statusCode, 404)
  assert.doesNotMatch(wrongTeam.body, new RegExp(numbered.receipt.resultId))
})
