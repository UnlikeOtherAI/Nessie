import assert from 'node:assert/strict'
import test from 'node:test'

import { RunExecuteJobPayloadSchema } from '@nessie/schemas'

import { buildRunMemoryConsolidationJobPayload } from '../src/run/memory-consolidation.js'
import {
  createSchedule,
  createTriggerHarness,
  ORGANIZATION_ID,
  PA_AGENT_ID,
  PROJECT_ID,
  TEAM_ID,
  USER_ID,
  fireSchedule,
} from './scheduled-pa-origin.test-support.js'

test('schedule_task to PA firing preserves exact launch scope through memory', async () => {
  const config = await createSchedule()
  assert.deepEqual(config['launchOrigin'], {
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
    userId: USER_ID,
  })

  const harness = createTriggerHarness()
  await fireSchedule(harness, config)

  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 1)
  const runPayload = RunExecuteJobPayloadSchema.parse(harness.queuePayloads[0])
  assert.equal(runPayload.actorContext.actionContext.effectiveUserId, USER_ID)
  assert.deepEqual(runPayload.actorContext.tenant, {
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
  })
  const memoryPayload = buildRunMemoryConsolidationJobPayload(runPayload)
  assert.equal(memoryPayload.origin.organizationId, ORGANIZATION_ID)
  assert.equal(memoryPayload.origin.projectId, PROJECT_ID)
  assert.equal(memoryPayload.origin.teamId, TEAM_ID)
  assert.equal(memoryPayload.origin.userId, USER_ID)
  assert.deepEqual(harness.teamQueries[0], {
    id: TEAM_ID,
    organizationId: ORGANIZATION_ID,
  })
})

test('legacy user-owned PA schedule fails closed before run enqueue', async () => {
  const config = await createSchedule()
  delete config['launchOrigin']
  const harness = createTriggerHarness()

  await assert.rejects(
    fireSchedule(harness, config),
    /Repair the saved launch configuration before resuming this schedule/,
  )
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries.length, 1)
  assert.match(
    String(harness.failedDeliveries[0]?.['errorMessage']),
    /Repair the saved launch configuration before resuming this schedule/,
  )
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'launch_origin_invalid')
})

test('a saved Project outside the original Team fails before run enqueue', async () => {
  const config = await createSchedule()
  const harness = createTriggerHarness({ projectScopeValid: false })

  await assert.rejects(fireSchedule(harness, config), /saved project is no longer in its original team/)
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'team_unreachable')
})

test('missing original Team row fails before a scheduled PA run is enqueued', async () => {
  const config = await createSchedule()
  const harness = createTriggerHarness({ teamScopeValid: false })

  await assert.rejects(fireSchedule(harness, config), /saved project is no longer in its original team/)
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'team_unreachable')
})

test('changing the saved Team cannot change the original issuer', async () => {
  const config = await createSchedule()
  const launchOrigin = config['launchOrigin'] as Record<string, unknown>
  launchOrigin['teamId'] = '10000000-0000-4000-8000-000000000099'
  const harness = createTriggerHarness()

  await assert.rejects(
    fireSchedule(harness, config),
    /original team authority is no longer available/,
  )
  assert.equal(harness.queuePayloads.length, 0)
})

test('changing the saved person cannot change the original issuer', async () => {
  const config = await createSchedule()
  const launchOrigin = config['launchOrigin'] as Record<string, unknown>
  launchOrigin['userId'] = '10000000-0000-4000-8000-000000000098'
  const harness = createTriggerHarness()

  await assert.rejects(
    fireSchedule(harness, config),
    /saved user does not match its immutable launch origin/,
  )
  assert.equal(harness.queuePayloads.length, 0)
})

test('a PA schedule stops firing once its owner loses the private channel', async () => {
  // The PA reaches exactly what its owner reaches. A schedule created while the
  // owner was a member must not keep firing — and loading that channel's
  // conversation — after the owner is removed from it.
  const config = await createSchedule()
  const harness = createTriggerHarness({ channelMembers: [] })

  await assert.rejects(fireSchedule(harness, config), /no longer a member/)
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'channel_access_lost')
})

test('a user-owned schedule stops once its user leaves a public channel', async () => {
  // Public visibility remains sufficient for an interactive visit, but it is
  // not durable authority for an unattended schedule. Removing the saved human
  // from the roster is the explicit stop signal the product promises.
  const config = await createSchedule()
  const harness = createTriggerHarness({ channelMembers: [], channelVisibility: 'public' })

  await assert.rejects(fireSchedule(harness, config), /no longer a member/)
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries[0]?.['nextRetryAt'], null)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'channel_access_lost')
})

test('a scheduled shared agent fails closed after it is removed from the channel', async () => {
  const harness = createTriggerHarness({ channelVisibility: 'public', agentBound: false })

  await assert.rejects(
    fireSchedule(
      harness,
      { createdViaTool: true, interval_minutes: 60 },
      {
        agentKind: 'shared',
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
      { principalKind: 'agent', principalId: PA_AGENT_ID, organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
    ),
    /agent is no longer in the target channel/,
  )
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries[0]?.['nextRetryAt'], null)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'agent_channel_access_lost')
})

test('revoked local issuer authority refuses a deactivated original organization member', async () => {
  const config = await createSchedule()
  const harness = createTriggerHarness()

  await assert.rejects(
    fireSchedule(harness, config, undefined, {
      principalKind: 'user', principalId: USER_ID, organizationId: ORGANIZATION_ID, teamId: TEAM_ID,
      revocation: 'issuer',
    }),
    /original team authority is no longer active/,
  )
  assert.equal(harness.transactionCount, 0)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries.length, 0)
})

test('removing the selected Team from live UOA authority refuses before enqueue', async () => {
  const config = await createSchedule()
  const harness = createTriggerHarness()

  await assert.rejects(
    fireSchedule(harness, config, undefined, {
      principalKind: 'user', principalId: USER_ID, organizationId: ORGANIZATION_ID, teamId: TEAM_ID,
      revocation: 'uoa-team',
    }),
    /original team authority is no longer active/,
  )
  assert.equal(harness.transactionCount, 0)
  assert.equal(harness.queuePayloads.length, 0)
  assert.equal(harness.failedDeliveries.length, 0)
})

test('legacy REST schedule without an origin fails before run enqueue', async () => {
  const harness = createTriggerHarness()
  await assert.rejects(
    fireSchedule(
      harness,
      { interval_minutes: 60 },
      {
        agentKind: 'shared',
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
      { principalKind: 'agent', principalId: PA_AGENT_ID, organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
    ),
    /legacy user-facing schedule[\s\S]*Repair the saved launch configuration/,
  )
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
  // A legacy schedule carries no identity to refresh, so it is `error` (fix the
  // configuration) rather than `needs_reauthorization` (prove who you are).
  assert.equal(harness.triggerUpdates.length, 1)
  assert.equal(harness.triggerUpdates[0]?.['status'], 'error')
  assert.equal(harness.triggerUpdates[0]?.['healthReason'], 'launch_origin_invalid')
})

test('trusted autonomous schedule_task marker retains agent scope', async () => {
  const harness = createTriggerHarness()
  await fireSchedule(
    harness,
    { createdViaTool: true, interval_minutes: 60 },
    {
      agentKind: 'shared',
      organizationId: ORGANIZATION_ID,
      projectId: PROJECT_ID,
      teamId: TEAM_ID,
    },
    { principalKind: 'agent', principalId: PA_AGENT_ID, organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
  )

  const payload = RunExecuteJobPayloadSchema.parse(harness.queuePayloads[0])
  assert.equal(payload.actorContext.actionContext.effectiveUserId, undefined)
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 1)
  assert.deepEqual(payload.actorContext.tenant, {
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    teamId: TEAM_ID,
  })
})

test('malformed launch identity cannot fall back to autonomous scope', async () => {
  const harness = createTriggerHarness()
  await assert.rejects(
    fireSchedule(
      harness,
      {
        createdViaTool: true,
        interval_minutes: 60,
        launchOrigin: { teamId: TEAM_ID },
      },
      {
        agentKind: 'shared',
        organizationId: ORGANIZATION_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
      { principalKind: 'agent', principalId: PA_AGENT_ID, organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
    ),
    /launch origin is missing or malformed/,
  )
  // One transaction, and it is the health transition — which commits its own
  // alert enqueue atomically, so a crash cannot leave a dead schedule with no
  // alert. `queuePayloads` below is what proves no RUN was dispatched.
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.queuePayloads.length, 0)
})
