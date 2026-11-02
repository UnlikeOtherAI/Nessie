import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { privateTicketOwnerGrantForActor, consumePrivateTicketOwnerGrant,
  type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { prepareConfiguredMachineAuthority } from '../src/run/configured-authority.js'

const id = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const origin = { userId: id, organizationId: id, teamId: id, uoaIdentity: {
  subject: 'original', organizationId: 'org', teamId: 'team', tokenVersion: 1, assuranceCredentialId: id } }
const actor = () => AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: id },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'ticket-original',
    purpose: 'ticket.work', ticketWorkId: id, threadId: id, authorizerOrigin: origin } })

test('configured ticket work keeps the exact immutable authorizer without changing its effective actor', async () => {
  let ownerOrigin: unknown = origin
  const prisma = { agent: { findFirst: async () => ({ visibility: 'private', ownerUserId: id }) },
    agentTicketWork: { findFirst: async () => ({ ownerOrigin, triggerId: id }) } } as unknown as PrismaClient
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, userId: id, organizationRole: 'member', teamIds: [id], teamRoles: {} } }
  let state: 'allowed' | 'unavailable' | 'denied' = 'allowed'
  let consumed = 0
  const admission = Object.assign(async () => allowed, {
    prepare: async (scope: { uoaIdentity?: unknown }) => {
      assert.deepEqual(scope.uoaIdentity, origin.uoaIdentity)
      return state === 'allowed' ? { decision: allowed, receipt: {} as HumanAuthorityReceipt }
        : { decision: state === 'unavailable' ? { status: state } : { status: state, interactionRequired: true } }
    }, consume: async () => { consumed++; return allowed },
  }) as HumanAuthorityAdmission
  const prepared = await prepareConfiguredMachineAuthority(prisma, admission, actor())
  assert.equal(prepared.status, 'allowed')
  if (prepared.status !== 'allowed') throw new Error('expected admission')
  assert.equal(prepared.actorContext.actionContext.effectiveUserId, undefined)
  assert.equal(prepared.actorContext.actionContext.uoaIdentity, undefined)
  const grant = privateTicketOwnerGrantForActor(prepared.actorContext)
  assert.ok(grant)
  assert.equal((await consumePrivateTicketOwnerGrant(prisma, grant,
    { organizationId: id, teamId: id, ownerUserId: id, origin, triggerId: id })).status, 'allowed')
  assert.equal(consumed, 1)
  for (const source of [null, { ...origin, userId: other }, { ...origin, uoaIdentity: {
    ...origin.uoaIdentity, assuranceCredentialId: other } }]) {
    ownerOrigin = source
    assert.equal((await prepareConfiguredMachineAuthority(prisma, admission, actor())).status, 'denied')
  }
  ownerOrigin = origin
  for (const refusal of ['unavailable', 'denied'] as const) {
    state = refusal
    assert.equal((await prepareConfiguredMachineAuthority(prisma, admission, actor())).status, refusal)
  }
})

test('authority deferral keeps the original delivery payload and ordinary retry budget', async () => {
  const { recordDeliveryFailure } = await import('../src/control/trigger-delivery-retry.js')
  let saved: { retryCount: number; nextRetryAt: Date; status: string } | undefined
  const prisma = { agentTriggerDelivery: { updateMany: async (input: { data: typeof saved }) => {
    saved = input.data
    return { count: 1 }
  } } } as unknown as PrismaClient
  const before = Date.now()
  await recordDeliveryFailure(prisma, { existingDeliveryId: id, error: new Error('authority unavailable'),
    payload: { originalProofId: id }, retryCount: 4, preserveRetryBudget: true, deferralMs: 30_000,
    source: 'ticket_changed', triggerId: id })
  assert.equal(saved?.retryCount, 4)
  assert.equal(saved?.status, 'failed')
  assert.ok(saved!.nextRetryAt.getTime() >= before + 30_000)
})
