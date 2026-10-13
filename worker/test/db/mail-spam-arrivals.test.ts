import assert from 'node:assert/strict'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { revalidateMailArrivalRun } from '../../src/run/execute/mail-arrival-admission.js'
import { runDatabaseTest } from './support.js'
import { seedCommsArrival } from './support/comms-arrival-fixture.js'

runDatabaseTest('Spam is inert at intake and a genuine arrival moved to Spam cannot wake or start an assistant', async (t) => {
  const fixture = await seedCommsArrival(t)
  const own = await fixture.createTrigger(fixture.owner.id)
  fixture.setEvents([{ ...fixture.mail('spam', 'výhodná nabídka'), automationExcluded: true }])
  await fixture.incremental()
  assert.equal((await fixture.jobs()).length, 0, 'provider Spam label prevents an unattended event')
  assert.equal(await fixture.prisma.commsEvent.count({ where: { connectionId: fixture.connection.id } }), 1,
    'a content-free receipt still deduplicates the provider page')
  fixture.setEvents([fixture.mail('inbox', 'helo can u help me pls')])
  await fixture.incremental()
  const job = (await fixture.jobs())[0]!
  fixture.setAutomationEligibility(false)
  await dispatchEventTriggers(fixture.prisma, job)
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 0,
    'current placement is checked before trigger fan-out')
  fixture.setAutomationEligibility(true)
  await dispatchEventTriggers(fixture.prisma, job)
  const delivery = await fixture.prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: own.trigger.id } })
  const queued = { triggerDeliveryId: delivery.id }
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, queued), 'admitted')
  fixture.setAutomationEligibility(false)
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, queued), 'cancelled',
    'moving admitted mail to Spam while queued prevents paid inference and agent reads')
  fixture.setAutomationEligibility(true)
  await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id }, data: { status: 'disconnected' } })
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, queued), 'cancelled',
    'current owner authority is checked before opening provider credentials')
})
