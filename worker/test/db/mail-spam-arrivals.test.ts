import assert from 'node:assert/strict'
import { QueueRetryAfterError } from '@nessie/runtime'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { revalidateMailArrivalRun } from '../../src/run/execute/mail-arrival-admission.js'
import { runDatabaseTest } from './support.js'
import { seedCommsArrival } from './support/comms-arrival-fixture.js'

runDatabaseTest('Spam cannot wake an assistant and moving an admitted arrival to Spam fences queued continuations', async (t) => {
  const fixture = await seedCommsArrival(t)
  const own = await fixture.createTrigger(fixture.owner.id)
  fixture.setEvents([{ ...fixture.mail('spam', 'výhodná nabídka'), automationExcluded: true }])
  await fixture.incremental()
  assert.deepEqual(await fixture.jobs(), [], 'excluded placement creates no paid automation wake at ingestion')
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 0,
    'Spam intake does not create a trigger delivery')
  await fixture.incremental()
  assert.deepEqual(await fixture.jobs(), [], 'the repeated excluded provider page cannot create a wake')
  assert.equal(await fixture.prisma.commsEvent.count({ where: { connectionId: fixture.connection.id } }), 1,
    'a content-free receipt still deduplicates the provider page')
  fixture.setEvents([fixture.mail('inbox', 'helo can u help me pls')])
  await fixture.incremental()
  const jobs = await fixture.jobs()
  assert.equal(jobs.length, 1, 'the new Inbox receipt creates exactly one durable wake')
  const job = jobs[0]!
  fixture.setAutomationEligibility(false)
  await dispatchEventTriggers(fixture.prisma, job)
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 0,
    'current placement is checked before trigger fan-out')
  fixture.setAutomationEligibility(true)
  fixture.setPlacementFailure(new TypeError('Synthetic temporary provider outage'))
  await assert.rejects(() => dispatchEventTriggers(fixture.prisma, job), QueueRetryAfterError)
  assert.equal(await fixture.prisma.agentTriggerDelivery.count({ where: { triggerId: own.trigger.id } }), 0,
    'temporary metadata outages retain the durable wake for retry')
  fixture.setPlacementFailure(undefined)
  await dispatchEventTriggers(fixture.prisma, job)
  const delivery = await fixture.prisma.agentTriggerDelivery.findFirstOrThrow({ where: { triggerId: own.trigger.id } })
  const run = await fixture.prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.id } })
  const queued = { ...run, organizationId: fixture.org.id }
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, queued), 'admitted')
  const continuation = await fixture.prisma.run.create({ data: { agentId: run.agentId, threadId: run.threadId,
    triggerId: run.triggerId, continuationOfRunId: run.id, principalUserId: run.principalUserId } })
  const continued = { ...continuation, organizationId: fixture.org.id }
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, continued), 'admitted',
    'a physical continuation rechecks the original unique receipt')
  await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id }, data: {
    mailAutomationSettings: { version: 1, teams: { [fixture.team.id]: {
      defaultAction: 'none', folderActions: {}, routingTriggerIds: {},
    } } },
  } })
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, continued), 'admitted',
    'No action leaves a separately authored notification trigger intact')
  await fixture.prisma.agentTrigger.update({ where: { id: own.trigger.id }, data: { config: {
    ...own.config, mailboxRouting: { accountId: fixture.connection.id, source: 'provider', teamId: fixture.team.id },
  } } })
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, continued), 'cancelled',
    'a deselected dedicated generic reader cannot borrow notification authority')
  await fixture.prisma.agentTrigger.update({ where: { id: own.trigger.id }, data: { config: own.config } })
  await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id },
    data: { mailAutomationSettings: {} } })
  await fixture.prisma.agentTrigger.update({ where: { id: own.trigger.id }, data: { enabled: false } })
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, queued), 'cancelled', 'paused triggers cannot start')
  await fixture.prisma.agentTrigger.update({ where: { id: own.trigger.id }, data: { enabled: true } })
  fixture.setAutomationEligibility(false)
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, queued), 'cancelled',
    'moving admitted mail to Spam while queued prevents paid inference and agent reads')
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, continued), 'cancelled',
    'a continued run cannot bypass current provider placement')
  fixture.setAutomationEligibility(true)
  await fixture.prisma.commsConnection.update({ where: { id: fixture.connection.id }, data: { status: 'disconnected' } })
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, queued), 'cancelled',
    'current owner authority is checked before opening provider credentials')
  await fixture.prisma.agentTriggerDelivery.delete({ where: { id: delivery.id } })
  assert.equal(await revalidateMailArrivalRun(fixture.prisma, queued), 'cancelled',
    'a removed durable delivery cannot become an ordinary run')
})
