import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { ensureSmsInboxAccess } from '../src/sms-inbox-access.js'

if (!process.env.DATABASE_URL) throw new Error('SMS inbox access tests require DATABASE_URL; refusing silent skip')

test('allocation gives its creator a sending grant; human recovery repairs only the omitted original grant', async () =>
  withSmsNumber(async (f) => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'SMS', description: '' })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    const key = { endpointId: allocation.endpointId, userId: f.actor.userId }
    const grant = () => f.prisma.commsEndpointGrant.findUnique({ where: { endpointId_userId: key } })
    assert.equal((await grant())?.role, 'manager')
    await f.prisma.commsEndpointGrant.delete({ where: { endpointId_userId: key } })
    const input = { endpointId: allocation.endpointId, teamId: f.teams[0]!.id }
    await assert.rejects(ensureSmsInboxAccess(f.deps, f.actor, { ...input, teamId: f.teams[1]!.id }), { code: 'NOT_FOUND' })
    await ensureSmsInboxAccess(f.deps, { ...f.actor, userId: randomUUID() }, input)
    assert.equal(await grant(), null, 'A different administrator cannot claim the original creator grant')
    await ensureSmsInboxAccess(f.deps, f.actor, input)
    await ensureSmsInboxAccess(f.deps, f.actor, input)
    assert.equal((await grant())?.role, 'manager')
    assert.equal(await f.prisma.commsEndpointGrant.count({ where: { endpointId: allocation.endpointId } }), 1)
    await f.prisma.commsEndpointGrant.delete({ where: { endpointId_userId: key } })
    await f.prisma.commsActivity.create({ data: { organizationId: f.organizationId,
      endpointId: allocation.endpointId, actorUserId: f.actor.userId, kind: 'grant_changed',
      detail: { userId: f.actor.userId, from: 'manager', to: null } } })
    await ensureSmsInboxAccess(f.deps, f.actor, input)
    assert.equal(await grant(), null, 'An explicit revocation is never undone')
    await assert.rejects(ensureSmsInboxAccess(f.deps, { ...f.actor,
      authorizeAdministration: async () => 'forbidden' }, input), { code: 'FORBIDDEN' })
    await assert.rejects(ensureSmsInboxAccess(f.deps, { ...f.actor, auditActorType: 'system' }, input), { code: 'FORBIDDEN' })
  }))
