import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { AGENT_DESIGNER_BLUEPRINT, ensureGlobalAgentBootstrap } from '@nessie/team-admin'

import { resolveDeepWaterResearchReadiness } from '../src/services/deepwater-research-readiness.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { RUNS, drafted, open, signInOwner, withBriefApi, type BriefApiFixture } from './deepwater-research-runs-fixture.js'

/**
 * Where a person's brief may come from, what they are told when it cannot be
 * opened, and their Retry of a blocked delivery (Water plan nessie.md §7.1,
 * amendments N3, N7): a brief lives in a conversation its person can post in,
 * in its own team, and a private room is theirs to research from; a person is
 * told the same first remedy whichever surface asks; and only the requester
 * retries a delivery, once per actionId.
 */

const briefCount = (fixture: BriefApiFixture) =>
  fixture.prisma.productIntegrationRun.count({ where: { organizationId: fixture.ids.organization } })

const room = async (
  fixture: BriefApiFixture,
  input: { projectId?: string; teamId?: string; visibility?: 'public' | 'private'; archived?: boolean; members?: string[] } = {},
) => {
  const channel = await fixture.prisma.channel.create({
    data: {
      label: 'room',
      slug: `room-${randomUUID()}`,
      organizationId: fixture.ids.organization,
      projectId: input.projectId ?? fixture.ids.project,
      teamId: input.teamId ?? fixture.ids.team,
      visibility: input.visibility ?? 'public',
      ...(input.archived ? { archivedAt: new Date() } : {}),
    },
  })
  for (const userId of input.members ?? []) {
    await fixture.prisma.channelMember.create({ data: { channelId: channel.id, userId } })
  }
  const thread = await fixture.prisma.thread.create({ data: { channelId: channel.id } })
  return { channelId: channel.id, threadId: thread.id }
}

const from = (origin: { channelId: string; threadId: string; rootMessageId?: string }) =>
  ({ origin: {
    kind: 'thread', channelId: origin.channelId, threadId: origin.threadId,
    ...(origin.rootMessageId ? { rootMessageId: origin.rootMessageId } : {}),
  } })

withBriefApi('a brief is opened only from a conversation its person can post in, in its own team', async (fixture) => {
  const otherTeam = await fixture.prisma.team.create({ data: { name: 'Elsewhere', projectId: fixture.ids.project } })
  const elsewhere = await open(fixture, from(await room(fixture, { teamId: otherTeam.id })))
  assert.equal(elsewhere.response.statusCode, 409)
  assert.equal(elsewhere.response.body.error?.code, 'DEEP_WATER_TEAM_MISMATCH')

  const archived = await open(fixture, from(await room(fixture, { archived: true })))
  assert.equal(archived.response.statusCode, 403)
  assert.equal(archived.response.body.error?.code, 'DEEP_WATER_BRIEF_THREAD_FORBIDDEN')

  // A private room the person is not in does not exist for them.
  const closed = await open(fixture, from(await room(fixture, { visibility: 'private', members: [fixture.ids.colleague] })))
  assert.equal(closed.response.statusCode, 404)
  assert.equal(closed.response.body.error?.code, 'THREAD_NOT_FOUND')

  const mismatched = await open(fixture, from({
    channelId: (await room(fixture)).channelId, threadId: fixture.ids.thread,
  }))
  assert.equal(mismatched.response.statusCode, 404)

  const root = await fixture.prisma.message.create({
    data: { threadId: fixture.ids.thread, userId: fixture.ids.requester, role: 'user', content: 'The question' },
  })
  const reply = await fixture.prisma.message.create({
    data: {
      threadId: fixture.ids.thread, userId: fixture.ids.requester, role: 'user', content: 'A reply', rootMessageId: root.id,
    },
  })
  const underReply = await open(fixture, from({
    channelId: fixture.ids.channel, threadId: fixture.ids.thread, rootMessageId: reply.id,
  }))
  assert.equal(underReply.response.statusCode, 404, 'a card goes under a root message, never a reply')
  assert.equal(await briefCount(fixture), 0, 'no refusal writes a brief')

  const underRoot = await open(fixture, from({
    channelId: fixture.ids.channel, threadId: fixture.ids.thread, rootMessageId: root.id,
  }))
  assert.equal(underRoot.response.statusCode, 202)
  assert.equal((underRoot.response.body.data?.origin as { rootMessageId: string }).rootMessageId, root.id)
})

withBriefApi('a person may research from their own private room, and the brief lives in that thread', async (fixture) => {
  // A shared agent there is refused every DeepWater tool (N7); the person's own brief is the way.
  const privateRoom = await room(fixture, { visibility: 'private', members: [fixture.ids.requester] })
  const { response, runId } = await open(fixture, from(privateRoom))
  assert.equal(response.statusCode, 202)
  const run = await fixture.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: runId } })
  assert.equal(run.channelId, privateRoom.channelId)
  assert.equal(run.threadId, privateRoom.threadId)
  assert.deepEqual(run.sourceScopes, [{ scopeType: 'channel', scopeId: privateRoom.channelId }])
  assert.deepEqual(run.disclosureSources, [{
    sourceChannelId: privateRoom.channelId, sourceAuthorUserId: fixture.ids.requester,
  }])
})

withBriefApi('research in assistant and global-agent homes belongs to the selected real team', async (fixture) => {
  await fixture.prisma.project.update({ where: { id: fixture.ids.project }, data: { teamId: fixture.ids.team } })
  const input = {
    organizationId: fixture.ids.organization, teamId: fixture.ids.team, userId: fixture.ids.requester,
  }
  const homes = [
    await ensurePersonalAssistantBootstrap(fixture.prisma, input),
    await ensureGlobalAgentBootstrap(fixture.prisma, { ...input, blueprint: AGENT_DESIGNER_BLUEPRINT }),
  ]
  for (const home of homes) {
    const channel = await fixture.prisma.channel.findUniqueOrThrow({
      where: { id: home.channelId }, select: { teamId: true, project: { select: { teamId: true } } },
    })
    assert.notEqual(channel.teamId, fixture.ids.team, 'the home hangs from a hidden system team')
    assert.equal(channel.project.teamId, fixture.ids.team, 'its project owns the real team boundary')
    const { response, runId } = await open(fixture, from(home))
    assert.equal(response.statusCode, 202)
    const run = await fixture.prisma.productIntegrationRun.findUniqueOrThrow({ where: { id: runId } })
    assert.equal(run.teamId, fixture.ids.team)
    assert.equal(run.channelId, home.channelId)
    assert.equal(run.threadId, home.threadId)
    assert.deepEqual(run.sourceScopes, [{ scopeType: 'channel', scopeId: home.channelId }])
    assert.deepEqual(run.disclosureSources, [{
      sourceChannelId: home.channelId, sourceAuthorUserId: fixture.ids.requester,
    }])
    assert.equal((await fixture.briefJobs(runId)).length, 1, 'the opening action is durably queued')
  }

  await signInOwner(fixture)
  const hidden = await open(fixture, from(homes[0]!))
  assert.equal(hidden.response.statusCode, 404, 'the organisation owner cannot research from another person’s private home')
  assert.equal(hidden.response.body.error?.code, 'THREAD_NOT_FOUND')
  fixture.actAs('requester')
  await fixture.prisma.channel.update({ where: { id: homes[1]!.channelId }, data: { archivedAt: new Date() } })
  const archived = await open(fixture, from(homes[1]!))
  assert.equal(archived.response.statusCode, 403)
  assert.equal(archived.response.body.error?.code, 'DEEP_WATER_BRIEF_THREAD_FORBIDDEN')
  assert.equal(await briefCount(fixture), 2, 'the refused home origins create no research')
})

withBriefApi('research cannot open from another real team, even for its own assistant requester', async (fixture) => {
  const project = await fixture.prisma.project.create({
    data: { name: 'Other research team', organizationId: fixture.ids.organization },
  })
  const team = await fixture.prisma.team.create({ data: { name: 'Other research team', projectId: project.id } })
  await fixture.prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const home = await ensurePersonalAssistantBootstrap(fixture.prisma, {
    organizationId: fixture.ids.organization, teamId: team.id, userId: fixture.ids.requester,
  })
  const refused = await open(fixture, from(home))
  assert.equal(refused.response.statusCode, 404)
  assert.equal(refused.response.body.error?.code, 'THREAD_NOT_FOUND', 'the other team is not disclosed')
  const otherRoom = await room(fixture, { projectId: project.id, teamId: team.id })
  assert.equal((await open(fixture, from(otherRoom))).response.statusCode, 404, 'a public room is public only within its team')
  await signInOwner(fixture)
  const ownerRefused = await open(fixture, from(otherRoom))
  assert.equal(ownerRefused.response.statusCode, 404, 'organisation ownership does not widen the selected team')
  assert.equal(ownerRefused.response.body.error?.code, 'THREAD_NOT_FOUND')
  assert.equal(await briefCount(fixture), 0)
})

withBriefApi('a person is told the first remedy, whichever surface asks', async (fixture) => {
  await fixture.prisma.productTeamEnablement.updateMany({
    where: { organizationId: fixture.ids.organization },
    data: { enabled: false },
  })
  // The colleague has no DeepWater link either, but the team switch comes first.
  fixture.actAs('colleague')
  const refused = await open(fixture)
  assert.equal(refused.response.statusCode, 409)
  assert.deepEqual(refused.response.body.error?.details, { reason: 'team_off' })
  const readiness = await resolveDeepWaterResearchReadiness(fixture.prisma, {
    actionContext: { requestId: 'readiness', teamId: fixture.ids.team },
    actor: { actorId: fixture.ids.colleague, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: fixture.ids.organization, teamId: fixture.ids.team },
  } as unknown as AuthorizedActionContext, {
    teamId: fixture.ids.team, ledgerIdentity: { requestHeaders: async () => ({}) },
  })
  assert.equal(readiness.state, 'team_off')
})

withBriefApi('only the requester retries a blocked delivery, once per actionId', async (fixture) => {
  const { runId } = await open(fixture)
  await drafted(fixture, runId)
  const deliver = (actionId: string = randomUUID()) =>
    fixture.request('POST', `${RUNS}/${runId}/deliver`, { actionId })

  await fixture.prisma.productIntegrationRun.update({
    where: { id: runId },
    data: { status: 'running', launchedAt: new Date() },
  })
  const unblocked = await deliver()
  assert.equal(unblocked.statusCode, 409)
  assert.equal(unblocked.body.error?.code, 'DEEP_WATER_DELIVERY_NOT_BLOCKED')

  await fixture.prisma.productIntegrationRun.update({
    where: { id: runId },
    data: { deliveryBlockedReason: 'ledger_unavailable' },
  })
  fixture.actAs('colleague') // sees the launched research in the room, but it is not addressed to them
  assert.equal((await deliver()).body.error?.code, 'DEEP_WATER_DELIVERY_NOT_BLOCKED')

  fixture.actAs('requester')
  const actionId = randomUUID()
  const retried = await deliver(actionId)
  assert.equal(retried.statusCode, 202)
  assert.equal((retried.body.data?.delivery as { state: string }).state, 'pending')
  const jobs = () => fixture.prisma.$queryRawUnsafe<Array<{ payload: Record<string, unknown> }>>(
    `SELECT payload FROM queue_jobs WHERE topic = 'deep_water.run.deliver' AND payload->>'runId' = $1`,
    runId,
  )
  const [job] = await jobs()
  assert.deepEqual(job?.payload.identity, fixture.identity)
  assert.equal((await deliver(actionId)).statusCode, 200, 'a lost answer retried is a replay')
  assert.equal((await jobs()).length, 1)
})
