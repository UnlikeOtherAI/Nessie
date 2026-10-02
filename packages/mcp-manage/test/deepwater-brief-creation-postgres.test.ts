import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import type { DeepWaterBriefInput } from '@nessie/schemas'
import { acquireAgentToolPolicyLock } from '@nessie/team-admin'
import { seedBriefFixture, type BriefFixture } from '../../../runtime/test/deepwater-brief-fixture.js'

import {
  DeepWaterAgentGrantMissingError,
  DeepWaterBriefNotReadyError,
  DeepWaterBriefOriginNotFoundError,
  claimAgentOriginRun,
  createPersonDeepWaterBrief,
} from '../src/deepwater-brief-creation.js'
import { DEEP_WATER_AGENT_ACCESS_ERROR_CODES, DeepWaterAgentAccessError } from '../src/deepwater-agent-access.js'
import { setDeepWaterAgentAccess } from '../src/deepwater-bundle-grants.js'
import { deepWaterBriefTools } from '../src/integration-plugin-manifests/deep-water-brief-tools.js'
import { projectMcpToolDescriptors } from '../src/mcp-tool-registry-projection.js'
import { runWithDeepWaterTransitionLock } from '../src/deepwater-transition-lock.js'

/**
 * Brief creation re-reads the team's DeepWater switch and a connector on the
 * brief contract inside the team transition lock (Water plan amendments N8.2), and
 * an agent's claim re-reads its own grant under its policy lock. These are
 * lock-ordering guarantees, so only PostgreSQL can show them.
 */

const runIfDatabase = process.env.DATABASE_URL ? test : test.skip

const input: DeepWaterBriefInput = {
  schemaVersion: 1,
  topic: 'Heat pumps in older houses',
  context: null,
  pillars: null,
  settings: null,
  originRootMessageId: null,
}

type Seed = {
  fixture: BriefFixture
  prisma: BriefFixture['prisma']
  ids: Record<'organization' | 'project' | 'team' | 'channel' | 'thread' | 'requester' | 'agent' | 'run' | 'instance', string>
  cleanup: () => Promise<void>
}

const seed = async (): Promise<Seed> => {
  const fixture = await seedBriefFixture()
  const { ids } = fixture
  await fixture.run(async () => {
    await fixture.prisma.$transaction((tx) => projectMcpToolDescriptors(tx, {
      organizationId: ids.organization,
      instance: { id: ids.connector, scopeType: 'team', scopeId: ids.team },
      descriptors: deepWaterBriefTools.map((tool) => ({
        name: tool.name, title: tool.label, description: tool.description, inputSchema: tool.inputSchema ?? {},
      })),
    }))
    await fixture.prisma.toolRegistryEntry.updateMany({
      where: { mcpInstanceId: ids.connector },
      data: { status: 'active', metadata: { requiresExplicitGrant: true } },
    })
    await fixture.prisma.productTeamEnablement.create({ data: {
      organizationId: ids.organization,
      teamId: ids.team,
      productSlug: 'deep-water',
      enabled: true,
      configuredByUserId: ids.requester,
      metadata: { authority: 'nessie_projection', source: 'esc_team_enablement' },
    } })
  })
  return {
    fixture,
    prisma: fixture.prisma,
    ids: {
      organization: ids.organization,
      project: ids.project,
      team: ids.team,
      channel: ids.channel,
      thread: ids.thread,
      requester: ids.requester,
      agent: ids.agent,
      run: ids.originRun,
      instance: ids.connector,
    },
    cleanup: fixture.cleanup,
  }
}

const withSeed = (name: string, body: (s: Seed) => Promise<void>): void => {
  runIfDatabase(name, async () => {
    const s = await seed()
    try {
      await s.fixture.run(() => body(s))
    } finally {
      await s.cleanup()
    }
  })
}

const common = (s: Seed) => ({
  organizationId: s.ids.organization,
  teamId: s.ids.team,
  requestedByUserId: s.ids.requester,
  channelId: s.ids.channel,
  threadId: s.ids.thread,
  identity: s.fixture.identity,
  input,
})

const setEnabled = (s: Seed, enabled: boolean) => s.prisma.productTeamEnablement.updateMany({
  where: { organizationId: s.ids.organization, teamId: s.ids.team, productSlug: 'deep-water' },
  data: { enabled },
})

const notReady = (reason: string) => (error: unknown) =>
  error instanceof DeepWaterBriefNotReadyError && error.reason === reason

withSeed('a person brief is created only on a ready team, bound to its connector, with its opening action queued', async (s) => {
  const actionId = randomUUID()
  const created = await createPersonDeepWaterBrief(s.prisma, { ...common(s), actionId })
  assert.equal(created.created, true)
  assert.equal(created.run.connectorId, s.ids.instance)
  const jobs = await s.prisma.queueJob.findMany({
    where: { idempotencyKey: `deep-water-brief-action:${created.run.id}:${actionId}` },
    select: { topic: true },
  })
  assert.deepEqual(jobs.map((row) => row.topic), ['deep_water.brief.action'])

  // A replay returns the same brief even once the team is off.
  await setEnabled(s, false)
  const replay = await createPersonDeepWaterBrief(s.prisma, { ...common(s), actionId })
  assert.deepEqual({ id: replay.run.id, created: replay.created }, { id: created.run.id, created: false })
  await assert.rejects(createPersonDeepWaterBrief(s.prisma, { ...common(s), actionId: randomUUID() }), notReady('team_off'))
})

withSeed('a team on the launcher tool contract, or with no active connector, is not ready', async (s) => {
  await s.prisma.mcpServerInstance.update({
    where: { id: s.ids.instance },
    data: { discoveredTools: [{ name: 'research_start' }, { name: 'research_status' }] },
  })
  await assert.rejects(createPersonDeepWaterBrief(s.prisma, { ...common(s), actionId: randomUUID() }), notReady('contract_outdated'))
  await s.prisma.mcpServerInstance.update({ where: { id: s.ids.instance }, data: { lifecycleState: 'paused' } })
  await assert.rejects(createPersonDeepWaterBrief(s.prisma, { ...common(s), actionId: randomUUID() }), notReady('unavailable'))
  assert.equal(await s.prisma.productIntegrationRun.count({ where: { organizationId: s.ids.organization } }), 0)
})

withSeed('an agent claims a brief only while its policy grants opening one, idempotently per tool call', async (s) => {
  const claim = (toolCallId: string) => claimAgentOriginRun(s.prisma, {
    ...common(s), agentId: s.ids.agent, originRunId: s.ids.run, toolCallId, principalUserId: s.ids.requester,
    sourceScopes: [{ scopeType: 'project', scopeId: s.ids.project }],
    disclosureSources: [],
  })
  await assert.rejects(claim('call_1'), DeepWaterAgentGrantMissingError)

  const entry = await s.prisma.toolRegistryEntry.findFirstOrThrow({
    where: { mcpInstanceId: s.ids.instance, transportConfig: { path: ['toolName'], equals: 'research_scope_start' } },
    select: { id: true },
  })
  await s.prisma.agent.update({ where: { id: s.ids.agent }, data: { toolPolicy: { [entry.id]: true } } })
  const claimed = await claim('call_1')
  assert.equal(claimed.created, true)
  assert.equal(claimed.run.originKind, 'agent')
  assert.equal(claimed.run.originToolCallId, 'call_1')
  assert.equal(claimed.run.principalUserId, s.ids.requester)
  assert.deepEqual(claimed.run.sourceScopes, [{ scopeType: 'project', scopeId: s.ids.project }])
  assert.equal((await claim('call_1')).run.id, claimed.run.id)
})

withSeed('a person brief carries its room\'s sources when the room is not public, and none when it is', async (s) => {
  const publicBrief = await createPersonDeepWaterBrief(s.prisma, { ...common(s), actionId: randomUUID() })
  assert.deepEqual(publicBrief.run.sourceScopes, [])
  assert.deepEqual(publicBrief.run.disclosureSources, [])

  await s.prisma.channel.update({ where: { id: s.ids.channel }, data: { visibility: 'private' } })
  const privateBrief = await createPersonDeepWaterBrief(s.prisma, { ...common(s), actionId: randomUUID() })
  assert.deepEqual(privateBrief.run.sourceScopes, [{ scopeType: 'channel', scopeId: s.ids.channel }])
  assert.deepEqual(privateBrief.run.disclosureSources, [
    { sourceChannelId: s.ids.channel, sourceAuthorUserId: s.ids.requester },
  ])

  // A thread outside the room it was named with is not an origin.
  await assert.rejects(
    createPersonDeepWaterBrief(s.prisma, { ...common(s), threadId: randomUUID(), actionId: randomUUID() }),
    DeepWaterBriefOriginNotFoundError,
  )
})

withSeed('creation waits for a disable holding the team lock, then sees the team off', async (s) => {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const team = { organizationId: s.ids.organization, teamId: s.ids.team }
  const disable = runWithDeepWaterTransitionLock(s.prisma, team, async (tx) => {
    await tx.productTeamEnablement.updateMany({
      where: { organizationId: s.ids.organization, teamId: s.ids.team, productSlug: 'deep-water' },
      data: { enabled: false },
    })
    await held
  })
  // Give the disable time to take the lock before creation asks for it.
  await new Promise((resolve) => setTimeout(resolve, 100))
  const creation = createPersonDeepWaterBrief(s.prisma, { ...common(s), actionId: randomUUID() })
  await new Promise((resolve) => setTimeout(resolve, 100))
  release()
  await disable
  await assert.rejects(creation, notReady('team_off'))
})

/**
 * Hold the agent's policy lock, so whichever of a claim and a revocation takes
 * the team lock first is parked at the policy lock, holding the team lock,
 * while the other queues behind it; releasing lets the first finish.
 */
const holdPolicyLock = (s: Seed) => {
  let release: () => void = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const holding = s.prisma.$transaction(async (tx) => {
    await acquireAgentToolPolicyLock(tx, s.ids.agent)
    await held
  })
  return { release: async () => { release(); await holding } }
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 150))

const agentClaim = (s: Seed, toolCallId: string) => claimAgentOriginRun(s.prisma, {
  ...common(s), agentId: s.ids.agent, originRunId: s.ids.run, toolCallId, principalUserId: s.ids.requester,
  sourceScopes: [], disclosureSources: [],
})

const agentAccess = (s: Seed, enabled: boolean) => setDeepWaterAgentAccess(s.prisma, {
  agentId: s.ids.agent, enabled, organizationId: s.ids.organization, teamId: s.ids.team,
})

withSeed('a claim that queues behind a revocation of the agent\'s bundle sees no grant, and writes nothing', async (s) => {
  await agentAccess(s, true)
  const lock = holdPolicyLock(s)
  await pause()
  // The revocation takes the team lock and waits at the agent's policy lock…
  const revocation = agentAccess(s, false)
  await pause()
  // …so the claim waits for the team lock behind it.
  const claim = agentClaim(s, 'call_race_revoke')
  await pause()
  await lock.release()
  await revocation
  await assert.rejects(claim, DeepWaterAgentGrantMissingError)
  assert.equal(await s.prisma.productIntegrationRun.count({ where: { organizationId: s.ids.organization } }), 0)
})

withSeed('a revocation that queues behind a claim finds the agent\'s new brief and is refused', async (s) => {
  await agentAccess(s, true)
  const lock = holdPolicyLock(s)
  await pause()
  // The claim takes the team lock and waits at the agent's policy lock…
  const claim = agentClaim(s, 'call_race_claim')
  await pause()
  // …so the revocation waits for the team lock behind it.
  const revocation = agentAccess(s, false)
  await pause()
  await lock.release()
  const claimed = await claim
  assert.equal(claimed.created, true)
  await assert.rejects(revocation, (error: unknown) =>
    error instanceof DeepWaterAgentAccessError
    && error.code === DEEP_WATER_AGENT_ACCESS_ERROR_CODES.ACTIVE_RUNS
    && (error.details as { id?: string } | undefined)?.id === claimed.run.id)
  // The grant is still there: the brief can carry on.
  assert.equal((await agentClaim(s, 'call_race_claim')).run.id, claimed.run.id)
})
