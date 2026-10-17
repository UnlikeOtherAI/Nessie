import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyInstance } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { createRememberClient, type RememberFetch } from '@nessie/memory'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext, type RunExecuteJobPayload } from '@nessie/schemas'
import type { UoaDelegatedIdentityService } from '@nessie/runtime'

import { recallMemories } from '../../worker/src/run/execute/memory.js'
import type { RecallDeps } from '../../worker/src/run/execute/learned-recall.js'
import { createLearnedMemoryService, runMemoryPerson } from '../../worker/src/run/learned-memory.js'
import { admitWaitingMemories } from '../../worker/src/run/memory-admission.js'
import { registerAgentMemoryRoutes } from '../src/routes/agent-memories.js'
import { createMemoryEntitlementFixture, memoryRouteAuthority, memoryRunActorContext,
  fileMemoryFixtureThought, memoryRunContext, memorySessionContext, memoryUoaIdentity, sharedMemoryCohort }
  from './agent-memory-uoa-fixture.js'
import { createRememberStub, rememberKeyResolver, revisionOf, testRememberConnection } from './remember-stub.js'

/**
 * Forget reaches the agent's own recall (docs/standards/agent-memories.md →
 * "What a person can do"). What an agent learns is filed as a Nessie thought
 * and admitted to the memory service as a record named by it; forgetting the
 * record in the Memories view must also take that thought out of the one
 * recall entry point, for everyone it was kept for — under the existing
 * authority, inside the team, and so that a failed half is finished by
 * pressing Forget again.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const EXT_ORG = `uoa-org-${randomUUID()}`
const subjectOf = (userId: string) => `uoa-sub-${userId}`
/** Every thought and every question share one embedding: the thought search finds what the room may read. */
const matching = (): number[] => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
const QUESTION = 'the release checklist'

const seed = async (prisma: PrismaClient) => {
  const organizationId = randomUUID()
  // Ana owns the agent and asked in the room; Ben is in the room and may not change the agent.
  const ana = randomUUID()
  const ben = randomUUID()
  await prisma.organization.create({ data: { id: organizationId, name: null, externalOrgId: EXT_ORG } })
  for (const userId of [ana, ben]) {
    const uoaSub = subjectOf(userId)
    await prisma.user.create({ data: { id: userId, uoaSub } })
    await prisma.organizationPrincipal.create({ data: { organizationId, userId, uoaSub } })
  }
  const makeTeam = async (name: string) => {
    const externalTeamId = `uoa-team-${randomUUID()}`
    const anchor = await prisma.project.create({ data: { name: null, organizationId } })
    const team = await prisma.team.create({
      data: { externalOrgId: EXT_ORG, externalTeamId, name: null, projectId: anchor.id },
    })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
    const project = await prisma.project.create({ data: { name: `${name} work`, organizationId, teamId: team.id } })
    await prisma.projectMember.createMany({ data: [ana, ben].map((userId) => ({ projectId: project.id, userId })) })
    const room = await prisma.channel.create({
      data: {
        label: `${name.toLowerCase().replace(/\s+/g, '-')}-developers`,
        members: { create: [ana, ben].map((userId) => ({ userId })) },
        organizationId,
        projectId: project.id,
        slug: `developers-${team.id}`,
        teamId: team.id,
        type: 'standard',
        visibility: 'public',
      },
    })
    return { externalTeamId, project, room, team }
  }
  const a = await makeTeam('Team A')
  const b = await makeTeam('Team B')
  const uoa = createMemoryEntitlementFixture(EXT_ORG, [a.externalTeamId, b.externalTeamId])
  await prisma.productAccountLink.createMany({
    data: [ana, ben].map((userId) => ({
      activeOrgId: EXT_ORG,
      activeTeamId: a.externalTeamId,
      organizationId,
      productSlug: 'nessie',
      status: 'linked' as const,
      uoaSub: subjectOf(userId),
      uoaTokenVersion: 3,
      userId,
    })),
  })
  const agent = await prisma.agent.create({
    data: { memoryEnabled: true, name: 'Docs', organizationId, ownerUserId: ana, teamId: a.team.id, visibility: 'team' },
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: a.room.id } })
  const thread = await prisma.thread.create({ data: { channelId: a.room.id, title: 'deploys' } })
  const asked = await prisma.message.create({
    data: { content: 'We deploy on Thursdays, after the release checklist.', role: 'user', threadId: thread.id, userId: ana },
  })
  return { a, agentId: agent.id, ana, b, ben, messageId: asked.id, organizationId, threadId: thread.id, uoa }
}

type Fixture = Awaited<ReturnType<typeof seed>>
type Team = Fixture['a']

const identityOf = (userId: string, team: Team) => memoryUoaIdentity({
  organizationId: EXT_ORG, subject: subjectOf(userId), teamId: team.externalTeamId, tokenVersion: 3,
})

/** The person's signed-in session in the Memories view. */
const sessionOf = (f: Fixture, userId: string, team = f.a): AuthorizedActionContext => memorySessionContext({
  organizationId: f.organizationId, requestId: `req-${randomUUID()}`, teamId: team.team.id,
  uoaIdentity: identityOf(userId, team), userId,
})

/** A run of the agent in Team A's room, acting for one person. */
const runActorOf = (f: Fixture, userId: string): RunExecuteJobPayload['actorContext'] => memoryRunActorContext({
  agentId: f.agentId, channelId: f.a.room.id, effectiveUserId: userId, organizationId: f.organizationId,
  projectId: f.a.project.id, requestId: randomUUID(), teamId: f.a.team.id, uoaIdentity: identityOf(userId, f.a),
})

const delegation = {
  requestHeaders: async (_attribution, input) =>
    ({ 'X-UOA-Delegation': `uoa.${input.delegationScope}` }),
} satisfies UoaDelegatedIdentityService

const clientOf = (fetch: RememberFetch) => createRememberClient({
  connection: testRememberConnection,
  delegation,
  fetch,
})

const fileLearnedThought = (pool: Pool, f: Fixture, team: Team, content: string): Promise<string> =>
  fileMemoryFixtureThought(pool, { agentId: f.agentId, askerId: f.ana, content, messageId: f.messageId,
    organizationId: f.organizationId, projectId: team.project.id, channelId: team.room.id,
    teamId: team.team.id, threadId: f.threadId })

type Stub = ReturnType<typeof createRememberStub>

/** Ana's run hands what it filed to the memory service, exactly as the consolidation job does. */
const admitAsAna = async (prisma: PrismaClient, pool: Pool, f: Fixture, stub: Stub) => {
  const runId = randomUUID()
  const person = await runMemoryPerson(prisma, runActorOf(f, f.ana), {
    agentId: f.agentId, channelId: f.a.room.id, runId, teamId: f.a.team.id,
  })
  assert.ok(person, 'Ana\'s session fits the run\'s team')
  return admitWaitingMemories(createLearnedMemoryService(clientOf(stub.fetch), 5_000), pool, {
    agentId: f.agentId, askerUserId: f.ana, identity: identityOf(f.ana, f.a), person, runId, teamId: f.a.team.id,
  })
}

/** What the agent recalls in Team A's room for one person, through the one recall entry point. */
const recalledFor = async (
  prisma: PrismaClient,
  pool: Pool,
  f: Fixture,
  userId: string,
  stub: Stub,
): Promise<string[]> => {
  const decision = await resolveMemoryFixtureEntitlements(prisma, {
    organizationId: f.organizationId,
    userId,
    uoaIdentity: identityOf(userId, f.a),
  }, f.uoa.deps)
  assert.equal(decision.status, 'allowed', 'the run must use its current live UOA authority')
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa') {
    throw new Error('Bound memory fixture did not resolve live UOA entitlements')
  }
  const deps: RecallDeps = {
    learnedMemory: createLearnedMemoryService(clientOf(stub.fetch), 5_000),
    prisma,
    searchConfig: { modelClient: { embed: async () => matching(), embeddingModel: 'test-embedding' }, pool },
  }
  const context = memoryRunContext({
    agentId: f.agentId, channelId: f.a.room.id, organizationId: f.organizationId,
    projectId: f.a.project.id, teamId: f.a.team.id, threadId: f.threadId,
  })
  const recall = await recallMemories(
    deps,
    context,
    { actorContext: runActorOf(f, userId) },
    QUESTION,
    decision.entitlements,
  )
  return [
    ...recall.memories.map((memory) => memory.content),
    ...(recall.learned?.descriptors ?? []).map((descriptor) => descriptor.descriptor),
    ...(recall.learned?.entries ?? []).map((entry) => entry.text),
  ]
}

type ThoughtRow = { deleted_at: Date | null; metadata: Record<string, unknown> }
const thoughtRow = async (pool: Pool, id: string): Promise<ThoughtRow | undefined> =>
  (await pool.query<ThoughtRow>('SELECT deleted_at, metadata FROM thoughts WHERE id = $1', [id])).rows[0]

const withMemories = async (
  run: (input: {
    app: FastifyInstance
    f: Fixture
    forget: (userId: string, revisionId: string, team?: Team) => ReturnType<FastifyInstance['inject']>
    outage: { forget: boolean }
    pool: Pool
    prisma: PrismaClient
    stub: Stub
    uoa: Fixture['uoa']
  }) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const f = await seed(prisma)
  const app = Fastify({ logger: false })
  const stub = createRememberStub({ app: () => app })
  // The memory service unreachable for a forget, while everything else answers.
  const outage = { forget: false }
  const viaOutage: RememberFetch = (url, init) => outage.forget && url.endsWith('/v1/learning/forget')
    ? Promise.reject(new TypeError('connection reset'))
    : stub.fetch(url, init)
  const state = { actor: sessionOf(f, f.ana) }
  const authority = memoryRouteAuthority(prisma, pool, f.uoa)
  registerAgentMemoryRoutes(app, {
    isAgentAccessibleToActor: async () => true,
    memories: {
      client: clientOf(viaOutage), connection: testRememberConnection, pool, prisma,
      ...authority.memories,
    },
    rememberKeys: rememberKeyResolver,
    requireActorContext: () => state.actor,
    sourceAuthority: authority.sourceAuthority,
  } as Parameters<typeof registerAgentMemoryRoutes>[1])
  const forget = (userId: string, revisionId: string, team = f.a) => {
    state.actor = sessionOf(f, userId, team)
    return app.inject({ method: 'POST', url: `/api/agents/${f.agentId}/memories/${revisionId}/forget` })
  }
  try {
    await run({ app, f, forget, outage, pool, prisma, stub, uoa: f.uoa })
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: f.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [f.ana, f.ben] } } })
    await pool.end()
    await prisma.$disconnect()
  }
}

const DEPLOYS = 'Deploys go out on Thursdays, after the release checklist.'
const STANDUPS = 'Stand-ups are at nine.'

dbTest('forgetting a learned memory takes the thought it was admitted from out of the agent\'s recall, for everyone', async () => {
  await withMemories(async ({ f, forget, pool, prisma, stub }) => {
    const thoughtId = await fileLearnedThought(pool, f, f.a, DEPLOYS)
    // Another memory learned in the same room, which nobody forgets.
    const standUpsId = await fileLearnedThought(pool, f, f.a, STANDUPS)
    assert.deepEqual(await admitAsAna(prisma, pool, f, stub), { admitted: 2, failed: 0, skipped: 0 })
    const admitted = await thoughtRow(pool, thoughtId)
    const memory = stub.revisions.find((revision) => revision.revisionId === admitted?.metadata['remember_revision_id'])
    assert.ok(memory, 'the thought is marked with the revision it was admitted as')
    assert.equal(memory.recordId, `nessie-thought:${thoughtId}`, 'the record names the thought it was admitted from')
    assert.ok((await recalledFor(prisma, pool, f, f.ana, stub)).includes(DEPLOYS), 'the room recalls it before Forget')

    // Ben may read it but not change the agent: refused, and nothing is forgotten anywhere.
    const refused = await forget(f.ben, memory.revisionId)
    assert.equal(refused.statusCode, 403, refused.body)
    assert.equal(refused.json().error.code, 'MEMORY_WRITE_DENIED')
    assert.equal(stub.forgotten.has(memory.recordId), false)
    assert.ok((await recalledFor(prisma, pool, f, f.ben, stub)).includes(DEPLOYS), 'a refused forget changes nothing')

    const forgotten = await forget(f.ana, memory.revisionId)
    assert.equal(forgotten.statusCode, 200, forgotten.body)
    assert.equal(stub.forgotten.has(memory.recordId), true, 'the memory service forgot the record')
    for (const userId of [f.ana, f.ben]) {
      const recalled = await recalledFor(prisma, pool, f, userId, stub)
      assert.ok(!recalled.includes(DEPLOYS),
        'the agent no longer recalls a forgotten memory through the thought it was admitted from')
      assert.ok(recalled.includes(STANDUPS), 'only the thought behind that memory is forgotten')
    }
    assert.equal((await thoughtRow(pool, standUpsId))?.metadata['remember_admission'], 'admitted')
    assert.equal(stub.forgotten.has(`nessie-thought:${standUpsId}`), false)
  })
})

dbTest('a source check reports a live UOA outage without forgetting the remote memory', async () => {
  await withMemories(async ({ f, forget, stub, uoa }) => {
    const memory = stub.add(revisionOf({
      cohort: sharedMemoryCohort({ agentId: f.agentId, organizationId: EXT_ORG, teamId: f.a.externalTeamId }),
      markdown: 'The signed source check is live.', scopeKeys: [`channel:${f.a.room.id}`],
    }))
    uoa.available = false
    const response = await forget(f.ana, memory.revisionId)
    assert.equal(response.statusCode, 503, response.body)
    assert.equal(response.json().error, 'source_authority_unavailable')
    assert.equal(stub.forgotten.has(memory.recordId), false, 'provider outage never grants forgetting authority')
  })
})

dbTest('a forget the memory service does not finish leaves the thought out of recall, and pressing Forget again finishes it', async () => {
  await withMemories(async ({ f, forget, outage, pool, prisma, stub }) => {
    const thoughtId = await fileLearnedThought(pool, f, f.a, DEPLOYS)
    await admitAsAna(prisma, pool, f, stub)
    const memory = stub.revisions.find((revision) => revision.recordId === `nessie-thought:${thoughtId}`)
    assert.ok(memory)

    outage.forget = true
    const unfinished = await forget(f.ana, memory.revisionId)
    assert.equal(unfinished.statusCode, 503, unfinished.body)
    assert.equal(stub.forgotten.has(memory.recordId), false, 'the service still holds it')
    assert.ok(!(await recalledFor(prisma, pool, f, f.ana, stub)).includes(DEPLOYS),
      'the agent knows less than the view shows, never more')

    outage.forget = false
    const finished = await forget(f.ana, memory.revisionId)
    assert.equal(finished.statusCode, 200, finished.body)
    assert.equal(stub.forgotten.has(memory.recordId), true)
    assert.ok(!(await recalledFor(prisma, pool, f, f.ana, stub)).includes(DEPLOYS))
    const retired = await thoughtRow(pool, thoughtId)
    assert.ok(retired?.deleted_at, 'out of every active read, as a superseded thought is')
    assert.equal(retired?.metadata['remember_admission'], 'forgotten')
  })
})

dbTest('a memory whose thought is gone, or that names none, is forgotten; another team\'s thought is never touched', async () => {
  await withMemories(async ({ f, forget, pool, prisma, stub }) => {
    // Its thought already deleted, as scrubbing the message it came from deletes it.
    const goneId = await fileLearnedThought(pool, f, f.a, 'Hotfixes skip the release checklist.')
    await admitAsAna(prisma, pool, f, stub)
    const gone = stub.revisions.find((revision) => revision.recordId === `nessie-thought:${goneId}`)
    assert.ok(gone)
    await pool.query('DELETE FROM thoughts WHERE id = $1', [goneId])
    const afterGone = await forget(f.ana, gone.revisionId)
    assert.equal(afterGone.statusCode, 200, afterGone.body)
    assert.equal(stub.forgotten.has(gone.recordId), true)

    // Admitted elsewhere: no Nessie thought behind it.
    const elsewhere = stub.add(revisionOf({
      cohort: sharedMemoryCohort({ agentId: f.agentId, organizationId: EXT_ORG, teamId: f.a.externalTeamId }),
      markdown: 'Release notes go to the wiki.', scopeKeys: [`channel:${f.a.room.id}`],
    }))
    const afterElsewhere = await forget(f.ana, elsewhere.revisionId)
    assert.equal(afterElsewhere.statusCode, 200, afterElsewhere.body)
    assert.equal(stub.forgotten.has(elsewhere.recordId), true)

    const malformed = stub.add(revisionOf({
      cohort: sharedMemoryCohort({ agentId: f.agentId, organizationId: EXT_ORG, teamId: f.a.externalTeamId }),
      markdown: 'External procedure.', recordId: `nessie-thought:${'f'.repeat(36)}`,
      scopeKeys: [`channel:${f.a.room.id}`],
    }))
    const afterMalformed = await forget(f.ana, malformed.revisionId)
    assert.equal(afterMalformed.statusCode, 200, afterMalformed.body)

    // A misnamed record cannot retire a different agent's learned thought in the same team.
    const otherAgentThought = await fileLearnedThought(pool, f, f.a, 'Another agent owns this procedure.')
    await pool.query(
      `UPDATE thoughts SET metadata = metadata || $2::jsonb WHERE id = $1`,
      [otherAgentThought, JSON.stringify({ remember_agent_id: randomUUID() })],
    )
    const otherAgentMemory = stub.add(revisionOf({
      cohort: sharedMemoryCohort({ agentId: f.agentId, organizationId: EXT_ORG, teamId: f.a.externalTeamId }),
      markdown: 'Another agent owns this procedure.',
      recordId: `nessie-thought:${otherAgentThought}`,
      scopeKeys: [`channel:${f.a.room.id}`],
    }))
    assert.equal((await forget(f.ana, otherAgentMemory.revisionId)).statusCode, 200)
    assert.equal((await thoughtRow(pool, otherAgentThought))?.deleted_at, null)

    // A service that names Team B's thought in a Team A memory: the team is the data boundary.
    const teamBThought = await fileLearnedThought(pool, f, f.b, 'Team B deploys on Mondays.')
    const misnamed = stub.add(revisionOf({
      cohort: sharedMemoryCohort({ agentId: f.agentId, organizationId: EXT_ORG, teamId: f.a.externalTeamId }),
      markdown: 'Team B deploys on Mondays.', recordId: `nessie-thought:${teamBThought}`,
      scopeKeys: [`channel:${f.a.room.id}`],
    }))
    const afterMisnamed = await forget(f.ana, misnamed.revisionId)
    assert.equal(afterMisnamed.statusCode, 200, afterMisnamed.body)
    const untouched = await thoughtRow(pool, teamBThought)
    assert.equal(untouched?.deleted_at, null, 'Team B\'s thought stays Team B\'s')
    assert.equal(untouched?.metadata['remember_admission'], 'pending')
  })
})


dbTest('personal Forget retires an own card-slot thought across agents, but cannot retire a shared thought', async () => {
  await withMemories(async ({ f, forget, pool, stub }) => {
    const personal = {
      agentId: null, organizationId: EXT_ORG, scope: 'personal' as const, subject: subjectOf(f.ana),
      teamId: f.a.externalTeamId,
    }
    const sharedId = await fileLearnedThought(pool, f, f.a, DEPLOYS)
    const misnamed = stub.add(revisionOf({
      cohort: personal, markdown: DEPLOYS, recordId: `nessie-thought:${sharedId}`, scopeKeys: [`channel:${f.a.room.id}`],
    }))
    assert.equal((await forget(f.ana, misnamed.revisionId)).statusCode, 200)
    assert.equal((await thoughtRow(pool, sharedId))?.deleted_at, null, 'personal authority cannot retire shared state')

    const otherPersonId = await fileLearnedThought(pool, f, f.a, 'Ben prefers short answers.')
    await pool.query(`UPDATE thoughts SET audience_type = 'user', audience_id = $2 WHERE id = $1`,
      [otherPersonId, f.ben])
    const misnamedShared = stub.add(revisionOf({
      cohort: sharedMemoryCohort({ agentId: f.agentId, organizationId: EXT_ORG, teamId: f.a.externalTeamId }),
      markdown: 'Ben prefers short answers.', recordId: `nessie-thought:${otherPersonId}`,
      scopeKeys: [`channel:${f.a.room.id}`],
    }))
    assert.equal((await forget(f.ana, misnamedShared.revisionId)).statusCode, 200)
    assert.equal((await thoughtRow(pool, otherPersonId))?.deleted_at, null, 'shared authority cannot retire personal state')

    const agentPersonal = { ...personal, agentId: f.agentId }
    for (const cohort of [personal, agentPersonal]) {
      const crossedId = await fileLearnedThought(pool, f, f.a, 'Keep this agent memory.')
      await pool.query(
        `UPDATE thoughts SET audience_type = 'user', audience_id = $2, metadata = metadata || $3::jsonb WHERE id = $1`,
        [crossedId, f.ana, JSON.stringify({ remember_agent_id: cohort.agentId === null ? f.agentId : randomUUID() })],
      )
      const crossed = stub.add(revisionOf({
        cohort, markdown: 'Keep this agent memory.', recordId: `nessie-thought:${crossedId}`,
        scopeKeys: [`user:${f.ana}`],
      }))
      assert.equal((await forget(f.ana, crossed.revisionId)).statusCode, 200)
      assert.equal((await thoughtRow(pool, crossedId))?.deleted_at, null, 'personal cohorts cannot cross learning agents')
    }

    const agentOwnId = await fileLearnedThought(pool, f, f.a, 'My agent-specific preference.')
    await pool.query(`UPDATE thoughts SET audience_type = 'user', audience_id = $2 WHERE id = $1`, [agentOwnId, f.ana])
    const agentOwn = stub.add(revisionOf({
      cohort: agentPersonal, markdown: 'My agent-specific preference.', recordId: `nessie-thought:${agentOwnId}`,
      scopeKeys: [`user:${f.ana}`],
    }))
    assert.equal((await forget(f.ana, agentOwn.revisionId)).statusCode, 200)
    assert.ok((await thoughtRow(pool, agentOwnId))?.deleted_at, 'matching personal agent cohort retires its thought')

    const ownId = await fileLearnedThought(pool, f, f.a, 'Call me Ana.')
    await pool.query(
      `UPDATE thoughts SET audience_type = 'user', audience_id = $2, metadata = metadata || $3::jsonb WHERE id = $1`,
      [ownId, f.ana, JSON.stringify({ card_slot: 'form_of_address', remember_agent_id: randomUUID() })],
    )
    const own = stub.add(revisionOf({
      cohort: personal, markdown: 'Call me Ana.', recordId: `nessie-thought:${ownId}`, scopeKeys: [`user:${f.ana}`],
    }))
    const result = await forget(f.ana, own.revisionId)
    assert.equal(result.statusCode, 200, result.body)
    assert.ok((await thoughtRow(pool, ownId))?.deleted_at, 'own personal slots can be forgotten through any agent view')
  })
})


const linkedPersonal = async (prisma: PrismaClient, pool: Pool, f: Fixture, stub: Stub, recordThoughtId?: string) => {
  const run = await prisma.run.create({ data: { agentId: f.agentId, threadId: f.threadId,
    status: 'completed', triggerMessageId: f.messageId } })
  const thought = await prisma.thought.create({ data: {
    content: 'At most three decisions.', contentHash: createHash('sha256').update('at most three decisions.').digest('hex'),
    organizationId: f.organizationId, projectId: f.a.project.id,
    teamId: f.a.team.id, channelId: f.a.room.id, threadId: f.threadId, memoryCategory: 'preference',
    ownerType: 'user', ownerId: f.ana, userId: f.ana, audienceType: 'user', audienceId: f.ana,
    visibility: 'private', metadata: { memory_origin: 'agent_memory_save', requested_by_user_id: f.ana,
      source_message_id: f.messageId, source_channel_id: f.a.room.id, source_thread_id: f.threadId,
      source_run_id: run.id, remember_agent_id: f.agentId, remember_asker_id: f.ana, remember_admission: 'admitted' },
  } })
  const memory = stub.add(revisionOf({ cohort: { agentId: f.agentId, organizationId: EXT_ORG,
    scope: 'personal', subject: subjectOf(f.ana), teamId: f.a.externalTeamId },
  markdown: thought.content, recordId: `nessie-thought:${recordThoughtId ?? thought.id}`, scopeKeys: [`channel:${f.a.room.id}`] }))
  await pool.query(`UPDATE thoughts SET metadata = metadata || $2::jsonb WHERE id = $1`,
    [thought.id, JSON.stringify({ remember_revision_id: memory.revisionId })])
  return { thought, memory }
}

dbTest('linked local Forget finishes a remote outage through its tombstone, never through foreign or revoked authority', async () => {
  await withMemories(async ({ app, f, forget, outage, pool, prisma, stub }) => {
    await prisma.channel.update({ where: { id: f.a.room.id }, data: { visibility: 'private' } })
    const { thought, memory } = await linkedPersonal(prisma, pool, f, stub)
    const localId = `local.${thought.id}`
    outage.forget = true
    assert.equal((await forget(f.ana, localId)).statusCode, 503)
    assert.ok((await thoughtRow(pool, thought.id))?.deleted_at)
    assert.equal(stub.forgotten.has(memory.recordId), false, 'local retirement is not confirmed remote erasure')
    assert.equal((await app.inject({ method: 'GET', url: `/api/agents/${f.agentId}/memories/${localId}` })).statusCode, 404)
    outage.forget = false
    assert.equal((await forget(f.ben, localId)).statusCode, 404)
    assert.equal((await forget(f.ana, localId, f.b)).statusCode, 404)
    await prisma.channelMember.deleteMany({ where: { channelId: f.a.room.id, userId: f.ana } })
    assert.equal((await forget(f.ana, localId)).statusCode, 404)
    await prisma.channelMember.create({ data: { channelId: f.a.room.id, userId: f.ana } })
    const finished = await forget(f.ana, localId)
    assert.equal(finished.statusCode, 200, finished.body)
    assert.equal(stub.forgotten.has(memory.recordId), true)
  })
})


dbTest('a linked personal alias cannot forget a different materialised Thought record', async () => {
  await withMemories(async ({ f, forget, pool, prisma, stub }) => {
    const { thought, memory } = await linkedPersonal(prisma, pool, f, stub, randomUUID())
    assert.equal((await forget(f.ana, `local.${thought.id}`)).statusCode, 404)
    assert.equal(stub.forgotten.has(memory.recordId), false)
    assert.equal((await thoughtRow(pool, thought.id))?.deleted_at, null)
  })
})
