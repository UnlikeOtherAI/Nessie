import assert from 'node:assert/strict'
import test from 'node:test'
import { captureActorAuthorityReference, matchesActorAuthorityReference,
  restoreActorAuthorityReference } from '../authority-reference.js'
import { ChannelIdSchema, UserIdSchema } from '@nessie/executor-protocol/ids'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'

const id = '00000000-0000-4000-8000-000000000001'
const source = () => AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['member'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'original-request',
    uoaIdentity: { subject: 'stable-person', organizationId: 'organization', teamId: 'team',
      tokenVersion: 2, assuranceCredentialId: id } } })

test('authority captures omit roles and ephemeral receipts but retain the exact original proof', () => {
  const captured = captureActorAuthorityReference(source())
  assert.equal(captured.actor.roles, undefined)
  assert.equal(captured.actionContext.uoaTeamRoles, undefined)
  assert.equal(captured.actionContext.uoaIdentity?.assuranceCredentialId, id)
  const caller = source()
  caller.actor.roles = ['owner']
  caller.actionContext.requestId = 'another-request'
  assert.equal(matchesActorAuthorityReference(captured, caller), true)
  caller.actionContext.uoaIdentity!.assuranceCredentialId = 'replacement-proof'
  assert.equal(matchesActorAuthorityReference(captured, caller), false)
})

test('continuation routing cannot substitute the presser or their later proof for the original', () => {
  const original = captureActorAuthorityReference(source())
  const presser = source()
  presser.actor.actorId = '00000000-0000-4000-8000-000000000002'
  presser.actor.roles = ['owner']
  presser.actionContext.uoaIdentity!.assuranceCredentialId = 'later-proof'
  presser.actionContext.channelId = ChannelIdSchema.parse(id)
  const resumed = restoreActorAuthorityReference(presser, original)
  assert.equal(resumed.actor.actorId, id)
  assert.equal(resumed.actor.roles, undefined)
  assert.equal(resumed.actionContext.channelId, id)
  assert.equal(resumed.actionContext.requestId, presser.actionContext.requestId)
  assert.equal(matchesActorAuthorityReference(original, resumed), true)
})

test('configured machine origins remain distinct from effective human actors', () => {
  const human = source()
  const machine = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'agent', actorId: id },
    tenant: human.tenant, actionContext: { requestId: 'configured', purpose: 'ticket.work', ticketWorkId: id,
      authorizerOrigin: { userId: id, organizationId: id, teamId: id,
        uoaIdentity: human.actionContext.uoaIdentity } } })
  const captured = captureActorAuthorityReference(machine)
  assert.equal(captured.actionContext.uoaIdentity, undefined)
  assert.equal(captured.actionContext.effectiveUserId, undefined)
  assert.equal(captured.actionContext.authorizerOrigin?.uoaIdentity?.assuranceCredentialId, id)
  const replaced = structuredClone(machine)
  replaced.actionContext.authorizerOrigin!.uoaIdentity!.assuranceCredentialId = 'new-login'
  assert.equal(matchesActorAuthorityReference(captured, replaced), false)
})

test('a continuation preserves its original payer independently of the person pressing Continue', () => {
  const initial = source()
  initial.actionContext.billingOrigin = { userId: UserIdSchema.parse(initial.actor.actorId),
    uoaIdentity: structuredClone(initial.actionContext.uoaIdentity!) }
  const original = captureActorAuthorityReference(initial)
  const presser = source()
  presser.actionContext.billingOrigin = { userId: UserIdSchema.parse('00000000-0000-4000-8000-000000000002'),
    uoaIdentity: { ...initial.actionContext.uoaIdentity!, assuranceCredentialId: '00000000-0000-4000-8000-000000000003' } }
  assert.equal(matchesActorAuthorityReference(original, presser), false)
  const resumed = restoreActorAuthorityReference(presser, original)
  assert.deepEqual(resumed.actionContext.billingOrigin, initial.actionContext.billingOrigin)
  assert.equal(matchesActorAuthorityReference(original, resumed), true)
  const withoutPayer = restoreActorAuthorityReference(presser, captureActorAuthorityReference(source()))
  assert.equal(withoutPayer.actionContext.billingOrigin, undefined)
})
