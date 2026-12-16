import { renderProcedureMarkdown } from '@remember-ninja/learning'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { computeFingerprint, markRecallApplied, recordRecallOutcome, retireMemoryDerivations } from '@nessie/memory'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import { registerAgentMemoryRoutes } from '../src/routes/agent-memories.js'
import { cleanLocalMemory, seedLocalMemory, seedOtherAgentPreferences, type LocalMemoryFixture } from '../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { prepareLocalFixtureActor } from '../../worker/test-harness/local-human-authority.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const fixture = async (body: (f: LocalMemoryFixture, deps: {
  prisma: PrismaClient; pool: Pool; call: (method: 'GET' | 'POST' | 'PUT', suffix: string, payload?: unknown) =>
    Promise<Awaited<ReturnType<ReturnType<typeof Fastify>['inject']>>>;
  assertLockOrder: () => void
  select: (teamId?: string, userId?: string) => void
}) => Promise<void>) => {
  const prisma = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  const statements: string[] = []
  prisma.$on('query', event => { statements.push(event.query) })
  const assertLockOrder = () => {
    const lock = statements.findIndex(sql => sql.includes('pg_advisory_xact_lock'))
    const write = statements.findIndex(sql => /^UPDATE .*"thoughts"/u.test(sql))
    assert.ok(lock >= 0 && write > lock, 'the advisory fence must precede thought updates')
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const f = await seedLocalMemory(prisma)
  const app = Fastify({ logger: false })
  let actor = f.actor()
  registerAgentMemoryRoutes(app, { memories: { client: null, connection: null, pool, prisma },
    isAgentAccessibleToActor: (actor, agentId) => isAgentAccessibleToActor(prisma, actor, agentId),
    requireActorContext: () => actor } as Parameters<typeof registerAgentMemoryRoutes>[1])
  try {
    await body(f, { prisma, pool, assertLockOrder, select: (teamId, userId) => { actor = f.actor(teamId, userId) },
      call: async (method, suffix, payload) => {
        actor = await prepareLocalFixtureActor(prisma, actor)
        statements.length = 0
        return app.inject({ method, url: `/api/v1/agents/${f.agent.id}/memories${suffix}`,
          ...(payload ? { payload } : {}) } as never)
      } })
  } finally {
    await app.close()
    try { await cleanLocalMemory(prisma, f) } finally { await pool.end(); await prisma.$disconnect() }
  }
}

dbTest('explicit local preference review/correction/forget works with Remember disconnected and memory disabled', () => fixture(async (f, d) => {
  const old = await f.save()
  const id = `local.${old.id}`
  const listed = await d.call('GET', '?store=local')
  assert.equal(listed.statusCode, 200, listed.body)
  assert.deepEqual(listed.json().data.records.map((row: { revisionId: string }) => row.revisionId), [id])
  const read = await d.call('GET', `/${id}`)
  assert.equal(read.statusCode, 200, read.body)
  assert.equal(read.json().data.correctionState, 'active')
  const edit = await d.call('POST', `/${id}/revisions`, { markdown: 'At most TWO decisions.', requestId: randomUUID() })
  assert.equal(edit.statusCode, 200, edit.body)
  d.assertLockOrder()
  assert.equal(edit.json().data.state, 'active')
  const nextId = edit.json().data.revisionId as string
  const next = await d.prisma.thought.findUniqueOrThrow({
    where: { id: nextId.slice(6) }, include: { disclosureSources: true },
  })
  assert.equal(next.contentHash, computeFingerprint('At most TWO decisions.'))
  assert.equal(next.channelId, old.channelId)
  assert.equal(next.userId, old.userId)
  assert.equal(next.teamId, old.teamId)
  assert.equal(next.disclosureSources[0]?.sourceAuthorUserId, f.user.id)
  assert.equal((next.metadata as Record<string, unknown>).local_previous_revision_id, old.id)
  assert.ok((await d.prisma.thought.findUniqueOrThrow({ where: { id: old.id } })).deletedAt)
  assert.equal((await d.call('GET', `/${id}`)).statusCode, 404, 'retired revision never reopens as an alias')
  assert.equal((await d.call('POST', `/${id}/revisions`, { markdown: 'overwrite', requestId: randomUUID() })).statusCode, 404)
  assert.equal(await d.prisma.thoughtLink.count({ where: { sourceId: next.id, targetId: old.id, relation: 'supersedes' } }), 1)
  const forget = await d.call('POST', `/${nextId}/forget`)
  assert.equal(forget.statusCode, 200, forget.body)
  assert.equal((await d.call('GET', `/${nextId}`)).statusCode, 404)
  assert.deepEqual((await d.call('GET', '?store=local')).json().data.records, [])
}))

dbTest('a fact saved in a private chat can be reviewed and corrected without retaining its source copy', () => fixture(async (f, d) => {
  const saved = await f.save('Lantern reference KRM-0083')
  await d.prisma.thought.update({ where: { id: saved.id }, data: { ownerType: 'agent', ownerId: f.agent.id,
    audienceType: 'channel', audienceId: f.channel.id, userId: null, memoryCategory: 'fact' } })
  const sourceCopy = await d.prisma.thought.create({ data: { organizationId: f.org.id, teamId: f.a.id,
    ownerType: 'user', ownerId: f.user.id, userId: f.user.id, audienceType: 'user', audienceId: f.user.id,
    content: 'Please remember Lantern reference KRM-0083', contentHash: randomUUID(),
    metadata: { memory_origin: 'user_authored_team_message', source_message_id: f.message.id } } })
  const automaticCopy = await d.prisma.thought.create({ data: { organizationId: f.org.id, teamId: f.a.id,
    ownerType: 'agent', ownerId: f.agent.id, audienceType: 'channel', audienceId: f.channel.id,
    content: 'Consolidated release reference KRM-0083', contentHash: randomUUID(),
    memoryType: 'semantic', memoryCategory: 'fact', metadata: { memory_origin: 'post_run_consolidation',
      source_run_id: f.run.id, source_message_ids: [f.message.id] } } })
  const sibling = await d.prisma.thought.create({ data: { organizationId: f.org.id, teamId: f.a.id,
    ownerType: 'agent', ownerId: f.agent.id, audienceType: 'channel', audienceId: f.channel.id,
    content: 'An independent procedure from the same experience', contentHash: randomUUID(),
    memoryType: 'procedural', memoryCategory: 'fact', metadata: { memory_origin: 'post_run_consolidation',
      source_run_id: f.run.id, source_message_ids: [f.message.id] } } })
  const reader = await d.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id, status: 'completed' } })
  await markRecallApplied({ organizationId: f.org.id, runId: reader.id, thoughtId: saved.id }, d.pool)
  const derivative = await d.prisma.thought.create({ data: { organizationId: f.org.id, teamId: f.a.id,
    ownerType: 'agent', ownerId: f.agent.id, audienceType: 'channel', audienceId: f.channel.id,
    content: 'The recalled reference was KRM-0083', contentHash: randomUUID(), memoryType: 'episodic',
    memoryCategory: 'intent', metadata: { memory_origin: 'post_run_consolidation', source_run_id: reader.id } } })
  const id = `local.${saved.id}`
  const listed = await d.call('GET', '?store=local')
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal(listed.json().data.records[0]?.role, 'knowledge')
  assert.equal((await d.call('GET', `/${id}`)).json().data.canEdit, true)
  const edit = await d.call('POST', `/${id}/revisions`, { markdown: 'Lantern reference KRM-0091', requestId: randomUUID() })
  assert.equal(edit.statusCode, 200, edit.body)
  for (const retiredId of [saved.id, sourceCopy.id, automaticCopy.id, derivative.id]) {
    assert.ok((await d.prisma.thought.findUniqueOrThrow({ where: { id: retiredId } })).deletedAt)
  }
  assert.equal((await d.prisma.thought.findUniqueOrThrow({ where: { id: sibling.id } })).deletedAt, null,
    'an independent procedure is not an automatic copy of the forgotten fact')
  await retireMemoryDerivations(d.pool, saved.id, { organizationId: f.org.id, teamId: f.a.id })
  const retired = await d.prisma.thought.findUniqueOrThrow({ where: { id: saved.id } })
  assert.ok((retired.metadata as { memory_forgotten_run_ids: string[] }).memory_forgotten_run_ids.includes(reader.id),
    'a retry preserves the delayed reader tombstone after its recall ledger is cleared')
  const nextId = edit.json().data.revisionId as string
  assert.equal((await d.call('GET', `/${nextId}`)).json().data.markdown, 'Lantern reference KRM-0091')
  assert.equal((await d.call('POST', `/${nextId}/forget`)).statusCode, 200)
  assert.deepEqual((await d.call('GET', '?store=local')).json().data.records, [])
}))

dbTest('a public-room fact never becomes a personal revision through its known ID', () => fixture(async (f, d) => {
  const saved = await f.save('A room-owned release fact')
  await d.prisma.thought.update({ where: { id: saved.id }, data: { ownerType: 'agent', ownerId: f.agent.id,
    audienceType: 'channel', audienceId: f.channel.id, userId: null, memoryCategory: 'fact' } })
  await d.prisma.channel.update({ where: { id: f.channel.id }, data: { dmKey: null, type: 'standard', visibility: 'public' } })
  assert.deepEqual((await d.call('GET', '?store=local')).json().data.records, [])
  assert.equal((await d.call('GET', `/local.${saved.id}`)).statusCode, 404)
  assert.equal((await d.call('POST', `/local.${saved.id}/forget`)).statusCode, 404)
  assert.equal((await d.prisma.thought.findUniqueOrThrow({ where: { id: saved.id } })).deletedAt, null)
}))

dbTest('both-entitled sibling team, other requester and revoked original source cannot list/read/change local preferences', () => fixture(async (f, d) => {
  const old = await f.save()
  const id = `local.${old.id}`
  for (const [team, user] of [[f.b.id, f.user.id], [f.a.id, f.other.id]]) {
    d.select(team, user)
    const listed = await d.call('GET', '?store=local')
    assert.equal(listed.statusCode, 404, 'canonical Agent access rejects sibling-team and foreign private-home callers')
    assert.equal((await d.call('GET', `/${id}`)).statusCode, 404)
    assert.equal((await d.call('POST', `/${id}/revisions`, { markdown: 'foreign', requestId: randomUUID() })).statusCode, 404)
    assert.equal((await d.call('POST', `/${id}/forget`)).statusCode, 404)
  }
  d.select()
  // The database keeps a shared-agent DM to exactly its person, so empty it the
  // way a room from before that rule could be: leave while it has no key.
  const { dmKey } = await d.prisma.channel.findUniqueOrThrow({ where: { id: f.channel.id }, select: { dmKey: true } })
  await d.prisma.channel.update({ where: { id: f.channel.id }, data: { dmKey: null } })
  await d.prisma.channelMember.deleteMany({ where: { channelId: f.channel.id, userId: f.user.id } })
  await d.prisma.channel.update({ where: { id: f.channel.id }, data: { dmKey } })
  assert.equal((await d.call('GET', `/${id}`)).statusCode, 404)
  assert.equal((await d.call('GET', '?store=local')).statusCode, 404, 'revoked private home also revokes Agent access')
  await d.prisma.channelMember.create({ data: { channelId: f.channel.id, userId: f.user.id } })
  await d.prisma.message.update({ where: { id: f.message.id }, data: { onBehalfOfUserId: f.other.id } })
  assert.equal((await d.call('POST', `/${id}/forget`)).statusCode, 404, 'unknown original authorship does not grant mutation')
  assert.equal((await d.prisma.thought.findUniqueOrThrow({ where: { id: old.id } })).deletedAt, null)
}))

dbTest('linked local alias preserves Remember draft/forget authority and refuses unavailable service', () => fixture(async (f, d) => {
  const old = await f.save('Linked preference', { remember_revision_id: 'remote-revision', remember_record_id: 'remote-record' })
  const id = `local.${old.id}`
  assert.equal((await d.call('GET', `/${id}`)).json().data.correctionState, 'draft')
  const edit = await d.call('POST', `/${id}/revisions`, { markdown: 'correction', requestId: randomUUID() })
  assert.equal(edit.statusCode, 409)
  assert.equal(edit.json().error.code, 'MEMORY_NOT_CONFIGURED')
  assert.equal((await d.call('POST', `/${id}/forget`)).statusCode, 409)
  assert.equal((await d.prisma.thought.findUniqueOrThrow({ where: { id: old.id } })).deletedAt, null)
}))

dbTest('concurrent local corrections have one immutable winner; malformed local IDs are ordinary not found', () => fixture(async (f, d) => {
  const old = await f.save()
  const id = `local.${old.id}`
  const responses = await Promise.all(['first', 'second'].map(markdown => d.call('POST', `/${id}/revisions`, {
    markdown, requestId: randomUUID(),
  })))
  assert.deepEqual(responses.map(response => response.statusCode).sort(), [200, 404])
  assert.equal(await d.prisma.thoughtLink.count({ where: { targetId: old.id, relation: 'supersedes' } }), 1)
  assert.equal((await d.call('GET', `/local.${'-'.repeat(36)}`)).statusCode, 404)
}))

dbTest('untraceable source and another saving agent never become reviewable through a known personal ID', () => fixture(async (f, d) => {
  const thought = await f.save()
  const metadata = thought.metadata as Record<string, string>
  await d.prisma.thought.update({ where: { id: thought.id },
    data: { metadata: { ...metadata, source_run_id: randomUUID() } } })
  assert.equal((await d.call('GET', `/local.${thought.id}`)).statusCode, 404)
  const otherAgent = await d.prisma.agent.create({ data: { name: 'Other agent', organizationId: f.org.id, teamId: f.a.id } })
  const otherRun = await d.prisma.run.create({ data: { agentId: otherAgent.id, threadId: f.thread.id, status: 'completed' } })
  await d.prisma.thought.update({ where: { id: thought.id },
    data: { metadata: { ...metadata, source_run_id: otherRun.id } } })
  assert.deepEqual((await d.call('GET', '?store=local')).json().data.records, [])
  assert.equal((await d.call('POST', `/local.${thought.id}/forget`)).statusCode, 404)
}))

dbTest('saving agent is selected before pagination despite thirty newer personal records from another agent', () => fixture(async (f, d) => {
  const own = []
  for (let index = 0; index < 5; index++) own.push(await f.save(`This agent preference ${index}`))
  const foreign = await seedOtherAgentPreferences(d.prisma, f)
  const list = await d.call('GET', '?store=local')
  assert.equal(list.statusCode, 200, list.body)
  assert.deepEqual(new Set(list.json().data.records.map((row: { revisionId: string }) => row.revisionId)),
    new Set(own.map(row => `local.${row.id}`)))
  assert.equal(list.json().data.nextOffset, null)
  assert.deepEqual((await d.call('GET', '?store=local&query=Other')).json().data.records, [])
  assert.equal((await d.call('GET', `/local.${foreign[0]!.id}`)).statusCode, 404)
}))

dbTest('saved preferences use bounded independent pages and recheck private ownership with a cursor', () => fixture(async (f, d) => {
  for (let index = 0; index < 23; index++) await f.save(`Preference ${index}`)
  const first = await d.call('GET', '?store=local&limit=10')
  assert.equal(first.statusCode, 200, first.body)
  assert.equal(first.json().data.records.length, 10)
  assert.equal(first.json().meta.total, undefined)
  const cursor = encodeURIComponent(first.json().meta.nextCursor)
  const second = await d.call('GET', `?store=local&limit=10&cursor=${cursor}`)
  assert.equal(second.json().data.records.length, 10)
  assert.equal(new Set([...first.json().data.records, ...second.json().data.records]
    .map((row: { revisionId: string }) => row.revisionId)).size, 20)
  const last = await d.call('GET', `?store=local&limit=10&cursor=${encodeURIComponent(second.json().meta.nextCursor)}`)
  assert.equal(last.json().data.records.length, 3)
  assert.equal(last.json().meta.hasMore, false)
  for (const [teamId, userId] of [[f.b.id, f.user.id], [f.a.id, f.other.id]]) {
    d.select(teamId, userId)
    assert.equal((await d.call('GET', `?store=local&limit=10&cursor=${cursor}`)).statusCode, 404)
  }
}))


dbTest('offline write, unknown and unrecorded procedures need trials; a correction cannot inherit a safe-tool shortcut',
  () => fixture(async (f, d) => {
    for (const toolName of ['kb_draft_write', 'unknown_dynamic_tool', 'kb_page_read', '']) {
      const markdown = renderProcedureMarkdown({ applicability: 'Working on a report.', inputs: 'A page.',
        preconditions: 'The page is accessible.', steps: `Use \`${toolName || 'kb_page_read'}({pageId})\`.`,
        'completion-checks': 'Check the result.', recovery: 'Stop on an error.',
        'evidence-and-limitations': 'A fixture; not independently verified.' })
      const saved = await f.save(markdown)
      await d.prisma.thought.update({ where: { id: saved.id }, data: { ownerId: f.agent.id, ownerType: 'agent',
        audienceType: 'channel', audienceId: f.channel.id, memoryType: 'procedural', memoryCategory: 'fact',
        metadata: { kind: 'procedure', memory_origin: 'post_run_consolidation', source_run_id: f.run.id,
          source_message_ids: [f.message.id], learning: { kind: 'procedure', state: 'candidate',
            descriptor: 'Work on a report', applicability: 'Working on a report.', toolNames: toolName ? [toolName] : [],
            evidence: { runIds: [f.run.id], toolCallIds: [] }, supersedes: [], uncertainty: 0.5,
            provenance: 'observed' } } } })
      let id = `learned.${saved.id}`
      if (toolName === 'kb_page_read') {
        assert.equal((await d.call('GET', `/${id}`)).json().data.learning.canSetReliable, true)
        const edited = await d.call('POST', `/${id}/revisions`, {
          markdown: markdown.replace('kb_page_read', 'kb_draft_write'), requestId: randomUUID(),
        })
        assert.equal(edited.statusCode, 200, edited.body)
        id = edited.json().data.revisionId
      }
      const detail = (await d.call('GET', `/${id}`)).json().data
      assert.equal(detail.learning.canSetReliable, false, toolName)
      assert.equal(detail.learning.reliableRefusal, 'requires_trials', toolName)
      assert.equal((await d.call('PUT', `/${id}/reliable`, { reliable: true })).statusCode, 409, toolName)
      assert.equal((await d.call('GET', `/${id}`)).json().data.state, 'candidate', toolName)
      // Negative decisions remain available even when positive promotion is refused.
      assert.equal((await d.call('PUT', `/${id}/reliable`, { reliable: false })).statusCode, 200, toolName)
    }
  }))

dbTest('learned procedures support reliable decisions, immutable correction, replay and complete Forget offline',
  () => fixture(async (f, d) => {
    const markdown = renderProcedureMarkdown({ applicability: 'Reviewing reports.', inputs: 'Current records.',
      preconditions: 'The records are readable.', steps: 'Use `kb_page_read({pageId})` to check the current totals.',
      'completion-checks': 'The totals agree.', recovery: 'Stop on a mismatch.',
      'evidence-and-limitations': 'Observed once; unverified elsewhere.' })
    const saved = await f.save(markdown)
    await d.prisma.thought.update({ where: { id: saved.id }, data: { ownerId: f.agent.id, ownerType: 'agent',
      audienceType: 'channel', audienceId: f.channel.id, memoryType: 'procedural', memoryCategory: 'fact',
      metadata: { kind: 'procedure', memory_origin: 'post_run_consolidation', source_run_id: f.run.id,
        source_message_ids: [f.message.id], learning: { kind: 'procedure',
        state: 'candidate', descriptor: 'Check report totals', applicability: 'Reviewing reports.', toolNames: ['kb_page_read'],
        evidence: { runIds: [f.run.id], toolCallIds: [] }, supersedes: [], uncertainty: 0.5, provenance: 'observed' } } } })
    const derivative = await d.prisma.thought.create({ data: { organizationId: f.org.id, teamId: f.a.id,
      ownerId: f.agent.id, ownerType: 'agent', audienceType: 'channel', audienceId: f.channel.id,
      content: 'The run summarized the same source.', contentHash: randomUUID(), memoryType: 'episodic',
      memoryCategory: 'intent', appliedCount: 3, passedCount: 2, metadata: { kind: 'experience',
        memory_origin: 'post_run_consolidation', source_run_id: f.run.id, source_message_ids: [f.message.id] } } })
    const independent = await d.prisma.thought.create({ data: { organizationId: f.org.id, teamId: f.a.id,
      ownerId: f.agent.id, ownerType: 'agent', audienceType: 'channel', audienceId: f.channel.id,
      content: markdown, contentHash: randomUUID(), memoryType: 'episodic', memoryCategory: 'intent',
      metadata: { kind: 'experience', memory_origin: 'post_run_consolidation', source_run_id: randomUUID(),
        source_message_ids: [randomUUID()] } } })
    const id = `learned.${saved.id}`
    const listed = await d.call('GET', '?store=learned')
    assert.equal(listed.statusCode, 200, listed.body)
    assert.equal(listed.json().data.records[0]?.revisionId, id)
    assert.equal((await d.call('GET', `/${id}`)).json().data.state, 'candidate')
    assert.equal((await d.call('PUT', `/${id}/reliable`, { reliable: true })).statusCode, 200)
    assert.equal((await d.call('GET', `/${id}`)).json().data.state, 'active')
    const applied = await markRecallApplied({ organizationId: f.org.id, runId: f.run.id, thoughtId: saved.id }, d.pool)
    assert.ok(applied)
    const receipt = await d.prisma.thoughtRecall.findUniqueOrThrow({ where: { id: applied.recallId } })
    assert.ok(receipt.appliedAt)
    // Fabricated evidence follows the receipt clock even when the database runs on another host.
    await d.prisma.toolCall.create({ data: { runId: f.run.id, agentId: f.agent.id, toolName: 'kb_page_read',
      inputSummary: '', success: true, startedAt: new Date(receipt.appliedAt.getTime() + 1) } })
    await recordRecallOutcome({ organizationId: f.org.id, outcome: 'pass', source: 'verifier',
      target: { runId: f.run.id } }, d.pool)
    const detail = (await d.call('GET', `/${id}`)).json().data
    assert.equal(detail.learning.passed, 1)
    assert.match(detail.learning.lastSuccessfulRunHref, new RegExp(`/channels/${f.channel.id}/threads/${f.thread.id}/`))
    const requestId = randomUUID()
    const nextText = markdown.replace('current totals', 'current totals twice')
    const edit = await d.call('POST', `/${id}/revisions`, { markdown: nextText, requestId })
    assert.equal(edit.statusCode, 200, edit.body)
    d.assertLockOrder()
    const nextId = edit.json().data.revisionId as string
    assert.notEqual(nextId, id)
    const retiredDerivative = await d.prisma.thought.findUniqueOrThrow({ where: { id: derivative.id } })
    assert.ok(retiredDerivative.deletedAt, 'the same source cannot survive inside an episode')
    assert.deepEqual([retiredDerivative.appliedCount, retiredDerivative.passedCount], [0, 0])
    assert.equal((await d.prisma.thought.findUniqueOrThrow({ where: { id: independent.id } })).deletedAt, null,
      'identical prose with independent evidence is not a derivative')

    assert.equal((await d.call('GET', `/${nextId}`)).json().data.state, 'candidate')
    const replay = await d.call('POST', `/${id}/revisions`, { markdown: nextText, requestId })
    assert.equal(replay.statusCode, 200, replay.body)
    assert.equal(replay.json().data.revisionId, nextId)
    assert.equal((await d.call('GET', `/${id}`)).statusCode, 404)
    assert.equal((await d.call('GET', `/learned.${'-'.repeat(36)}`)).statusCode, 404)
    assert.equal((await d.call('POST', `/${nextId}/forget`)).statusCode, 200)
    assert.equal((await d.call('GET', `/${nextId}`)).statusCode, 404)
    assert.equal(await d.prisma.thoughtRecall.count({ where: { thoughtId: saved.id } }), 0)
    const retired = await d.prisma.thought.findUniqueOrThrow({ where: { id: saved.id } })
    assert.deepEqual([retired.appliedCount, retired.passedCount, retired.failedCount], [0, 0, 0])
  }))

dbTest('team learned details identify the team and reserve review only for practices', () => fixture(async (f, d) => {
  for (const practice of [true, false]) {
    const markdown = renderProcedureMarkdown({ applicability: 'Reviewing reports.', steps: 'Confirm the total.',
      'evidence-and-limitations': practice ? 'Validated once.' : 'Checked twice.' })
    const saved = await f.save(markdown)
    await d.prisma.thought.update({ where: { id: saved.id }, data: { ownerId: f.agent.id, ownerType: 'agent',
      audienceType: 'team', audienceId: f.a.id, memoryType: 'procedural', memoryCategory: 'fact',
      metadata: { kind: 'example', memory_origin: practice ? 'team_practice' : 'post_run_consolidation',
        learning: { kind: 'example', state: 'candidate', descriptor: 'Check report totals',
          applicability: 'Reviewing reports.', toolNames: [], evidence: { runIds: [], toolCallIds: [] },
          supersedes: [], uncertainty: 0.5, provenance: 'observed' } } } })
    const path = `/learned.${saved.id}`
    const detail = (await d.call('GET', path)).json().data
    assert.equal(detail.sources[0].kind, 'team')
    assert.equal(detail.canEdit, !practice)
    const edit = await d.call('POST', path + '/revisions', {
      markdown: markdown.replace('the total', 'every total'), requestId: randomUUID(),
    })
    assert.equal(edit.statusCode, practice ? 403 : 200, edit.body)
  }
}))
