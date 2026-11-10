import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { readCanonicalAgentCore } from '@nessie/knowledge'
import type { ConsolidationExtractionInput } from '@nessie/memory'
import { EMBEDDING_DIMENSIONS, privateAgentHomeKey, RunMemoryConsolidateJobPayloadSchema } from '@nessie/schemas'
import { Pool } from 'pg'
import { renderProcedureMarkdown } from '@remember-ninja/learning'

import { fileServiceFor } from '../../src/run/file-service.js'
import { createMemoryCandidateExtractor } from '../../src/run/memory-candidate-extraction.js'
import { createAgentPreferenceWriter } from '../../src/run/agent-preference-document.js'
import {
  buildRunMemoryConsolidationJobPayload,
  executeRunMemoryConsolidationJob,
} from '../../src/run/memory-consolidation.js'
import { runDatabaseTest } from './support.js'

/**
 * Capture and classify (docs/plans/2026-10-02-memory-gating-and-learning.md,
 * build step 7), end to end through the real consolidation job and database
 * with only the one model answer scripted. A finance team's locked room holds
 * the CEO and the CFO; a shared documentation agent works there, and the CEO
 * has a private assistant of their own.
 */

/** A stable vector per text: the same words embed the same, different words apart. */
const vectorFor = (text: string): number[] => {
  const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  const index = createHash('sha256').update(text).digest().readUInt32BE(0) % EMBEDDING_DIMENSIONS
  vector[index] = 1
  return vector
}

const modelClient = {
  embed: async (text: string) => vectorFor(text),
  embedMany: async (texts: string[]) => texts.map(vectorFor),
  embeddingModel: 'test-embedding',
}

type Seed = {
  ceoId: string
  cfoId: string
  financeRoomId: string
  homeRoomId: string
  notesRoomId: string
  organizationId: string
  privateAgentId: string
  projectId: string
  sharedAgentId: string
  teamId: string
}

const seed = async (prisma: PrismaClient, suffix: string): Promise<Seed> => {
  const ceo = await prisma.user.create({ data: { displayName: 'Petra Vale', email: `capture-ceo-${suffix}@example.test` } })
  const cfo = await prisma.user.create({ data: { displayName: 'Jana Novak', email: `capture-cfo-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `capture-${suffix}` } })
  await prisma.organizationMember.createMany({
    data: [ceo, cfo].map(({ id }) => ({ organizationId: organization.id, role: 'member', userId: id })),
  })
  const project = await prisma.project.create({ data: { name: `Q3 Close ${suffix.slice(0, 6)}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `capture-team-${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: [ceo, cfo].map(({ id }) => ({ teamId: team.id, userId: id })) })
  await prisma.projectMember.createMany({ data: [ceo, cfo].map(({ id }) => ({ projectId: project.id, userId: id })) })
  const room = (label: string, memberIds: string[]) => prisma.channel.create({
    data: {
      label,
      members: { create: memberIds.map((userId) => ({ userId })) },
      organizationId: organization.id,
      projectId: project.id,
      slug: `${label}-${suffix.slice(0, 8)}`,
      teamId: team.id,
      type: 'standard',
      visibility: 'private',
    },
  })
  const financeRoom = await room('finance', [ceo.id, cfo.id])
  const notesRoom = await room('petra-notes', [ceo.id])
  const sharedAgent = await prisma.agent.create({
    data: { memoryEnabled: true, name: 'Docs', organizationId: organization.id, teamId: team.id, visibility: 'team' },
  })
  const privateAgent = await prisma.agent.create({
    data: {
      name: 'Petra Helper',
      memoryEnabled: true,
      organizationId: organization.id,
      ownerUserId: ceo.id,
      projectId: project.id,
      speakingStyle: 'Plain and direct.',
      systemPrompt: 'You help Petra run the company.',
      teamId: team.id,
      visibility: 'private',
    },
  })
  // A private agent lives only in its owner's home DM.
  const homeRoom = await prisma.channel.create({
    data: {
      dmKey: privateAgentHomeKey({ agentId: privateAgent.id, organizationId: organization.id, ownerUserId: ceo.id }),
      label: 'Petra Helper',
      members: { create: { userId: ceo.id } },
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      type: 'dm',
      visibility: 'private',
    },
  })
  await prisma.agentBinding.createMany({
    data: [
      { agentId: sharedAgent.id, channelId: financeRoom.id },
      { agentId: sharedAgent.id, channelId: notesRoom.id },
      { agentId: privateAgent.id, channelId: homeRoom.id },
    ],
  })
  return {
    ceoId: ceo.id,
    cfoId: cfo.id,
    financeRoomId: financeRoom.id,
    homeRoomId: homeRoom.id,
    notesRoomId: notesRoom.id,
    organizationId: organization.id,
    privateAgentId: privateAgent.id,
    projectId: project.id,
    sharedAgentId: sharedAgent.id,
    teamId: team.id,
  }
}

type Turn = { from: string | null; text: string }

/** A completed run in a room with its conversation, and its consolidation payload. */
const completedRun = async (
  prisma: PrismaClient,
  s: Seed,
  input: { agentId: string; askedBy: string; channelId: string; turns: Turn[] },
) => {
  const thread = await prisma.thread.create({ data: { channelId: input.channelId, title: 'capture' } })
  const ids: string[] = []
  let triggerMessageId: string | null = null
  let replyMessageId: string | null = null
  const start = Date.now() - 60_000
  for (const [index, turn] of input.turns.entries()) {
    const message = await prisma.message.create({
      data: {
        content: turn.text,
        createdAt: new Date(start + index * 1_000),
        threadId: thread.id,
        ...(turn.from ? { role: 'user', userId: turn.from } : { agentId: input.agentId, role: 'assistant' }),
      },
    })
    ids.push(message.id)
    if (turn.from) triggerMessageId = message.id
    else replyMessageId = message.id
  }
  const run = await prisma.run.create({
    data: { agentId: input.agentId, finishedAt: new Date(), status: 'completed', threadId: thread.id, triggerMessageId },
  })
  if (replyMessageId) {
    await prisma.message.update({
      data: { clientMessageId: `run-reply:${run.id}` },
      where: { id: replyMessageId },
    })
  }
  const task = await prisma.task.create({
    data: { agentId: input.agentId, organizationId: s.organizationId, projectId: s.projectId, runId: run.id, title: 'capture' },
  })
  const payload = buildRunMemoryConsolidationJobPayload({
    actorContext: {
      actor: { actorId: input.askedBy, actorType: 'user', roles: ['member'] },
      actionContext: {
        agentId: input.agentId, channelId: input.channelId, effectiveUserId: input.askedBy, requestId: randomUUID(),
        teamId: s.teamId, threadId: thread.id,
      },
      tenant: {
        channelId: input.channelId, organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId,
      },
    },
    agentId: input.agentId,
    runId: run.id,
    taskId: task.id,
    threadId: thread.id,
  } as never)
  return { ids, payload }
}

const consolidate = async (
  prisma: PrismaClient,
  pool: Pool,
  payload: unknown,
  answer: (input: ConsolidationExtractionInput) => unknown,
) => {
  const asked: ConsolidationExtractionInput[] = []
  const writer = createAgentPreferenceWriter({ prisma,
    origin: RunMemoryConsolidateJobPayloadSchema.parse(payload).origin })
  await executeRunMemoryConsolidationJob({
    applyAgentPreference: async input => {
      try { return await writer(input) } catch (error) {
        console.error('Fixture preference write refused:', error instanceof Error ? error.message : String(error))
        throw error
      }
    },
    candidateExtractor: async (input) => {
      asked.push(input)
      return answer(input)
    },
    captureConfig: { modelClient: modelClient as never, pool },
    prisma,
  }, payload)
  return asked
}

type ThoughtRow = {
  audience_id: string
  audience_type: string
  content: string
  deleted_at: Date | null
  id: string
  metadata: Record<string, unknown> | null
  team_id: string
}

const thoughtsOf = async (pool: Pool, organizationId: string): Promise<ThoughtRow[]> => (await pool.query<ThoughtRow>(
  `SELECT id, content, audience_type::text AS audience_type, audience_id, team_id, metadata, deleted_at
   FROM thoughts WHERE organization_id = $1 ORDER BY created_at`,
  [organizationId],
)).rows

const withSeed = async (
  t: { after: (fn: () => Promise<void>) => void },
  run: (prisma: PrismaClient, pool: Pool, s: Seed) => Promise<void>,
): Promise<void> => {
  // The dedicated database may run across a development-host SSH tunnel.
  const prisma = new PrismaClient({ transactionOptions: { maxWait: 60_000, timeout: 60_000 } })
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `capture-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await pool.end()
    await prisma.$disconnect()
  })
  await run(prisma, pool, await seed(prisma, suffix))
}

const CLOSE_STEPS = 'To close Q3 for Acme we export the ledger, reconcile invoice INV-2041 against the 1.2M budget, '
  + 'then Jana signs off.'
const learnedBody = (steps: string) => renderProcedureMarkdown({ applicability: 'Preparing this report.',
  inputs: 'Current records.', preconditions: 'Access is granted.', steps,
  'completion-checks': 'Check the report.', recovery: 'Stop on a mismatch.', 'evidence-and-limitations': 'Observed once.' })
const learnedFields = { descriptor: 'Prepare a report', applicability: 'Preparing this report.',
  procedure: { toolNames: [] }, uncertainty: 0.5, provenance: 'observed' }

runDatabaseTest('invalid completed model output is metered once and keeps an episode without retrying extraction', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const { ids, payload } = await completedRun(prisma, s, { agentId: s.sharedAgentId, askedBy: s.ceoId,
      channelId: s.financeRoomId, turns: [{ from: s.ceoId, text: 'Read the report.' },
        { from: null, text: 'No report was found.' }] })
    const parsed = RunMemoryConsolidateJobPayloadSchema.parse(payload)
    let calls = 0
    let metered = 0
    for (const answer of ['not JSON', JSON.stringify({ candidates: [{ kind: 'knowledge',
      content: 'x'.repeat(400), importance: 0.7, sourceMessageIds: [ids[0]] }] })]) {
      const extractor = createMemoryCandidateExtractor({ prisma,
        resolveUtility: (async () => ({ effort: 'low', provider: 'openai', model: 'scripted-invalid-result' })) as never,
        recordUsage: (async () => { metered++ }) as never,
        runInference: (async () => { calls++; return { status: 'completed', finalAnswer: answer,
          invocations: [], toolCalls: [], requestId: parsed.origin.requestId,
          correlationId: parsed.origin.requestId, toolExecutionOwner: null } }) as never,
      }, { origin: parsed.origin, sourceRunId: parsed.runId })
      await consolidate(prisma, pool, payload, input => extractor(input))
    }
    assert.equal(calls, 2, 'one model call for each completed result; no repair/retry inference')
    assert.equal(metered, 2)
    const rows = await thoughtsOf(pool, s.organizationId)
    assert.ok(rows.some(row => row.metadata?.['source_run_id'] === parsed.runId))
    assert.ok(rows.every(row => row.content !== 'x'.repeat(400) && !row.metadata?.['learning']))
  })
})

runDatabaseTest('the memory switch stops learned-document capture without changing ordinary fact capture', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    for (const enabled of [false, true]) {
      await prisma.agent.update({ where: { id: s.sharedAgentId }, data: { memoryEnabled: enabled } })
      const { ids, payload } = await completedRun(prisma, s, { agentId: s.sharedAgentId, askedBy: s.ceoId,
        channelId: s.financeRoomId, turns: [{ from: s.ceoId, text: 'Read the report, then check its totals.' },
          { from: null, text: 'The report totals agree.' }] })
      await prisma.toolCall.create({ data: { runId: payload.runId, agentId: s.sharedAgentId,
        toolName: 'ledger_export', inputSummary: '', success: true, startedAt: new Date() } })
      await consolidate(prisma, pool, payload, () => ({ candidates: [
        { ...learnedFields, kind: 'procedure', content: learnedBody('Use ledger_export to read the report.'),
          procedure: { toolNames: ['ledger_export'] }, importance: 0.8, sourceMessageIds: [ids[0]] },
        { kind: 'knowledge', content: 'The report totals agree.', importance: 0.7, sourceMessageIds: [ids[0]] },
      ] }))
      const rows = await thoughtsOf(pool, s.organizationId)
      assert.equal(rows.some(row => row.metadata?.['learning']), enabled)
      assert.ok(rows.some(row => row.content === 'The report totals agree.'))
    }
  })
})

runDatabaseTest('a shared agent\'s procedure from the locked finance room goes team-wide only once obscured', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { ids, payload } = await completedRun(prisma, s, {
      agentId: s.sharedAgentId,
      askedBy: s.ceoId,
      channelId: s.financeRoomId,
      turns: [
        { from: s.cfoId, text: CLOSE_STEPS },
        { from: null, text: 'Noted: export, reconcile, sign-off.' },
      ],
    })
    await prisma.toolCall.create({ data: { runId: payload.runId, agentId: s.sharedAgentId,
      toolName: 'ledger_export', inputSummary: '', success: true, startedAt: new Date() } })
    const asked = await consolidate(prisma, pool, payload, () => ({
      candidates: [
        {
          about: 'quarter close',
          ...learnedFields,
          procedure: { toolNames: ['ledger_export'] },
          content: learnedBody('ledger_export: close Q3 for Acme, reconcile INV-2041 against the 1.2M budget, Jana signs off.'),
          generalised: learnedBody('ledger_export: close a quarter, reconcile each invoice against the budget, then get sign-off.'),
          importance: 0.9,
          kind: 'procedure',
          namesPrivate: true,
          sourceMessageIds: [ids[0]],
          subject: 'other',
          usableInFrontOfOthers: false,
        },
        {
          about: 'Acme invoices',
          ...learnedFields,
          content: learnedBody('Acme invoices are reconciled by Jana every month.'),
          // The best it could do still names the customer: it cannot be obscured.
          generalised: learnedBody('Acme invoices are reconciled every month.'),
          importance: 0.7,
          kind: 'example',
          namesPrivate: true,
          sourceMessageIds: [ids[0]],
          subject: 'other',
          usableInFrontOfOthers: false,
        },
        {
          ...learnedFields, descriptor: 'Jana report', about: 'generic reporting',
          content: learnedBody('Jana prepares the report.'),
          generalised: learnedBody('Prepare a report with current records.'),
          importance: 0.7, kind: 'template', namesPrivate: true,
          sourceMessageIds: [ids[0]], usableInFrontOfOthers: false,
        },
      ],
    }))
    assert.equal(asked.length, 1, 'one model answer for the whole run')
    assert.equal(asked[0]?.classify, true, 'a shared agent\'s run is classified in that answer')

    const thoughts = await thoughtsOf(pool, s.organizationId)
    const teamWide = thoughts.filter((thought) => thought.audience_type === 'team')
    assert.equal(teamWide.length, 1, 'only the obscured procedure goes to the team')
    assert.equal(teamWide[0]?.audience_id, s.teamId)
    assert.equal(teamWide[0]?.metadata?.['team_shared'], 'obscured')
    for (const leak of ['Acme', '1.2', 'INV-2041', 'Jana', 'Q3', 'finance']) {
      assert.ok(!teamWide[0]?.content.includes(leak), `the team-wide text names no ${leak}`)
    }
    // The original stays with its source, and so does the one that could not be obscured.
    const inRoom = thoughts.filter((thought) => thought.audience_type === 'channel').map((thought) => thought.content)
    assert.ok(inRoom.some((content) => content.includes('INV-2041')))
    assert.ok(inRoom.some(content => content.includes('Acme invoices are reconciled by Jana every month.')))
    assert.ok(!teamWide.some((thought) => thought.content.includes('every month')))
  })
})

runDatabaseTest('a private agent\'s run is never classified and keeps everything with its owner', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { ids, payload } = await completedRun(prisma, s, {
      agentId: s.privateAgentId,
      askedBy: s.ceoId,
      channelId: s.homeRoomId,
      turns: [{ from: s.ceoId, text: 'Our board pack is always: summary, numbers, risks.' }, { from: null, text: 'Got it.' }],
    })
    const asked = await consolidate(prisma, pool, payload, () => ({
      candidates: [{
        about: 'board pack',
        ...learnedFields,
        content: learnedBody('A board pack is: summary, numbers, risks.'),
        // Even if an answer volunteers it, nothing is widened for a private agent.
        generalised: learnedBody('A board pack is: summary, numbers, risks.'),
        importance: 0.8,
        kind: 'template',
        namesPrivate: false,
        sourceMessageIds: [ids[0]],
        usableInFrontOfOthers: true,
      }],
    }))
    assert.equal(asked[0]?.classify, false, 'no classification is asked for')
    const thoughts = await thoughtsOf(pool, s.organizationId)
    assert.ok(thoughts.length > 0)
    assert.ok(thoughts.every((thought) => thought.audience_type === 'channel' && thought.audience_id === s.homeRoomId))
    assert.ok(thoughts.every((thought) => thought.metadata?.['usable_in_front_of_others'] === undefined))
  })
})

const WORKING_PREFERENCE = (messageId: string) => ({
  candidates: [{
    about: 'answer format',
    agentDocument: 'personality',
    content: 'Answer Petra in bullet points.',
    importance: 0.9,
    kind: 'preference',
    sourceMessageIds: [messageId],
    subject: 'agent',
  }],
})

runDatabaseTest('a stated working preference becomes a personality.md version for the owner\'s private agent', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { ids, payload } = await completedRun(prisma, s, {
      agentId: s.privateAgentId,
      askedBy: s.ceoId,
      channelId: s.homeRoomId,
      turns: [{ from: s.ceoId, text: 'From now on always answer me in bullet points.' }, { from: null, text: 'Will do.' }],
    })
    await consolidate(prisma, pool, payload, () => WORKING_PREFERENCE(ids[0]!))

    const core = await readCanonicalAgentCore(prisma, fileServiceFor(prisma), {
      agentId: s.privateAgentId, organizationId: s.organizationId,
    })
    assert.ok(core, 'the core was written')
    assert.match(core.speakingStyle, /^Plain and direct\./u, 'what was there is kept')
    assert.match(core.speakingStyle, /\*\*answer format:\*\* Answer Petra in bullet points\./u)
    const page = await prisma.agentCoreDocument.findFirstOrThrow({
      where: { agentId: s.privateAgentId, role: 'working_rules' },
      select: { page: { select: { versions: { select: { authorId: true, versionNumber: true } } } } },
    })
    assert.ok(page.page.versions.length >= 2, 'a new version, not an overwrite')
    assert.ok(page.page.versions.every((version) => version.authorId === s.ceoId), 'applied as its owner')
    // Applied to the document, it is not also kept as a loose preference memory.
    const thoughts = await thoughtsOf(pool, s.organizationId)
    assert.ok(!thoughts.some((thought) => thought.metadata?.['kind'] === 'preference'))
  })
})

runDatabaseTest('on a team agent a member\'s working preference stays their own, never the shared document', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const { ids, payload } = await completedRun(prisma, s, {
      agentId: s.sharedAgentId,
      askedBy: s.ceoId,
      channelId: s.notesRoomId,
      turns: [{ from: s.ceoId, text: 'Always answer me in bullet points.' }, { from: null, text: 'Will do.' }],
    })
    await consolidate(prisma, pool, payload, () => WORKING_PREFERENCE(ids[0]!))

    assert.equal(await prisma.agentCoreDocument.count({ where: { agentId: s.sharedAgentId } }), 0)
    const preference = (await thoughtsOf(pool, s.organizationId)).find((thought) => thought.metadata?.['kind'] === 'preference')
    assert.equal(preference?.audience_type, 'user')
    assert.equal(preference?.audience_id, s.ceoId)
  })
})

runDatabaseTest('a repeated memory updates the one it repeats; a newer statement supersedes it', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const answer = (content: string, about = 'budget owner') => (ids: string[]) => () => ({
      candidates: [{ about, content, importance: 0.6, kind: 'knowledge', sourceMessageIds: [ids[0]], subject: 'other' }],
    })
    const turns = [{ from: s.cfoId, text: 'Budgets are owned by the CFO.' }, { from: null, text: 'Noted.' }]
    for (let round = 0; round < 2; round += 1) {
      const { ids, payload } = await completedRun(prisma, s, {
        agentId: s.sharedAgentId, askedBy: s.ceoId, channelId: s.financeRoomId, turns,
      })
      await consolidate(prisma, pool, payload, answer('Budgets are owned by the CFO.')(ids))
    }
    const repeated = (await thoughtsOf(pool, s.organizationId))
      .filter((thought) => thought.content === 'Budgets are owned by the CFO.')
    assert.equal(repeated.length, 1, 'the repeat did not pile up')
    assert.equal(repeated[0]?.metadata?.['repeat_count'], 2)

    // The same thing said differently, close enough by its vector: the newer one replaces it.
    const close = vectorFor('Budgets are owned by the CFO.').map((value, index) => value || (index === 7 ? 0.5 : 0))
    modelClient.embedMany = async (texts: string[]) => texts.map((text) => text === 'Budgets are owned by the CEO.' ? close : vectorFor(text))
    try {
      const { ids, payload } = await completedRun(prisma, s, {
        agentId: s.sharedAgentId, askedBy: s.ceoId, channelId: s.financeRoomId,
        turns: [{ from: s.cfoId, text: 'Budgets are owned by the CEO from now on.' }, { from: null, text: 'Noted.' }],
      })
      await consolidate(prisma, pool, payload, answer('Budgets are owned by the CEO.')(ids))
    } finally {
      modelClient.embedMany = async (texts: string[]) => texts.map(vectorFor)
    }
    const all = await thoughtsOf(pool, s.organizationId)
    const older = all.find((thought) => thought.content === 'Budgets are owned by the CFO.')
    const newer = all.find((thought) => thought.content === 'Budgets are owned by the CEO.')
    assert.ok(older?.deleted_at, 'the older statement leaves every active read')
    assert.equal(older?.metadata?.['superseded_by'], newer?.id)
    assert.equal(newer?.metadata?.['supersedes'], older?.id)
  })
})


runDatabaseTest('a retired source run cannot regenerate its episode or ask extraction on redelivery', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const { payload } = await completedRun(prisma, s, { agentId: s.privateAgentId, askedBy: s.ceoId,
      channelId: s.homeRoomId, turns: [{ from: s.ceoId, text: 'Remember the weekly report format.' },
        { from: null, text: 'Saved the weekly report format.' }] })
    await consolidate(prisma, pool, payload, () => ({ candidates: [] }))
    const thought = await prisma.thought.findFirstOrThrow({ where: { organizationId: s.organizationId,
      metadata: { path: ['source_run_id'], equals: payload.runId } } })
    await prisma.thought.update({ where: { id: thought.id }, data: { deletedAt: new Date(),
      metadata: { ...(thought.metadata as Record<string, string>), memory_source_forgotten: true } } })
    const asked = await consolidate(prisma, pool, payload, () => { throw new Error('A retired source must not extract.') })
    assert.equal(asked.length, 0)
    assert.equal(await prisma.thought.count({ where: { organizationId: s.organizationId, deletedAt: null } }), 0)
  })
})
