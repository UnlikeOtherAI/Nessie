import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { PERSON_MESSAGE_AUTHORSHIP, WsEventSchema } from '@nessie/schemas'
import { cleanLocalMemory, seedLocalMemory } from '../../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { runNessieOpenPageTool } from '../../src/run/pa-tools/nessie-help-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the page opens for the person asking, where their newest message came from', async () => {
  const prisma = new PrismaClient()
  const f = await seedLocalMemory(prisma)
  try {
    const published: { scopes: unknown; event: { event: string; data: unknown } }[] = []
    const context = { prisma, agentId: f.agent.id, run: f.run,
      channel: { ...f.channel, owningTeamId: f.a.id },
      realtimeTransport: { publishWs: async (scopes: unknown, event: { event: string; data: unknown }) => {
        published.push({ scopes, event })
      } } }
    const open = async () => runNessieOpenPageTool({ ...context,
      actorContext: await prepareLocalFixtureActor(prisma, f.actor()) } as unknown as BuiltinToolRuntimeContext,
    { page: '/admin/people' })
    const say = (userId: string, metadata: object) => prisma.message.create({ data: { threadId: f.thread.id,
      role: 'user', userId, content: 'vezmi mě tam', metadata: { ...metadata } } })

    await assert.rejects(open(), /writing to you here/,
      'a message nobody is proven to have written opens nothing')
    assert.deepEqual(published, [])

    await say(f.user.id, { authorship: PERSON_MESSAGE_AUTHORSHIP })
    const newest = await say(f.user.id, { authorship: PERSON_MESSAGE_AUTHORSHIP })
    await say(f.other.id, { authorship: PERSON_MESSAGE_AUTHORSHIP })
    const result = await open()
    assert.equal(result.inputSummary, 'People')
    assert.deepEqual(published.map(({ scopes }) => scopes), [[{ kind: 'user', organizationId: f.org.id,
      teamId: f.a.id, userId: f.user.id }]], 'only their own windows hear of it')
    const frame = WsEventSchema.parse({ type: 'event', ts: new Date().toISOString(), ...published[0]!.event })
    assert.deepEqual(frame.event === 'page.open' && frame.data,
      { messageId: newest.id, threadId: f.thread.id, path: '/admin/people' })
  } finally {
    await cleanLocalMemory(prisma, f)
    await prisma.$disconnect()
  }
})
