import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { thoughtRecordId } from '@nessie/memory'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { resolveDisclosureViewer } from '../../src/run/execute/disclosure-viewer.js'
import { buildMemoryContext, retrieveRunRecall } from '../../src/run/execute/memory.js'
import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import type { LearnedMemoryService } from '../../src/run/learned-memory.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { createRememberStandIn } from './remember-fixture.js'
import { runDatabaseTest } from './support.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'

const observe = (t: TestContext, pair: string, observations: Record<string, unknown>) => {
  t.diagnostic('catalogue ' + JSON.stringify({ pair, observations }))
}

type BodyPage = { id: string; content: string; nextOffset: number | null }
const sameVector = (): number[] => [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]

type Team = { agentId: string; projectId: string; roomId: string; teamId: string; uoaTeamId: string }
type Authority = Awaited<ReturnType<typeof createUoaWorkerAuthorityFixture>>
type Seed = {
  a: Team
  authority: Authority
  b: Team
  ceoId: string
  ceoSub: string
  cfoId: string
  devId: string
  financeProjectId: string
  financeRoomId: string
  organizationId: string
  uoaOrgId: string
}

const withRememberSeed = async (
  t: TestContext,
  fn: (prisma: PrismaClient, pool: Pool, s: Seed) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()
  const uoaOrgId = `uoa-k19-org-${suffix}`
  const organization = await prisma.organization.create({ data: { externalOrgId: uoaOrgId, name: null } })
  const ceo = await prisma.user.create({ data: { uoaSub: `uoa-ceo-${suffix}`, displayName: null, email: null } })
  const cfo = await prisma.user.create({ data: { uoaSub: `uoa-cfo-${suffix}`, displayName: null, email: null } })
  const dev = await prisma.user.create({ data: { uoaSub: `uoa-dev-${suffix}`, displayName: null, email: null } })

  const makeTeam = async (key: 'a' | 'b'): Promise<Team> => {
    const project = await prisma.project.create({
      data: { name: `k19-${key}-${suffix}`, organizationId: organization.id },
    })
    const uoaTeamId = `uoa-k19-team-${key}-${suffix}`
    const team = await prisma.team.create({
      data: {
        externalOrgId: uoaOrgId, externalTeamId: uoaTeamId,
        name: null, projectId: project.id,
      },
    })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.projectMember.createMany({
      data: [ceo, cfo, dev].map(({ id }) => ({ projectId: project.id, userId: id })),
    })
    const room = await prisma.channel.create({
      data: {
        label: `dev-${key}`, members: { create: [ceo, cfo, dev].map(({ id }) => ({ userId: id })) },
        organizationId: organization.id, projectId: project.id,
        slug: `k19-dev-${key}-${suffix.slice(0, 8)}`, teamId: team.id, type: 'standard', visibility: 'public',
      },
    })
    const agent = await prisma.agent.create({
      data: {
        memoryEnabled: true, name: `Docs ${key}`,
        organizationId: organization.id, teamId: team.id, visibility: 'team',
      },
    })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: room.id } })
    return { agentId: agent.id, projectId: project.id, roomId: room.id, teamId: team.id, uoaTeamId }
  }
  const a = await makeTeam('a')
  const b = await makeTeam('b')
  const financeProject = await prisma.project.create({
    data: { name: `k19-fin-${suffix}`, organizationId: organization.id, teamId: a.teamId },
  })
  await prisma.projectMember.createMany({
    data: [ceo, cfo].map(({ id }) => ({ projectId: financeProject.id, userId: id })),
  })
  const financeRoom = await prisma.channel.create({
    data: {
      label: 'finance', members: { create: [ceo, cfo].map(({ id }) => ({ userId: id })) },
      organizationId: organization.id, projectId: financeProject.id,
      slug: `k19-fin-${suffix.slice(0, 8)}`, teamId: a.teamId, type: 'standard', visibility: 'private',
    },
  })
  await prisma.agentBinding.create({ data: { agentId: a.agentId, channelId: financeRoom.id } })
  const authority = await createUoaWorkerAuthorityFixture(prisma, {
    organizationId: organization.id, teamId: a.teamId,
    externalOrganizationId: uoaOrgId, externalTeamId: a.uoaTeamId,
    users: [dev, cfo, ceo],
  })

  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'organizationId' = ${organization.id}
      OR payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await authority.cleanup()
    await prisma.user.deleteMany({ where: { id: { in: [ceo.id, cfo.id, dev.id] } } })
    await pool.end()
    await prisma.$disconnect()
  })

  await fn(prisma, pool, {
    a, authority, b, ceoId: ceo.id, ceoSub: ceo.uoaSub!, cfoId: cfo.id, devId: dev.id,
    financeProjectId: financeProject.id, financeRoomId: financeRoom.id,
    organizationId: organization.id, uoaOrgId,
  })
}

const openRememberRun = async (
  prisma: PrismaClient,
  pool: Pool,
  s: Seed,
  input: {
    channelId: string
    learnedMemory: LearnedMemoryService | null
    projectId?: string
    team: Team
    userId: string
  },
) => {
  const sink = createConsumedSourceSink()
  const projectId = input.projectId ?? input.team.projectId
  const actorCtx = await s.authority.prepare(AuthorizedActionContextSchema.parse({
    actor: { actorId: input.userId, actorType: 'user' },
    actionContext: {
      agentId: input.team.agentId, channelId: input.channelId,
      effectiveUserId: input.userId, requestId: randomUUID(), teamId: input.team.teamId,
      uoaIdentity: s.authority.identity(input.userId),
    },
    tenant: { channelId: input.channelId, organizationId: s.organizationId, projectId, teamId: input.team.teamId },
  }))
  const viewer = await resolveDisclosureViewer(prisma, { actorContext: actorCtx } as never,
    s.organizationId, input.team.teamId)
  assert.equal(viewer.kind, 'user', 'prepared UOA actor must resolve as an admitted user viewer')
  if (viewer.kind === 'user') {
    sink.openRequestedReads({
      messageId: randomUUID(),
      scopeKeys: new Set(viewer.scopes.map(sc => `${sc.scopeType}:${sc.scopeId}`)),
      userId: input.userId,
    })
  }
  const run = {
    agent: { agentKind: 'shared' as const, id: input.team.agentId, systemSlug: null },
    boundAgentIds: [input.team.agentId],
    channel: {
      dmKey: null, id: input.channelId, organizationId: s.organizationId,
      owningTeamId: input.team.teamId, projectId, systemChannelType: null, teamId: input.team.teamId,
    },
    consumedSources: sink,
    run: { id: randomUUID(), threadId: randomUUID() },
    task: { id: randomUUID() },
  }
  const modelClient = { embed: async () => sameVector(), embeddingModel: 'test-embedding' }
  const context = {
    actorContext: actorCtx, agentId: input.team.agentId, agentKind: 'shared',
    channel: run.channel, consumedSources: sink, learnedMemory: input.learnedMemory,
    ledgerIdentity: null, memoryCaptureConfig: { modelClient, pool },
    prisma, realtimeTransport: {},
    run: { id: run.run.id, messageId: randomUUID(), threadId: run.run.threadId },
    runContext: run, toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { actorCtx, context, modelClient, run, sink }
}

const insertLinkedThought = async (pool: Pool, s: Seed, input: {
  channelId: string
  content: string
  metadata?: Record<string, unknown>
  projectId: string
  sourceAuthorId: string
  teamId: string
  agentId: string
}): Promise<string> => {
  const id = randomUUID()
  await pool.query(
    `INSERT INTO thoughts (
       id, content, content_hash, embedding, owner_id, owner_type,
       audience_type, audience_id, organization_id, project_id, team_id, visibility,
       sensitivity_tier, importance, metadata, embedding_model, dims, created_at, updated_at
     ) VALUES (
       $1, $2, $3, $4::vector, $5, 'agent'::"ThoughtOwnerType", 'channel'::"ThoughtAudienceType", $6, $7, $8, $9,
       'channel'::"ThoughtVisibility", 'normal', 0.9, $10::jsonb, 'test-embedding', $11, now(), now()
     )`,
    [
      id, input.content, `hash-${id}`, `[${sameVector().join(',')}]`, input.agentId, input.channelId,
      s.organizationId, input.projectId, input.teamId, JSON.stringify(input.metadata ?? {}), EMBEDDING_DIMENSIONS,
    ],
  )
  await pool.query(
    `INSERT INTO thought_disclosure_sources (
       id, thought_id, organization_id, source_channel_id, source_author_user_id, created_at
     ) VALUES (gen_random_uuid(), $1, $2, $3, $4, now())`,
    [id, s.organizationId, input.channelId, input.sourceAuthorId],
  )
  return id
}

runDatabaseTest('K19/R03, R04, R05 materialise linked Remember bodies, deduplicate aliases and drop unplaced records',
  async t => {
    await withRememberSeed(t, async (prisma, pool, s) => {
      const standIn = createRememberStandIn()
      const sharedCohort = {
        agentId: s.a.agentId, organizationId: s.uoaOrgId,
        scope: 'shared' as const, subject: null, teamId: s.a.uoaTeamId,
      }
      const suffix = 'Trailing Remember exception: requires dual ledger verification.'
      const remoteMarkdown = 'RemoteProcedureK19: run reconciliation first. ' + 'Step note. '.repeat(380) + suffix

      const aliasId = await insertLinkedThought(pool, s, {
        agentId: s.a.agentId, channelId: s.a.roomId, content: 'ReconciliationK19 local index prose.',
        projectId: s.a.projectId, sourceAuthorId: s.devId, teamId: s.a.teamId,
      })
      const stored = standIn.add({
        cardSlot: null, cohort: sharedCohort, markdown: remoteMarkdown,
        recordId: thoughtRecordId(aliasId), role: 'procedure', scopeKeys: [`channel:${s.a.roomId}`],
      })
      await prisma.thought.update({
        where: { id: aliasId },
        data: {
          metadata: {
            kind: 'procedure', remember_revision_id: stored.revisionId,
            learning: {
              applicability: 'When reconciling ledger entries', descriptor: 'ReconciliationK19 procedure index',
              evidence: { runIds: [], toolCallIds: [] }, kind: 'procedure',
              provenance: 'observed', state: 'active', supersedes: [], toolNames: [], uncertainty: 0.2,
            },
          },
        },
      })

      // Independent local record with identical prose (no Remember link) remains distinct.
      const independentId = await insertLinkedThought(pool, s, {
        agentId: s.a.agentId, channelId: s.a.roomId, content: 'ReconciliationK19 local index prose.',
        metadata: { kind: 'knowledge' }, projectId: s.a.projectId, sourceAuthorId: s.ceoId, teamId: s.a.teamId,
      })

      // Hidden finance-room linked twin.
      const hiddenAliasId = await insertLinkedThought(pool, s, {
        agentId: s.a.agentId, channelId: s.financeRoomId, content: 'Hidden finance alias.',
        projectId: s.financeProjectId, sourceAuthorId: s.cfoId, teamId: s.a.teamId,
      })
      const hiddenStored = standIn.add({
        cardSlot: null, cohort: sharedCohort, markdown: 'Hidden finance remote procedure.',
        recordId: thoughtRecordId(hiddenAliasId), role: 'procedure', scopeKeys: [`channel:${s.financeRoomId}`],
      })
      await prisma.thought.update({
        where: { id: hiddenAliasId },
        data: { metadata: { kind: 'procedure', remember_revision_id: hiddenStored.revisionId } },
      })

      // Orphaned thought-backed Remember record + genuinely unplaced non-thought service descriptor.
      const orphaned = standIn.add({
        cardSlot: null, cohort: sharedCohort, markdown: 'Orphaned thought-backed descriptor.',
        recordId: thoughtRecordId(randomUUID()), role: 'procedure', scopeKeys: [`channel:${s.a.roomId}`],
      })
      const unplaced = standIn.add({
        cardSlot: null, cohort: sharedCohort, markdown: 'Unplaced remote descriptor without thought.',
        recordId: `service-only:${randomUUID()}`, role: 'knowledge', scopeKeys: [`channel:${s.a.roomId}`],
      })

      // K19/R03: Exact two-page read materialises remote bytes, passes authority, denies hidden/missing/offline.
      const r03 = await openRememberRun(prisma, pool, s, {
        channelId: s.a.roomId, learnedMemory: standIn.service, team: s.a, userId: s.devId,
      })
      const p1 = JSON.parse(await runMemoryReadTool(r03.context, { id: aliasId })) as BodyPage
      assert.equal(p1.nextOffset, 4000)
      assert.ok(p1.content.startsWith('RemoteProcedureK19:'), 'reads authoritative Remember bytes, not local stub')
      assert.ok(!p1.content.includes(suffix))
      const p2 = JSON.parse(await runMemoryReadTool(r03.context, { id: aliasId, offset: p1.nextOffset })) as BodyPage
      assert.equal(p2.nextOffset, null)
      assert.equal(p1.content + p2.content, remoteMarkdown)
      assert.ok(p2.content.endsWith(suffix))
      const proof = r03.sink.admittedVersions!().find(src => src.kind === 'remember_revision' && src.id === aliasId)
      assert.ok(proof?.hash)
      await authorizeMemorySource(
        { prisma, learnedMemory: standIn.service, searchConfig: { pool, modelClient: r03.modelClient } } as never,
        { actorContext: r03.actorCtx } as never, r03.run as never, proof,
      )
      const denial = { message: 'This memory is unavailable or its source is not readable here.' }
      await assert.rejects(runMemoryReadTool(r03.context, { id: hiddenAliasId }), denial)
      await assert.rejects(runMemoryReadTool(r03.context, { id: randomUUID() }), denial)
      const receipts = await prisma.thoughtRecall.findMany({ where: { runId: r03.run.run.id } })
      assert.equal(receipts.length, 1)
      assert.equal(receipts[0]!.rememberRevisionId, stored.revisionId)
      assert.equal(receipts[0]!.rememberBundleHash, stored.bundleHash)

      const offlineRun = await openRememberRun(prisma, pool, s, {
        channelId: s.a.roomId, learnedMemory: null, team: s.a, userId: s.devId,
      })
      await assert.rejects(runMemoryReadTool(offlineRun.context, { id: aliasId }), /unavailable/)
      observe(t, 'K19/R03', { aliasId, revisionId: stored.revisionId, bundleHash: stored.bundleHash,
        pageOffsets: [0, p1.nextOffset], hiddenDenied: true, offlineFailedClosed: true })

      // K19/R04 & K19/R05: One representation of linked revision across rendered block; independent record retained.
      const autoRun = await openRememberRun(prisma, pool, s, {
        channelId: s.a.roomId, learnedMemory: standIn.service, team: s.a, userId: s.devId,
      })
      const recalled = await retrieveRunRecall(
        { prisma, learnedMemory: standIn.service, searchConfig: { pool, modelClient: autoRun.modelClient } } as never,
        autoRun.run as never, { actorContext: autoRun.actorCtx } as never, 'ReconciliationK19',
      )
      const renderedAuto = buildMemoryContext({
        learned: recalled.learnedContext, memories: recalled.memories,
      }).text ?? ''
      const aliasMentions = renderedAuto.split(aliasId).length - 1
      assert.equal(aliasMentions, 1, 'linked revision appears exactly once in rendered automatic recall')
      assert.ok(recalled.memories.some(m => m.id === independentId), 'independent local record stays distinct')
      assert.ok(!renderedAuto.includes(orphaned.revisionId) && !renderedAuto.includes('Orphaned thought-backed'))
      assert.ok(!renderedAuto.includes(unplaced.revisionId) && !renderedAuto.includes('Unplaced remote descriptor'))
      assert.ok(!renderedAuto.includes('Hidden finance remote procedure'))

      // Non-UUID deliberate search on a fresh run exercises real search + Remember discover before materialising.
      const deliberateRun = await openRememberRun(prisma, pool, s, {
        channelId: s.a.roomId, learnedMemory: standIn.service, team: s.a, userId: s.devId,
      })
      const beforeDiscover = standIn.requests.filter(req => req.endpoint === 'discover').length
      const deliberateSearch = await runMemorySearchTool(deliberateRun.context, { query: 'ReconciliationK19', limit: 10 })
      const returnedId = deliberateSearch.includes(aliasId)
        ? aliasId : deliberateSearch.includes(stored.revisionId) ? stored.revisionId : null
      assert.ok(returnedId, `deliberate search should return alias or revision ID; got:\n${deliberateSearch}`)
      assert.ok(standIn.requests.filter(req => req.endpoint === 'discover').length > beforeDiscover,
        'deliberate non-UUID search invokes Remember discover')
      const deliberateBody = JSON.parse(await runMemoryReadTool(deliberateRun.context, { id: returnedId })) as BodyPage
      assert.ok(deliberateBody.content.startsWith('RemoteProcedureK19:'))
      observe(t, 'K19/R04', { aliasId, independentId, singleLinkedRepresentation: true,
        orphanedDropped: true, unplacedDropped: true, hiddenExcluded: true })
      observe(t, 'K19/R05', { aliasId, surfacedOnceInAutoRecall: true,
        deliberateDiscoverInvoked: true, deliberateMaterialiseOk: true })
    })
  })

runDatabaseTest('K19/R14, R18, R19 enforce cohort gates on misbehaving service, offset-3999 Unicode and outage recovery',
  async t => {
    await withRememberSeed(t, async (prisma, pool, s) => {
      // K19/R14: Misbehaving Remember (`leak: true`) tries to leak sibling Team B and CEO personal cohort.
      const leaky = createRememberStandIn({ leak: true })
      const teamACohort = {
        agentId: s.a.agentId, organizationId: s.uoaOrgId,
        scope: 'shared' as const, subject: null, teamId: s.a.uoaTeamId,
      }
      const teamBCohort = {
        agentId: s.b.agentId, organizationId: s.uoaOrgId,
        scope: 'shared' as const, subject: null, teamId: s.b.uoaTeamId,
      }
      const ceoPersonalCohort = {
        agentId: s.a.agentId, organizationId: s.uoaOrgId,
        scope: 'personal' as const, subject: s.ceoSub, teamId: s.a.uoaTeamId,
      }

      const teamAId = await insertLinkedThought(pool, s, {
        agentId: s.a.agentId, channelId: s.a.roomId, content: 'AllowedTeamAK19R14 local index.',
        projectId: s.a.projectId, sourceAuthorId: s.devId, teamId: s.a.teamId,
      })
      const teamARem = leaky.add({
        cardSlot: null, cohort: teamACohort, markdown: 'AllowedTeamAK19R14 remote authoritative body.',
        recordId: thoughtRecordId(teamAId), role: 'procedure', scopeKeys: [`channel:${s.a.roomId}`],
      })
      await prisma.thought.update({
        where: { id: teamAId },
        data: {
          metadata: {
            kind: 'procedure', remember_revision_id: teamARem.revisionId,
            learning: {
              applicability: 'Team A policy', descriptor: 'AllowedTeamAK19R14 descriptor',
              evidence: { runIds: [], toolCallIds: [] }, kind: 'procedure',
              provenance: 'observed', state: 'active', supersedes: [], toolNames: [], uncertainty: 0.2,
            },
          },
        },
      })

      const teamBId = await insertLinkedThought(pool, s, {
        agentId: s.b.agentId, channelId: s.b.roomId, content: 'Sibling Team B alias.',
        projectId: s.b.projectId, sourceAuthorId: s.ceoId, teamId: s.b.teamId,
      })
      const teamBRem = leaky.add({
        cardSlot: null, cohort: teamBCohort, markdown: 'ForbiddenTeamBK19R14 leak.',
        recordId: thoughtRecordId(teamBId), role: 'procedure', scopeKeys: [`channel:${s.b.roomId}`],
      })
      await prisma.thought.update({
        where: { id: teamBId }, data: { metadata: { kind: 'procedure', remember_revision_id: teamBRem.revisionId } },
      })

      leaky.add({
        cardSlot: null, cohort: ceoPersonalCohort, markdown: 'ForbiddenCeoPersonalK19R14 leak.',
        recordId: thoughtRecordId(randomUUID()), role: 'preference', scopeKeys: [`channel:${s.financeRoomId}`],
      })

      const devRun = await openRememberRun(prisma, pool, s, {
        channelId: s.a.roomId, learnedMemory: leaky.service, team: s.a, userId: s.devId,
      })
      const leakyRecall = await retrieveRunRecall(
        { prisma, learnedMemory: leaky.service, searchConfig: { pool, modelClient: devRun.modelClient } } as never,
        devRun.run as never, { actorContext: devRun.actorCtx } as never, 'AllowedTeamAK19R14',
      )
      const rendered = buildMemoryContext({
        learned: leakyRecall.learnedContext, memories: leakyRecall.memories,
      }).text ?? ''
      assert.ok(rendered.includes('AllowedTeamAK19R14'))
      assert.ok(!rendered.includes('ForbiddenTeamBK19R14'))
      assert.ok(!rendered.includes('ForbiddenCeoPersonalK19R14'))
      const matA = JSON.parse(await runMemoryReadTool(devRun.context, { id: teamAId })) as BodyPage
      assert.match(matA.content, /AllowedTeamAK19R14 remote authoritative body/)
      await assert.rejects(runMemoryReadTool(devRun.context, { id: teamBId }), /unavailable|not readable/)
      observe(t, 'K19/R14', { teamAId, teamBId, allowedMaterialised: true,
        misbehavingRemoteLeakBlocked: true, personalCohortBlocked: true })

      // K19/R18: Split-surrogate emoji at exact UTF-16 offset 3999 + same-session revocation.
      const tail = 'Příliš žluťoučký kůň -125.50 EUR 2026-12-31T23:59:59+01:00.'
      const prefix = 'K19R18 Remote: '
      const unicodeMd = prefix + 'u'.repeat(3999 - prefix.length) + '🧪' + ' after emoji. ' + tail
      assert.equal(unicodeMd.codePointAt(3999), 0x1f9ea)
      const finId = await insertLinkedThought(pool, s, {
        agentId: s.a.agentId, channelId: s.financeRoomId, content: 'Finance remote stub.',
        projectId: s.financeProjectId, sourceAuthorId: s.cfoId, teamId: s.a.teamId,
      })
      const finRem = leaky.add({
        cardSlot: null, cohort: teamACohort, markdown: unicodeMd,
        recordId: thoughtRecordId(finId), role: 'procedure', scopeKeys: [`channel:${s.financeRoomId}`],
      })
      await prisma.thought.update({
        where: { id: finId }, data: { metadata: { kind: 'procedure', remember_revision_id: finRem.revisionId } },
      })
      const ceoFin = await openRememberRun(prisma, pool, s, {
        channelId: s.financeRoomId, learnedMemory: leaky.service,
        projectId: s.financeProjectId, team: s.a, userId: s.ceoId,
      })
      const up1 = JSON.parse(await runMemoryReadTool(ceoFin.context, { id: finId })) as BodyPage
      assert.equal(up1.nextOffset, 3999, 'steps back before split surrogate pair at 3999')
      assert.equal(Buffer.from(up1.content, 'utf8').toString('utf8'), up1.content)
      await assert.rejects(
        runMemoryReadTool(ceoFin.context, { id: finId, offset: 4000 }), /surrogate|boundary|character/i,
      )
      const up2 = JSON.parse(await runMemoryReadTool(ceoFin.context, { id: finId, offset: up1.nextOffset })) as BodyPage
      assert.equal(up2.nextOffset, null)
      assert.equal(Buffer.from(up2.content, 'utf8').toString('utf8'), up2.content)
      assert.equal(Buffer.compare(Buffer.from(up1.content + up2.content, 'utf8'), Buffer.from(unicodeMd, 'utf8')), 0)
      assert.ok(up2.content.endsWith(tail))
      await assert.rejects(runMemoryReadTool(ceoFin.context, { id: finId, offset: -1 }), /nonnegative/)
      await assert.rejects(runMemoryReadTool(ceoFin.context, { id: finId, offset: unicodeMd.length }), /beyond/)

      // Same-session revocation on ceoFin.context after removing finance channel and project memberships.
      await prisma.channelMember.deleteMany({ where: { channelId: s.financeRoomId, userId: s.ceoId } })
      await prisma.projectMember.deleteMany({ where: { projectId: s.financeProjectId, userId: s.ceoId } })
      await assert.rejects(
        runMemoryReadTool(ceoFin.context, { id: finId, offset: up1.nextOffset }),
        /unavailable|not readable/,
      )
      const cfoAdmitted = await openRememberRun(prisma, pool, s, {
        channelId: s.financeRoomId, learnedMemory: leaky.service,
        projectId: s.financeProjectId, team: s.a, userId: s.cfoId,
      })
      const cfoP2 = JSON.parse(
        await runMemoryReadTool(cfoAdmitted.context, { id: finId, offset: up1.nextOffset }),
      ) as BodyPage
      assert.equal(cfoP2.content, up2.content)
      observe(t, 'K19/R18', { finId, nextOffset: up1.nextOffset, splitSurrogateRejected: true,
        unicodeUtf8RoundTrip: true, sameSessionRevocationDenied: true, admittedPeerContinued: true })

      // K19/R19: Remember 503 outage degrades safely without widening grants; tombstoned revision refused.
      const localPositive = await insertLinkedThought(pool, s, {
        agentId: s.a.agentId, channelId: s.a.roomId, content: 'LocalPositiveK19R19 control.',
        metadata: { kind: 'knowledge' }, projectId: s.a.projectId, sourceAuthorId: s.devId, teamId: s.a.teamId,
      })
      const degraded = createRememberStandIn({ unavailableTo: () => true })
      const degRun = await openRememberRun(prisma, pool, s, {
        channelId: s.a.roomId, learnedMemory: degraded.service, team: s.a, userId: s.devId,
      })
      const degRecall = await retrieveRunRecall(
        { prisma, learnedMemory: degraded.service, searchConfig: { pool, modelClient: degRun.modelClient } } as never,
        degRun.run as never, { actorContext: degRun.actorCtx } as never, 'policy',
      )
      assert.ok(degraded.requests.some(req => req.endpoint === 'discover' || req.endpoint === 'card'),
        'outage stand-in actually received and failed the Remember request')
      assert.equal(degRecall.learnedContext?.learned.length ?? 0, 0)
      assert.ok(degRecall.memories.some(m => m.id === localPositive), 'unaffected local positive control still recalls')
      assert.ok(!degRecall.memories.some(m => m.id === teamBId))
      teamARem.state = 'tombstoned'
      await assert.rejects(runMemoryReadTool(devRun.context, { id: teamAId }), /unavailable/)
      observe(t, 'K19/R19', { localPositiveRecalled: true, outageRequestRecorded: true,
        outageDegradedSafely: true, tombstonedRefused: true })
    })
  })
