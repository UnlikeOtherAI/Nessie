import assert from 'node:assert/strict'
import { renderProcedureMarkdown } from '@remember-ninja/learning'
import { rememberRequestHash, retireMemoryDerivations, searchThoughtsInScopes } from '@nessie/memory'
import type { DecisionModelClient } from '@nessie/runtime'
import { captureActorAuthorityReference, EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { Pool } from 'pg'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySaveTool, runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { buildRunMemoryConsolidationJobPayload, executeRunMemoryConsolidationJob } from '../../src/run/memory-consolidation.js'
import { admissionFor, admitWaitingMemories } from '../../src/run/memory-admission.js'
import { runDatabaseTest } from './support.js'
import { toolRun } from './memory-tool-fixture.js'
import { withSeed, type Seed } from './memory-gating-fixture.js'

const original = 'A customer got two confirmations from Acme via OrbitBee. See booking INV-2041.'
const applicability = 'When a form submits a transaction.'
const body = (steps: string) => renderProcedureMarkdown({ applicability, steps,
  'evidence-and-limitations': 'Check saved records and confirmations.' })
const initial = { title: 'Check repeat submissions', applicability, examples: [],
  body: body('For bookings, check the confirmations from our calendar supplier.') }
const revised = { title: 'Test retries', applicability, examples: ['Retry while waiting.'],
  body: body('Delay the first response and retry before it arrives. One user action should have one effect.') }
const method = { source: 'method', identifiers: ['OrbitBee', 'Acme'] }
const vector = [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
type Entry = { title: string; applicability: string; examples: string[]; body: string }

const scenario = async (prisma: PrismaClient, pool: Pool, s: Seed) => {
  const channelId = s.financeRoomId
  const { agentId, organizationId, teamId } = s
  await prisma.agent.update({ where: { id: agentId }, data: { memoryEnabled: true } })
  const thread = await prisma.thread.create({ data: { channelId, title: 'Synthetic practice' } })
  const message = await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: s.ceoId,
    content: original, createdAt: new Date(Date.now() - 1000) } })
  const run = await prisma.run.create({ data: { agentId, threadId: thread.id, status: 'completed',
    finishedAt: new Date(), triggerMessageId: message.id } })
  const task = await prisma.task.create({ data: { agentId, organizationId, projectId: s.financeProjectId,
    runId: run.id, title: 'Synthetic case' } })
  const fixture = await toolRun(prisma, pool, s, { agentKind: 'shared', channelId, systemChannelType: null },
    { live: true, userId: s.ceoId, messageId: message.id })
  fixture.run.run = { id: run.id, threadId: thread.id }
  const actor = fixture.context.actorContext
  await prisma.run.update({ where: { id: run.id }, data: {
    authorizationOrigin: captureActorAuthorityReference(actor), authorityCapturePending: false,
  } })
  const payload = buildRunMemoryConsolidationJobPayload({ agentId, runId: run.id, threadId: thread.id, taskId: task.id,
    actorContext: { ...actor, actionContext: { ...actor.actionContext, channelId, agentId, teamId },
      tenant: { ...actor.tenant, channelId, projectId: s.financeProjectId } } } as never)
  const nominate = (entry: Entry = initial, kind = 'example', extra = {}) => {
    const { body: content, ...teamPractice } = entry
    return runMemorySaveTool(fixture.context, { kind, content, teamPractice, ...extra })
  }
  const states: unknown[] = []
  const rewrites: unknown[] = []
  const embeddings: string[] = []
  const reviews = () => prisma.teamPracticeReview.findMany({ where: { runId: run.id }, orderBy: { attempt: 'asc' } })
  const shared = () => prisma.thought.findMany({ where: { organizationId, audienceType: 'team', deletedAt: null } })
  const execute = async (choices: string[], options: {
    automatic?: Entry; about?: string; beforeSave?: () => Promise<unknown>
    revision?: Entry; refuseSource?: boolean; replaces?: string[]
  } = {}) => {
    const decisionClient: DecisionModelClient = { evaluate: async ({ state, questions }) => {
      const practice = questions.practice
      const key = practice ? 'practice' : 'durable'
      if (practice) states.push(state)
      const choice = practice ? choices.shift()! : options.automatic ? 'durable' : 'nothing'
      if (choice === 'outage') throw new Error('Unavailable')
      if (choice === 'timeout') throw new DOMException('Timed out', 'TimeoutError')
      if (choice === 'share') await options.beforeSave?.()
      const probabilities = Object.fromEntries(Object.keys(questions[key]!.criteria)
        .map(option => [option, option === choice ? 1 : 0]))
      if (choice === 'unsure') return { [key]: { type: 'choice', choice: 'share',
        probabilities: { share: 0.55, private: 0.45, revise: 0 } } }
      return { [key]: { type: 'choice', choice, probabilities } }
    } }
    await executeRunMemoryConsolidationJob({ prisma, captureConfig: { pool, decisionClient,
      modelClient: { embeddingModel: 'test', embed: async (text: string) => { embeddings.push(text); return vector },
        embedMany: async (texts: string[]) => { embeddings.push(...texts)
          return texts.map(() => vector) } } as never },
    practiceInference: async (_, data) => {
      if (Object.hasOwn(data as object, 'reason')) { rewrites.push(data); return options.revision ?? revised }
      return options.refuseSource ? { source: 'private' } : method
    },
    candidateExtractor: async () => ({ candidates: options.automatic ? [{
      kind: 'example', subject: 'other', content: options.automatic.body, descriptor: options.automatic.title,
      ...(options.about ? { about: options.about } : {}),
      applicability, procedure: { toolNames: [] }, uncertainty: 0.5, provenance: 'observed',
      sourceMessageIds: [message.id], importance: 0.8, namesPrivate: false, usableInFrontOfOthers: true,
      supersedes: options.replaces ?? [],
    }] : [] }),
    }, payload)
  }
  return { execute, nominate, reviews, shared, states, rewrites, embeddings, run, message }
}

runDatabaseTest('explicit nomination survives a nothing extraction verdict and publishes only the reviewed revision once', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    assert.equal((await f.shared()).length, 0)
    await f.execute(['revise', 'share'])
    await f.execute(['share'])
    assert.deepEqual(f.states, [initial, revised])
    assert.equal(f.rewrites.length, 1)
    assert.match(JSON.stringify(f.rewrites), /OrbitBee/)
    const reviews = await f.reviews()
    assert.deepEqual(reviews.map(r => [r.attempt, r.decision]), [[0, 'revise'], [1, 'share']])
    assert.deepEqual(reviews[0]!.draft, initial)
    assert.equal(reviews[1]!.version, rememberRequestHash(revised))
    const rows = await f.shared()
    assert.equal(rows.length, 1)
    const saved = rows[0]!
    assert.equal(saved.content, revised.body)
    assert.deepEqual([saved.threadId, saved.projectId, saved.channelId], [null, null, null])
    const metadata = saved.metadata as Record<string, unknown>
    assert.deepEqual(metadata.examples, revised.examples)
    assert.equal((metadata.learning as Record<string, unknown>).descriptor, revised.title)
    assert.equal((metadata.learning as Record<string, unknown>).applicability, applicability)
    assert.deepEqual(f.embeddings, [revised.body])
    const admission = admissionFor({ id: saved.id, content: saved.content, audience_type: 'team',
      audience_id: s.teamId, team_id: s.teamId, metadata, approved_version: reviews[1]!.version },
    { teamId: s.teamId, identity: { teamId: 'external', organizationId: 'org' } as never,
      agentId: s.agentId, askerUserId: s.ceoId, runId: f.run.id })
    assert.ok(admission)
    for (const leak of [s.ceoId, s.financeRoomId, f.run.id, f.run.threadId, f.message.id, 'OrbitBee', 'supplier']) {
      assert.equal(JSON.stringify([saved, admission]).includes(leak), false, leak)
    }
    const other = await prisma.thought.findUniqueOrThrow({ where: { id: s.thoughts.otherTeam } })
    await prisma.organizationMember.updateMany({ where: { userId: s.ceoId }, data: { role: 'owner' } })
    const developer = await prisma.agent.create({ data: { name: 'Developer', organizationId: s.organizationId,
      projectId: s.projectId, teamId: s.teamId, memoryEnabled: true } })
    const search = async (selectedTeamId: string) => (await searchThoughtsInScopes({
      query: 'retry', organizationId: s.organizationId, userId: s.ceoId, runningAgentId: developer.id,
      selectedTeamId, channelId: s.devRoomId, audienceTypes: ['team'], audienceIds: [s.teamId],
    }, { pool, modelClient: { embed: async () => vector } as never })).results.map(item => item.id)
    assert.deepEqual(await search(s.teamId), [saved.id])
    assert.deepEqual(await search(other.teamId!), [])
    await prisma.agentBinding.create({ data: { agentId: developer.id, channelId: s.devRoomId } })
    const reader = await toolRun(prisma, pool, { ...s, agentId: developer.id },
      { agentKind: 'shared', channelId: s.devRoomId, systemChannelType: null }, { live: true, userId: s.devId })
    const index = await runMemorySearchTool(reader.context, { query: saved.id })
    assert.ok(index.includes(revised.title) && index.includes(revised.applicability))
    const read = await runMemoryReadTool(reader.context, { id: saved.id })
    assert.equal(JSON.parse(read).content, revised.body)
    for (const leak of [f.run.id, f.message.id, s.financeRoomId, 'OrbitBee', 'supplier']) {
      assert.equal((index + read).includes(leak), false)
    }
    await assert.rejects(f.nominate(initial, 'example', { teamId: other.teamId }))
  })
})

runDatabaseTest('automatic suggestions use the identical review and an older approved draft cannot be replayed', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.execute(['revise', 'share'], { automatic: initial })
    assert.deepEqual(f.states, [initial, revised])
    const [saved] = await f.shared()
    assert.equal(saved?.content, revised.body)
    await f.execute(['share'], { automatic: { ...initial, title: 'Different version' } })
    const repeat = await scenario(prisma, pool, s)
    await repeat.nominate()
    await repeat.execute(['share'])
    assert.deepEqual(repeat.states, [])
    assert.deepEqual(await f.shared(), [saved])
    assert.deepEqual(f.embeddings, [revised.body])
  })
})

for (const choice of ['private', 'malformed', 'unsure', 'outage', 'timeout', 'revise']) {
  runDatabaseTest('second decision fails closed across retries: ' + choice, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      await f.execute(['revise', choice])
      await f.execute(['share'])
      assert.equal(f.rewrites.length, 1)
      assert.deepEqual((await f.reviews()).map(row => row.decision), ['revise', 'private'])
      assert.deepEqual(await f.shared(), [])
      assert.deepEqual(f.embeddings, [])
    })
  })
}

runDatabaseTest('source rules, names in any field, injected metadata and preferences stop before Jev', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    for (const entry of [{ ...initial, title: 'OrbitBee bookings' }, { ...initial, examples: ['Email me@example.test'] },
      { ...initial, applicability: 'For Acme only' }, { ...initial, title: 'Volat +420 123 456 789' },
      { ...initial, body: body('Visit https://example.test') }, { ...initial, title: 'My personal preference' }]) {
      const f = await scenario(prisma, pool, s)
      await assert.rejects(f.nominate(entry, 'preference'))
      await assert.rejects(f.nominate({ ...entry, tags: ['Acme'] } as Entry))
      await f.nominate(entry)
      await f.execute(['share'], { refuseSource: entry.title === 'My personal preference' })
      assert.deepEqual(f.states, [])
      assert.deepEqual(f.embeddings, [])
      assert.deepEqual(await f.shared(), [])
    }
  })
})

for (const change of ['revoked', 'forgotten', 'disabled', 'swapped']) {
  runDatabaseTest('no publication if source or draft changes during review: ' + change, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const f = await scenario(prisma, pool, s)
      await f.nominate()
      await f.execute(['share'], { beforeSave: async () => {
        if (change === 'revoked') return prisma.channelMember.deleteMany({ where: { channelId: s.financeRoomId, userId: s.ceoId } })
        if (change === 'forgotten') return prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: new Date() } })
        if (change === 'disabled') return prisma.agent.update({ where: { id: s.agentId }, data: { memoryEnabled: false } })
        return prisma.teamPracticeReview.updateMany({ where: { runId: f.run.id }, data: { draft: revised } })
      } })
      assert.equal(f.states.length, 1)
      assert.deepEqual(f.embeddings, [])
      assert.deepEqual(await f.shared(), [])
    })
  })
}

runDatabaseTest('only a newly approved correction replaces the exact live version recalled in this run', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate(revised)
    await f.execute(['share'])
    const [first] = await f.shared()
    assert.ok(first)
    const correct = async (title: string, choice: string) => {
      const revision = await scenario(prisma, pool, s)
      await prisma.thoughtRecall.create({ data: { thoughtId: first.id, requesterUserId: s.ceoId,
        channelId: s.financeRoomId, runId: revision.run.id, queryText: 'retry', rankPosition: 1, wasReferenced: true } })
      await revision.nominate({ ...revised, title, replaces: first.id } as Entry)
      await revision.execute([choice])
      return revision
    }
    const refused = await correct('Check the second submission', 'private')
    assert.deepEqual(refused.embeddings, [])
    assert.deepEqual(await f.shared(), [first])
    const replacement = await correct('Check repeated form submissions', 'share')
    assert.deepEqual(replacement.embeddings, [revised.body])
    const [current] = await f.shared()
    assert.ok(current && first.id !== current.id)
    const stale = await correct('Another revision', 'share')
    assert.deepEqual(stale.embeddings, [])
    await f.execute(['share'])
    assert.deepEqual(await f.shared(), [current])
  })
})

runDatabaseTest('a rewrite with identifying metadata cannot reach final review or be resubmitted', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    const revision = { ...revised, examples: ['Potvrzení od OrbitBee'] }
    await f.nominate()
    await f.execute(['revise', 'share'], { revision })
    assert.deepEqual(f.states, [initial])
    assert.deepEqual((await f.reviews()).map(row => row.decision), ['revise', 'private'])
    const retry = await scenario(prisma, pool, s)
    await retry.nominate(revision)
    await retry.execute(['share'])
    assert.deepEqual(await retry.reviews(), [])
    assert.deepEqual([...f.embeddings, ...retry.embeddings], [])
    assert.deepEqual(await retry.shared(), [])
  })
})

runDatabaseTest('concurrent deliveries claim one review, admission uses its receipt and forgetting retires the derivative', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate(revised)
    await Promise.all([f.execute(['share']), f.execute(['share'])])
    assert.deepEqual(f.states, [revised])
    assert.deepEqual(f.embeddings, [revised.body])
    const [saved] = await f.shared()
    assert.ok(saved)
    const metadata = { ...saved.metadata as object, remember_admission: 'pending', remember_agent_id: s.agentId }
    await prisma.thought.update({ where: { id: saved.id }, data: { metadata } })
    const calls: unknown[] = []
    const service = { client: { fence: async () => undefined,
      human: async (_op: string, input: unknown) => { calls.push(input); return {} } } }
    const admit = (askerUserId: string) => admitWaitingMemories(service as never, pool, {
      agentId: s.agentId, teamId: s.teamId, askerUserId, person: {} as never, runId: f.run.id,
      identity: { teamId: 'external', organizationId: 'org' } as never,
    })
    assert.equal((await admit(s.cfoId)).admitted, 0)
    assert.equal((await admit(s.ceoId)).admitted, 1)
    assert.equal(calls.length, 1)
    assert.equal(JSON.stringify(calls).includes(f.run.id), false)
    await prisma.thought.update({ where: { id: saved.id }, data: { metadata, content: initial.body } })
    assert.equal((await admit(s.ceoId)).skipped, 1)
    assert.equal(calls.length, 1)
    const root = await prisma.thought.create({ data: {
      content: original, contentHash: 'synthetic-source', ownerType: 'user', ownerId: s.ceoId, organizationId: s.organizationId,
      audienceType: 'channel', audienceId: s.financeRoomId, teamId: s.teamId, visibility: 'channel',
      metadata: { source_message_id: f.message.id }, deletedAt: new Date(),
    } })
    await retireMemoryDerivations(pool, root.id)
    await f.execute(['share'])
    assert.deepEqual(await f.shared(), [])
  })
})

runDatabaseTest('an identifying automatic label stays out of review even when every proposed field is generic', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.execute(['share'], { automatic: initial, about: 'OrbitBee' })
    assert.deepEqual(f.states, [])
    assert.deepEqual(f.embeddings, [])
    assert.deepEqual(await f.shared(), [])
    assert.equal((await f.reviews())[0]?.decision, 'private')
    await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'private', ownerUserId: s.ceoId } })
    await assert.rejects(f.nominate(revised))
  })
})
