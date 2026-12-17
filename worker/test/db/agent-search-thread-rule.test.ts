import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { runMessageSearchTool } from '../../src/run/pa-tools/agent-messages.js'
import { runAuthoredMessageSearchTool, runTeamSearchTool } from '../../src/run/pa-tools/conversation-search.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import {
  agentRun as historyAgentRun, personRun as historyPersonRun, withHistoryFixture, type HistoryFixture,
} from './agent-history-fixture.js'

// The agent's message searches (`message_search`, `team_search`,
// `authored_message_search`) admit exactly the threads `message_history`
// admits, through the one thread rule (`resolveMessageThreadAdmission`,
// `@nessie/team-admin`), inside every candidate query of the shared message
// search. A person's run reads by the person's own thread and agent access; a
// run with nobody behind it reads a room's own threads and its own
// conversations. Each refusal is paired with the matching allow.

/** The history fixture's runs, able to name the people a search returns. */
const personRun = async (...args: Parameters<typeof historyPersonRun>): Promise<BuiltinToolRuntimeContext> => ({
  ...await historyPersonRun(...args), personDisplays: createLivePersonDisplayResolver(),
}) as BuiltinToolRuntimeContext
const agentRun = (...args: Parameters<typeof historyAgentRun>): BuiltinToolRuntimeContext =>
  ({ ...historyAgentRun(...args), personDisplays: createLivePersonDisplayResolver() }) as BuiltinToolRuntimeContext

/** One word per thread, none inside another, so a hit names exactly one thread. */
const WORD = {
  snapshots: 'heronneedle',
  ownConversation: 'ibisneedle',
  privateAgentPublic: 'aardvarkneedle',
  otherAgentConversation: 'buffaloneedle',
  privateAgentConversation: 'cheetahneedle',
  deleted: 'dolphinneedle',
  mail: 'elephantneedle',
  privateMail: 'flamingoneedle',
  dashboardChat: 'gazelleneedle',
} as const
type Key = keyof typeof WORD

const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
/** What the stub model answers for every query: hidden twins sit exactly on it. */
const QUERY_VECTOR = unit([5, 1])

const embed = (prisma: PrismaClient, messageId: string, vector: number[], model: string) =>
  prisma.$executeRawUnsafe(`INSERT INTO message_embeddings
    (id, message_id, content_hash, embedding, embedding_model, dims, status, updated_at)
    VALUES (gen_random_uuid(), $1::uuid, 'fixture', $2::vector, $3, $4, 'indexed', now())`,
  messageId, `[${vector.join(',')}]`, model, EMBEDDING_DIMENSIONS)

/** Each thread gets its word in its title, in a line by Petra and in a line by Quinn. */
const seedWords = async (prisma: PrismaClient, s: HistoryFixture) => {
  for (const [key, word] of Object.entries(WORD) as [Key, string][]) {
    await prisma.thread.update({ where: { id: s.threads[key].id }, data: { title: `${word} title` } })
    for (const [userId, name] of [[s.personId, 'Petra'], [s.otherPersonId, 'Quinn']] as const) {
      await s.post(s.threads[key].id, `${word} said by ${name}`, 40, { role: 'user', agentId: null, userId })
    }
  }
}

/**
 * Whether a search output shows the thread's own words: a line said in it, or
 * its title. A refusal echoes the query, so the bare word proves nothing.
 */
const foundIn = (output: string, key: Key) =>
  output.includes(`${WORD[key]} said by`) || output.includes(`${WORD[key]} title`)

type Tool = 'message_search' | 'team_search' | 'authored_message_search'
const searchWith = async (tool: Tool, context: BuiltinToolRuntimeContext, query: string, limit = 20) => {
  if (tool === 'message_search') return (await runMessageSearchTool(context, { query, limit })).outputPreview ?? ''
  if (tool === 'team_search') return (await runTeamSearchTool(context, query, limit)).outputPreview ?? ''
  return (await runAuthoredMessageSearchTool(context, query, limit)).outputPreview ?? ''
}

/**
 * The `tool key` pairs whose word comes back: every one is a thread the reader
 * may not read. Each probe is also printed as a row of the leak table.
 */
const leaksOf = async (
  reader: string,
  contextFor: () => Promise<BuiltinToolRuntimeContext>,
  tools: readonly Tool[],
  keys: readonly Key[],
) => {
  const leaks: string[] = []
  for (const tool of tools) {
    for (const key of keys) {
      const output = await searchWith(tool, await contextFor(), WORD[key])
      const leaked = foundIn(output, key)
      console.log(`# leak-table ${reader} | ${tool} | ${key} | ${leaked ? 'LEAKS' : 'refused'}`)
      if (leaked) leaks.push(`${tool} ${key}`)
    }
  }
  return leaks
}

const PERSON_TOOLS = ['message_search', 'team_search', 'authored_message_search'] as const
const AGENT_TOOLS = ['message_search', 'team_search'] as const

withHistoryFixture('a person\'s searches leave out the threads their thread read refuses', async (prisma, pool, s) => {
  await seedWords(prisma, s)
  const quinn = () => personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)
  const leaks = await leaksOf('person (Quinn)', quinn, PERSON_TOOLS,
    ['privateAgentPublic', 'privateMail', 'dashboardChat', 'deleted'])
  assert.deepEqual(leaks, [])

  // The matched allow: the same reader and tools find the public room's own thread.
  for (const tool of PERSON_TOOLS) {
    assert.ok((await searchWith(tool, await quinn(), WORD.snapshots)).includes(`${WORD.snapshots} said by`), tool)
  }
  // Her own private agent and her own mailbox are Petra's to search, and stamp the run as hers.
  for (const tool of PERSON_TOOLS) {
    for (const key of ['privateAgentPublic', 'privateMail'] as const) {
      const petra = await personRun(prisma, pool, s, s.personId, s.rooms.snapshots)
      assert.ok(foundIn(await searchWith(tool, petra, WORD[key]), key), `${tool} ${key}`)
      if (key === 'privateAgentPublic' && tool !== 'authored_message_search') {
        assert.ok(petra.consumedSources!.list().some((scope) =>
          scope.scopeType === 'agent' && scope.scopeId === s.privateAgent.id), `${tool} stamps agent:<id>`)
      }
    }
  }
})

withHistoryFixture('an agent run\'s searches leave out other agents\' conversations and person-shaped rooms',
  async (prisma, pool, s) => {
    await seedWords(prisma, s)
    const agent = async () => agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id)
    const leaks = await leaksOf('agent run', agent, AGENT_TOOLS, [
      'privateAgentPublic', 'otherAgentConversation', 'privateAgentConversation',
      'deleted', 'mail', 'privateMail', 'dashboardChat',
    ])
    assert.deepEqual(leaks, [])

    // The matched allow: a room's own thread and the agent's own conversation in the shared room.
    for (const tool of AGENT_TOOLS) {
      for (const key of ['snapshots', 'ownConversation'] as const) {
        assert.ok(foundIn(await searchWith(tool, await agent(), WORD[key]), key), `${tool} ${key}`)
      }
    }
    // A person in the shared room still finds the other agent's conversation with her.
    const petra = await personRun(prisma, pool, s, s.personId, s.rooms.planning)
    assert.ok(foundIn(await searchWith('message_search', petra, WORD.otherAgentConversation),
      'otherAgentConversation'))
  })

withHistoryFixture('each refusal turns into a find when only its own condition changes', async (prisma, pool, s) => {
  await seedWords(prisma, s)
  const quinn = () => personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)
  const agent = async () => agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id)
  const finds = async (contextFor: () => Promise<BuiltinToolRuntimeContext>, key: Key) =>
    foundIn(await searchWith('message_search', await contextFor(), WORD[key]), key)

  await prisma.channel.update({ where: { id: s.rooms.deleted.id }, data: { deletedAt: null } })
  assert.ok(await finds(quinn, 'deleted'), 'a restored room is a person\'s again')
  assert.ok(await finds(agent, 'deleted'), 'a restored room is the agent\'s again')

  await prisma.channel.update({ where: { id: s.rooms.dashboardChat.id }, data: { dashboardId: null } })
  assert.ok(await finds(quinn, 'dashboardChat'), 'a room that is no dashboard\'s chat is an ordinary room')
  assert.ok(await finds(agent, 'dashboardChat'))

  await prisma.emailConversation.deleteMany({ where: { threadId: s.threads.mail.id } })
  assert.ok(await finds(agent, 'mail'), 'a mail room\'s thread that is no mail conversation is the room\'s own')

  // The same thread held by the team agent Quinn's run already reads.
  await prisma.thread.update({ where: { id: s.threads.privateAgentPublic.id }, data: { agentId: s.agent.id } })
  assert.ok(await finds(quinn, 'privateAgentPublic'), 'a readable agent\'s thread in a public room is readable')
})

const LOUD = 'rounding drift rounding drift rounding drift rounding drift'

withHistoryFixture('hidden threads never take a slot, by words or by meaning', async (prisma, pool, s) => {
  const model = `test-thread-rule-${s.organizationId}`
  const modelClient = { embeddingModel: model, embed: async () => QUERY_VECTOR }
  // Three readable lines in the public room, a little off the query on both arms.
  for (const minute of [41, 42, 43]) {
    const id = (await s.post(s.threads.snapshots.id, `Invoice rounding drift case ${minute}`, minute)).id
    await embed(prisma, id, unit([5, 1], [6, 1]), model)
  }
  const ownId = (await s.post(s.threads.ownConversation.id, 'Invoice rounding drift in our plan', 44)).id
  await embed(prisma, ownId, unit([5, 1], [6, 1]), model)
  // Louder twins exactly on the query vector, in every thread a reader here may not read.
  const hidden = ['privateAgentPublic', 'otherAgentConversation', 'privateAgentConversation', 'deleted', 'mail',
    'privateMail', 'dashboardChat'] as const
  for (const key of hidden) {
    for (const minute of [45, 46]) {
      const id = (await s.post(s.threads[key].id, LOUD, minute, { role: 'user', agentId: null, userId: s.personId })).id
      await embed(prisma, id, QUERY_VECTOR, model)
    }
  }

  const readers = {
    person: async () => ({ ...await personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots), modelClient }),
    agent: async () => ({ ...agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), modelClient }),
  }
  const answers = async () => {
    const out: Record<string, string> = {}
    for (const [reader, contextFor] of Object.entries(readers)) {
      for (const tool of reader === 'person' ? PERSON_TOOLS : AGENT_TOOLS) {
        // Words and meaning together, and meaning alone (no word of the query is in any message).
        out[`${reader} ${tool} hybrid`] = await searchWith(tool, await contextFor() as never, 'rounding drift', 2)
        out[`${reader} ${tool} meaning`] = await searchWith(tool, await contextFor() as never, 'zzqdrifting', 2)
      }
    }
    return out
  }
  const withHidden = await answers()
  assert.match(withHidden['person message_search hybrid']!, /^Messages \(2\)/)
  assert.match(withHidden['agent message_search meaning']!, /^Messages \(2\)/)
  for (const output of Object.values(withHidden)) assert.ok(!output.includes(LOUD), output)

  await prisma.thread.deleteMany({ where: { id: { in: hidden.map((key) => s.threads[key].id) } } })
  assert.deepEqual(await answers(), withHidden)
})

withHistoryFixture('a ticket workspace\'s title is printed only to a reader who may open it, in every arm',
  async (prisma, pool, s) => {
    // The room's oldest thread is ticket work nobody here may open: no work record names a project Quinn is in.
    const workspace = await prisma.thread.create({ data: { channelId: s.rooms.snapshots.id, title: 'kiwi secret title',
      createdAt: new Date(0), metadata: { triggerId: s.agent.id, taskId: s.agent.id } } })
    await s.post(workspace.id, 'kiwineedle said in the ticket', 40, { role: 'user', agentId: null, userId: s.personId })
    const quinn = () => personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)

    // The channel arm's first thread skips it, as the thread arm does.
    const byRoom = await searchWith('team_search', await quinn(), 'snapshots')
    assert.match(byRoom, /snapshots/)
    assert.doesNotMatch(byRoom, /kiwi secret title/)
    assert.doesNotMatch(byRoom, new RegExp(`threadId=${workspace.id}`))
    assert.doesNotMatch(await searchWith('team_search', await quinn(), 'kiwi secret'), /kiwi secret title/)
    // A message hit keeps the shared message rule for its words; its thread's title is not printed.
    for (const tool of ['team_search', 'message_search'] as const) {
      assert.doesNotMatch(await searchWith(tool, await quinn(), 'kiwineedle'), /kiwi secret title/, tool)
    }
  })
