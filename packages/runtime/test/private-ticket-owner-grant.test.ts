import { AuthorizedActionContextSchema } from '@nessie/schemas'
import assert from 'node:assert/strict'
import test from 'node:test'
import { preparePrivateTicketOwnerGrant, consumePrivateTicketOwnerGrant,
  carryPrivateTicketOwnerGrant, privateTicketOwnerGrantForActor } from '../src/private-ticket-owner-grant.js'
import type { HumanAuthorityAdmission, HumanAuthorityAdmissionDb, HumanAuthorityReceipt } from '../src/uoa-human-admission.js'

const id = '00000000-0000-4000-8000-000000000001'
const origin = { organizationId: id, teamId: id, userId: id, uoaIdentity: {
  subject: 'owner', organizationId: 'org', teamId: 'team', tokenVersion: 1, assuranceCredentialId: id } }

test('private ticket owner grant consumes only its exact saved source and passed transaction', async () => {
  const db = {} as HumanAuthorityAdmissionDb
  let denied = false
  let consumed = 0
  const decision = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, userId: id, organizationRole: 'member', teamIds: [id], teamRoles: {} } }
  const receipt = {} as HumanAuthorityReceipt
  const admission = Object.assign(async () => decision, {
    prepare: async (scope: unknown) => {
      assert.deepEqual(scope, { organizationId: id, teamId: id, userId: id, uoaIdentity: origin.uoaIdentity })
      return { decision, receipt }
    },
    consume: async (passedDb: unknown, _scope: unknown, passedReceipt: unknown) => {
      assert.equal(passedDb, db)
      assert.equal(passedReceipt, receipt)
      consumed++
      return denied ? { status: 'denied' as const, interactionRequired: true } : decision
    },
  }) as HumanAuthorityAdmission
  const prepared = await preparePrivateTicketOwnerGrant(admission, { origin, ownerUserId: id, triggerId: id })
  assert.ok(prepared.grant)
  const machine = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'ticket-machine',
      purpose: 'ticket.work', ticketWorkId: id, authorizerOrigin: origin } })
  const carried = carryPrivateTicketOwnerGrant(machine, prepared.grant)!
  assert.ok(carried)
  assert.equal(carried.actionContext.effectiveUserId, undefined)
  assert.equal(carried.actionContext.uoaIdentity, undefined)
  assert.equal(privateTicketOwnerGrantForActor(carried), prepared.grant)
  assert.equal(privateTicketOwnerGrantForActor(JSON.parse(JSON.stringify(carried))), undefined)
  assert.equal(privateTicketOwnerGrantForActor({ ...carried, actionContext: { ...carried.actionContext,
    ticketWorkId: '00000000-0000-4000-8000-000000000002' } }), undefined)
  const input = { ownerUserId: id, organizationId: id, teamId: id, origin, triggerId: id }
  assert.equal((await consumePrivateTicketOwnerGrant(db, prepared.grant, input)).status, 'allowed')
  for (const changed of [{ ownerUserId: 'other' }, { teamId: 'other' }, { organizationId: 'other' },
    { triggerId: 'other' }, { origin: { ...origin, uoaIdentity: { ...origin.uoaIdentity,
      assuranceCredentialId: '00000000-0000-4000-8000-000000000002' } } }]) {
    assert.equal((await consumePrivateTicketOwnerGrant(db, prepared.grant, { ...input, ...changed })).status, 'expired')
  }
  assert.equal((await consumePrivateTicketOwnerGrant(db, JSON.parse(JSON.stringify(prepared.grant)), input)).status,
    'expired')
  assert.equal(consumed, 1)
  denied = true
  assert.equal((await consumePrivateTicketOwnerGrant(db, prepared.grant, input)).status, 'denied')
  assert.equal((await preparePrivateTicketOwnerGrant(admission, { origin, ownerUserId: 'other' })).decision.status,
    'denied')
})
