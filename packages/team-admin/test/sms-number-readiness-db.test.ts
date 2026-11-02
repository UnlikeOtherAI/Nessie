import assert from 'node:assert/strict'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { refreshSmsNumberReadiness } from '../src/sms-number-readiness.js'
import { setSmsDestinationPermission } from '../src/sms-destination-permissions.js'

if (!process.env.DATABASE_URL) throw new Error('SMS readiness tests require DATABASE_URL; refusing silent skip')

test('support evidence activates domestic sending, preserves explicit disable and revocation fences replies', async () =>
  withSmsNumber(async (f) => {
    await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
      teamId: f.teams[0]!.id, name: 'SMS', description: '' })
    await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: {
      routingReady: true, registrationReady: false, status: 'setup',
    } })
    f.deps.noBundleRequired = async () => true
    let senderReady = false, destinationReady = false
    f.deps.verifySenderReadiness = async () => senderReady
    f.deps.verifyDestinationReadiness = async () => destinationReady
    const read = () => f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })
    const allocation = await f.prisma.smsAllocation.findFirstOrThrow({ where: { numberId: f.number.id } })
    const endpoint = () => f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: allocation.endpointId } })
    await refreshSmsNumberReadiness(f.deps, f.number.id)
    assert.equal((await read()).status, 'setup')
    assert.deepEqual((await read()).destinations, [])
    senderReady = true
    await refreshSmsNumberReadiness(f.deps, f.number.id)
    assert.equal((await read()).registrationReady, true)
    assert.deepEqual((await read()).destinations, [], 'Sender proof cannot grant an unverified destination')
    destinationReady = true
    await refreshSmsNumberReadiness(f.deps, f.number.id)
    assert.equal((await read()).status, 'active')
    assert.deepEqual((await read()).destinations, ['GB'])
    assert.equal((await endpoint()).status, 'active')
    const revision = (await read()).revision
    await refreshSmsNumberReadiness(f.deps, f.number.id)
    assert.equal((await read()).revision, revision, 'Unchanged evidence does not repeatedly mutate the number')
    await setSmsDestinationPermission(f.deps, f.actor, { numberId: f.number.id,
      revision, country: 'GB', enabled: false })
    await refreshSmsNumberReadiness(f.deps, f.number.id)
    assert.deepEqual((await read()).destinations, [], 'An explicit support disable survives later recovery')
    const conversation = await f.prisma.commsConversation.create({ data: {
      organizationId: f.organizationId, topic: 'SMS readiness',
    } })
    const stream = await f.prisma.commsStream.create({ data: {
      endpointId: allocation.endpointId, externalStreamId: '+447700900555', customerAddress: '+447700900555',
    } })
    await f.prisma.commsConversationStream.create({ data: {
      conversationId: conversation.id, streamId: stream.id,
    } })
    senderReady = false
    await refreshSmsNumberReadiness(f.deps, f.number.id)
    assert.equal((await read()).registrationReady, false)
    assert.equal((await read()).status, 'setup')
    assert.equal((await endpoint()).status, 'read_only')
    const fenced = await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: conversation.id } })
    assert.ok(fenced.sendFenceRevision > conversation.sendFenceRevision,
      'Readiness revocation fences previously admitted replies')
  }))
