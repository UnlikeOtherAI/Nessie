import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, PolicyResourceTypeSchema } from '@nessie/schemas'
import { FinanceNativeAccessError, prepareFinanceNativeAccess, requireFinanceNativeSourceDelivery } from
  '../src/services/finance-native-access.js'

const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: 'human', roles: ['owner'] },
  tenant: { organizationId: '00000000-0000-4000-8000-000000000001',
    teamId: '00000000-0000-4000-8000-000000000002' }, actionContext: { requestId: 'native-access' } })
const noIo = new Proxy({}, { get: () => { throw new Error('No database read may precede original receipt admission') } }) as PrismaClient

test('native resources register independently; no actor JSON supplies the original private receipt', async () => {
  for (const resourceType of ['finance_issuer', 'finance_invoice', 'finance_credit', 'finance_settlement', 'finance_forecast'])
    assert.equal(PolicyResourceTypeSchema.parse(resourceType), resourceType)
  for (const candidate of [actor, JSON.parse(JSON.stringify(actor)), AuthorizedActionContextSchema.parse(actor)])
    await assert.rejects(prepareFinanceNativeAccess(noIo, candidate, { resourceType: 'finance_invoice', action: 'create' }),
      { reason: 'authority_denied', status: 'denied', statusCode: 403 })
})

test('invalid native resource/action pairs cannot borrow books, draft or another action', async () => {
  for (const requirement of [{ resourceType: 'finance_books', action: 'admin' },
    { resourceType: 'finance_invoice', action: 'admin' }, { resourceType: 'finance_issuer', action: 'create' },
    { resourceType: 'finance_credit', action: 'assign' }])
    await assert.rejects(prepareFinanceNativeAccess(noIo, actor, requirement as never), { reason: 'policy_denied' })
})

test('forged team, effective human and service scope refuse before I/O', async () => {
  for (const candidate of [{ ...actor, tenant: { organizationId: actor.tenant.organizationId } },
    { ...actor, actionContext: { ...actor.actionContext, teamId: 'foreign-team' } },
    { ...actor, actionContext: { ...actor.actionContext, effectiveUserId: 'another-human' } },
    { ...actor, actor: { actorType: 'service' as const, actorId: 'invented-service' } }])
    await assert.rejects(prepareFinanceNativeAccess(noIo, candidate as typeof actor,
      { resourceType: 'finance_invoice', action: 'view' }), { reason: 'scope_not_found', status: 'not_found' })
})

test('agent content cannot be released using a team-only stamp or absent sink', () => {
  requireFinanceNativeSourceDelivery(actor)
  for (const candidate of [{ ...actor, actionContext: { ...actor.actionContext, agentId: 'agent' } },
    { ...actor, actionContext: { ...actor.actionContext, agentCredentialId: 'paired-agent' } },
    { ...actor, actor: { actorType: 'agent' as const, actorId: 'agent' } }])
    assert.throws(() => requireFinanceNativeSourceDelivery(candidate as typeof actor),
      { reason: 'disclosure_unrepresentable', status: 'unavailable', statusCode: 503 })
  assert.equal(new FinanceNativeAccessError('approval_required').message, 'FINANCE_NATIVE_APPROVAL_REQUIRED')
})

test('only a program in its own person’s credential context reads as that person', () => {
  const paired = { ...actor, actionContext: { ...actor.actionContext, agentCredentialId: 'paired-agent',
    effectiveUserId: 'human' } }
  requireFinanceNativeSourceDelivery(paired)
  for (const extra of [{ agentId: 'agent' }, { toolId: 'finance_native_read' }, { effectiveUserId: 'another-human' }])
    assert.throws(() => requireFinanceNativeSourceDelivery(
      { ...paired, actionContext: { ...paired.actionContext, ...extra } } as typeof actor),
    { reason: 'disclosure_unrepresentable' })
})
