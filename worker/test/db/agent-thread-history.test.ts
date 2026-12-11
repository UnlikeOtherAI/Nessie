import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { runMessageSearchTool } from '../../src/run/pa-tools/agent-messages.js'
import { runMessageHistoryTool } from '../../src/run/pa-tools/message-history.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import {
  agentRun, bodiesOf, cursorOf, NOT_READABLE, personRun, withHistoryFixture,
} from './agent-history-fixture.js'

// `message_history({ threadId })`. A run with nobody behind it (a team-wide
// schedule acting as the agent) reaches a conversation only through the rooms
// its channel-page read reaches, and in them only the room's own threads and
// the agent's own conversations; a person's run reads by their own access
// (docs/standards/agent-communications.md). The page read admits the same
// threads (`agent-page-history.test.ts`).

const REFUSED = { message: NOT_READABLE }

withHistoryFixture('an agent run pages a thread in a public room it is bound to', async (prisma, pool, s) => {
  // The schedule posts in another room it is bound to and was handed this thread.
  const context = agentRun(prisma, pool, s, s.rooms.planning, s.teamA.id)
  const seen: string[] = []
  let before: string | undefined
  for (let page = 0; page < 10; page += 1) {
    const result = await runMessageHistoryTool(context, {
      threadId: s.threads.snapshots.id, limit: 2, ...(before ? { before } : {}),
    })
    seen.push(...bodiesOf(result.outputPreview))
    const next = cursorOf(result.outputPreview)
    if (!next) break
    before = next
  }
  // The room's own rows only: no system prompt, deleted or basis-carrying row,
  // and nothing from the room's other thread.
  assert.deepEqual(seen, [
    'Thanks for the numbers', 'Thursday snapshot', 'Wednesday snapshot', 'Tuesday snapshot', 'Monday snapshot',
  ])
  // Public material is recorded organisation-wide, never as a channel scope.
  const sink = context.consumedSources!
  assert.deepEqual(sink.list(), [])
  assert.deepEqual(sink.privateConversationSources(), [])
  assert.deepEqual(sink.organizationWideReads().map((scope) => scope.scopeId), [s.organizationId])

  const own = await runMessageHistoryTool(agentRun(prisma, pool, s, s.rooms.planning, s.teamA.id), {
    threadId: s.threads.snapshots.id, mine: true,
  })
  assert.match(own.outputPreview, /newest first \(4\)/)
})

withHistoryFixture('an agent run reads its own conversation in a protected room and is stamped by it', async (prisma, pool, s) => {
  const context = agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id)
  const read = await runMessageHistoryTool(context, { threadId: s.threads.ownConversation.id })
  assert.deepEqual(bodiesOf(read.outputPreview), ['Petra asked for the plan'])
  assert.deepEqual(context.consumedSources!.list(), [{ scopeId: s.rooms.planning.id, scopeType: 'channel' }])
  assert.deepEqual(context.consumedSources!.privateConversationSources(), [
    { sourceAuthorUserId: s.personId, sourceChannelId: s.rooms.planning.id },
  ])

  const general = await runMessageHistoryTool(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    threadId: s.threads.planningGeneral.id, channelId: s.rooms.planning.id,
  })
  assert.deepEqual(bodiesOf(general.outputPreview), ['The planning room general line'])
})

/** Each refusal reads exactly like a thread id that does not exist, and reads nothing. */
const assertRefusedLikeMissing = async (context: BuiltinToolRuntimeContext, threads: Record<string, string>) => {
  const notRefused: string[] = []
  for (const [label, threadId] of Object.entries({ missing: randomUUID(), ...threads })) {
    const outcome = await runMessageHistoryTool(context, { threadId }).then(() => null, (error: unknown) => error)
    if (!(outcome instanceof Error) || outcome.message !== REFUSED.message) notRefused.push(label)
  }
  assert.deepEqual(notRefused, [], 'each is refused in the words a missing thread gets')
  assert.deepEqual(context.consumedSources!.list(), [])
  assert.deepEqual(context.consumedSources!.privateConversationSources(), [])
}

withHistoryFixture('an agent run cannot reach rooms it is not bound to', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    'protected room it is not bound to': s.threads.unbound.id,
    'a person\'s DM with another agent': s.threads.otherAgentDm.id,
    'their conversation with that agent': s.threads.otherAgentDmConversation.id,
    'a DM between people': s.threads.peopleDm.id,
  })
})

withHistoryFixture('an agent run cannot read another agent\'s conversation in a room it shares', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    'a person\'s conversation with another agent': s.threads.otherAgentConversation.id,
    'a person\'s conversation with their private agent': s.threads.privateAgentConversation.id,
    'a private agent\'s thread in a public room': s.threads.privateAgentPublic.id,
  })
})

withHistoryFixture('an agent run cannot open a Clients, deleted, dashboard or mail thread it is bound to', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    'a Clients activity room': s.threads.clients.id,
    'a deleted room': s.threads.deleted.id,
    'a dashboard chat': s.threads.dashboardChat.id,
    'a mail conversation': s.threads.mail.id,
    'a person\'s private mailbox conversation': s.threads.privateMail.id,
  })
})

withHistoryFixture('an agent run in team A cannot read team B', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), {
    'team B from team A': s.threads.sibling.id,
  })
})

withHistoryFixture('an agent run in team B cannot read team A', async (prisma, pool, s) => {
  await assertRefusedLikeMissing(agentRun(prisma, pool, s, s.rooms.siblingNews, s.teamB.id), {
    'team A\'s public room from team B': s.threads.snapshots.id,
    'team A\'s own conversation from team B': s.threads.ownConversation.id,
  })
})

withHistoryFixture('an agent run cannot reopen a card, and a named room must hold the thread', async (prisma, pool, s) => {
  const context = agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id)
  await assert.rejects(runMessageHistoryTool(context, { cardRef: randomUUID() }),
    /That card is unavailable in this conversation\./)
  await assert.rejects(runMessageHistoryTool(context, {
    threadId: s.threads.snapshots.id, channelId: s.rooms.planning.id,
  }), REFUSED)
})

withHistoryFixture('a person\'s run still reads by their own access', async (prisma, pool, s) => {
  const member = await personRun(prisma, pool, s, s.personId, s.rooms.planning)
  const read = await runMessageHistoryTool(member, { threadId: s.threads.planningGeneral.id })
  assert.deepEqual(bodiesOf(read.outputPreview), ['The planning room general line'])

  // Quinn is in the team but not in the protected room, cannot read Petra's
  // private agent, and her mailbox's reader rule overrules a stale membership.
  const outsider = await personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)
  await assertRefusedLikeMissing(outsider, {
    'a protected room': s.threads.planningGeneral.id,
    'a private agent\'s thread in a public room': s.threads.privateAgentPublic.id,
    'a private mailbox conversation': s.threads.privateMail.id,
  })
  const owner = await personRun(prisma, pool, s, s.personId, s.rooms.snapshots)
  for (const key of ['privateAgentPublic', 'privateMail'] as const) {
    const own = await runMessageHistoryTool(owner, { threadId: s.threads[key].id })
    assert.deepEqual(bodiesOf(own.outputPreview), [`secret in ${key}`])
  }
  assert.ok(owner.consumedSources!.list().some((scope) =>
    scope.scopeType === 'agent' && scope.scopeId === s.privateAgent.id))
})

// Who a run reads as is the person it carries, whether or not the run is
// interactive: a private trigger's fires act as their owner
// (docs/standards/trigger-visibility.md, "Who its automatic runs act as").
// A run that carries nobody acts as the agent.
withHistoryFixture('a non-interactive run reads as the person it carries, and as the agent without one',
  async (prisma, pool, s) => {
    const fire = {
      ...await personRun(prisma, pool, s, s.personId, s.rooms.snapshots),
      personDisplays: createLivePersonDisplayResolver(),
    } as BuiltinToolRuntimeContext
    fire.run = { ...fire.run, interactive: false }
    // Only the person rule reads a private agent's thread, and only for its owner.
    const read = await runMessageHistoryTool(fire, { threadId: s.threads.privateAgentPublic.id })
    assert.deepEqual(bodiesOf(read.outputPreview), ['secret in privateAgentPublic'])
    assert.match((await runMessageSearchTool(fire, { query: 'privateAgentPublic' })).outputPreview,
      /secret in privateAgentPublic/)

    const agent = {
      ...agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id),
      personDisplays: createLivePersonDisplayResolver(),
    } as BuiltinToolRuntimeContext
    agent.run = { ...agent.run, interactive: false }
    await assert.rejects(runMessageHistoryTool(agent, { threadId: s.threads.privateAgentPublic.id }), REFUSED)
    assert.doesNotMatch((await runMessageSearchTool(agent, { query: 'privateAgentPublic' })).outputPreview,
      /secret in privateAgentPublic/)
  })
