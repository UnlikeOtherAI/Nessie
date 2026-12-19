import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'

import { personalAdmissionFixture } from '../../../api/test/fixtures/personal-inference-admission.js'
import { setPersonalAutomationAuthorization } from '../../../api/src/services/personal-automation-authorization.js'
import { resolvePersonalInferenceBinding } from '../../src/run/execute/personal-inference-binding.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'

/**
 * A private automation's run on the owner's ChatGPT plan, read from real rows
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1): the run is
 * its automation's own when its occurrence was given in the conversation the
 * automation reports into, not only in its target; a rejected ancestry is
 * refused even in the target (`resolvePersonalInferenceBinding` →
 * `resolveRunOccurrenceDelivery` → `readPersonalAutomationGrant`).
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

/** A local deployment: no UOA, as the admission fixture's principal is local. */
const withoutUoa = (t: TestContext) => {
  const prior = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN; delete process.env.UOA_CONFIG_URL
  t.after(() => {
    if (prior.domain === undefined) delete process.env.UOA_DOMAIN; else process.env.UOA_DOMAIN = prior.domain
    if (prior.config === undefined) delete process.env.UOA_CONFIG_URL; else process.env.UOA_CONFIG_URL = prior.config
  })
}

/** The owner's private agent, a schedule targeting its home that reports into a conversation of its own. */
const authorizedAutomation = async (t: TestContext) => {
  withoutUoa(t)
  const f = await personalAdmissionFixture(t)
  const report = await f.prisma.thread.create({ data: { channelId: f.thread.channelId, agentId: f.seed.agentId } })
  f.extraThreadIds.push(report.id)
  const schedule = (reportThreadId: string | null) => f.prisma.agentTrigger.create({ data: {
    agentId: f.seed.agentId, type: 'scheduled', config: { cron: '0 12 * * *' },
    targetChannelId: f.thread.channelId, targetThreadId: f.thread.id, reportThreadId } })
  const trigger = await schedule(report.id)
  // The owner's local opt-in to background work, then their explicit grant for this automation.
  const host = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: f.host.id } })
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id }, data: {
    inventory: (host.inventory as Array<Record<string, unknown>>)
      .map((model) => ({ ...model, personalBackgroundConsentRevision: 7 })),
  } })
  await setPersonalAutomationAuthorization(f.prisma, { config: f.config, organizationId: f.seed.organizationId,
    teamId: f.teamId, ownerUserId: f.owner.id, triggerId: trigger.id, authorize: true, expectedRevision: 0 })
  const agent = await f.prisma.agent.findUniqueOrThrow({ where: { id: f.seed.agentId } })
  const deps = { prisma: f.prisma, personalInferenceConfig: f.config } as unknown as ExecutionDependencies
  const contextOf = (runId: string) => ({ agent,
    channel: { organizationId: f.seed.organizationId, owningTeamId: f.teamId, teamId: f.teamId },
    soleReaderUserId: f.owner.id, run: { id: runId } }) as unknown as RunContext
  return { f, report, trigger, schedule, deps, contextOf }
}

dbTest('an authorized automation run in the conversation it reports into uses the owner\'s plan', async (t) => {
  const { f, report, trigger, deps, contextOf } = await authorizedAutomation(t)
  // The occurrence was given in the report conversation, and its run is there.
  const delivery = await f.prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id, status: 'delivered',
    runThreadId: report.id } })
  const root = await f.prisma.run.create({ data: { agentId: f.seed.agentId, threadId: report.id, status: 'running',
    triggerId: trigger.id, triggerDeliveryId: delivery.id } })
  const admitted = await resolvePersonalInferenceBinding(deps, contextOf(root.id))
  assert.equal(admitted?.kind, 'local', JSON.stringify(admitted))
  if (admitted?.kind !== 'local') return
  assert.deepEqual(admitted.binding.personalInference?.personalAuthority.origin, {
    kind: 'background', authorizingUserId: f.owner.id, rootRunId: root.id, automationId: trigger.id,
    authorizationRevision: 1, backgroundConsentRevision: 7,
  })
})

dbTest('a run whose ancestry names another trigger\'s receipt is refused, even in the target', async (t) => {
  const { f, trigger, schedule, deps, contextOf } = await authorizedAutomation(t)
  const other = await schedule(null)
  const borrowed = await f.prisma.agentTriggerDelivery.create({ data: { triggerId: other.id, status: 'delivered',
    runThreadId: f.thread.id } })
  // The run claims this automation but holds the other's receipt: its ancestry is rejected.
  const root = await f.prisma.run.create({ data: { agentId: f.seed.agentId, threadId: f.thread.id,
    status: 'running', triggerId: trigger.id, triggerDeliveryId: borrowed.id } })
  assert.equal((await resolvePersonalInferenceBinding(deps, contextOf(root.id)))?.kind, 'unavailable')
})
