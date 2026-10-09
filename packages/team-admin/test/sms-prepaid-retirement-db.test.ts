import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { recoverSmsPrepaidRetirement } from '../src/sms-prepaid-retirement.js'

for (const retireHold of [false, true]) test(`lost grant response retirement fences deterministic authority; retireHold=${retireHold}`,
  async () => withSmsNumber(async (f) => {
    const resourceId = randomUUID(), allocationId = randomUUID()
    const operation = await f.prisma.smsOperation.create({ data: {
      organizationId: f.organizationId, actorUserId: f.actor.userId, numberId: f.number.id,
      key: randomUUID(), kind: 'prepaid', state: 'retiring', input: {
        resourceId, allocationId, delegateId: randomUUID(), grantId: null, retireHold,
      },
    } })
    let revoked = 0, retired = 0
    await recoverSmsPrepaidRetirement(f.prisma, operation.id, {
      revokeGrant: async (id) => { assert.equal(id, operation.id); revoked++ },
      retireStanding: async (resource, allocation) => {
        assert.equal(resource, resourceId); assert.equal(allocation, allocationId); retired++
      },
    })
    assert.equal(revoked, 1); assert.equal(retired, retireHold ? 1 : 0)
    assert.equal((await f.prisma.smsOperation.findUniqueOrThrow({ where: { id: operation.id } })).state, 'retired')
  }))
