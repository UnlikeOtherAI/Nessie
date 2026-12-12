import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { forgetThoughtOfRecord, thoughtRecordId } from '@nessie/memory'
import type { ModelClient } from '@nessie/runtime'
import { buildAgentActorContext } from '@nessie/team-admin/agent-run-start'
import { PrismaClient } from '@prisma/client'
import { parseAgentListingFindingDecisions } from '@nessie/db'
import { Pool } from 'pg'

import { createThoughtService } from '../../../api/src/services/thoughts.js'
import { createAgentStoreRouteHarness, JUDGE_REASON, ORIGINAL_TEXT } from '../../../api/test/agent-store-fixture.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { resolveDisclosureViewer } from '../../src/run/execute/disclosure-viewer.js'
import { buildMemoryContext, retrieveRunRecall } from '../../src/run/execute/memory.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { admissionFor } from '../../src/run/memory-admission.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'

const qualifier = 'Exception: signed consent is mandatory above −125,50 Kč.'
const query = 'refund authorization'
const preparedText = query + '. ' + 'Find the signed order and retain its reference. '.repeat(90) + qualifier
const unavailable = /unavailable or its source is not readable/

runDatabaseTest('K20 installed learning stays with its version, receiving agent and current team', async (t) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  let fixture: Awaited<ReturnType<typeof createAgentStoreRouteHarness>> | undefined
  t.after(async () => {
    try { await fixture?.close() } finally { await pool.end(); await prisma.$disconnect() }
  })
  const calls: string[] = []
  const modelClient = new Proxy({ embeddingModel: 'synthetic-lexical' }, {
    get(target, property) {
      if (property === 'embeddingModel') return target.embeddingModel
      calls.push(String(property))
      throw new Error('K20 lexical checks cannot call a model')
    },
  }) as unknown as ModelClient
  const capture = { lexicalOnly: true, modelClient, pool }
  const f = await createAgentStoreRouteHarness(prisma, {
    prepareActor: actor => prepareLocalFixtureActor(prisma, actor),
    preparedText,
    thoughtService: createThoughtService({ pool, captureConfig: capture, searchConfig: capture }),
  })
  fixture = f
  const { listing, version, itemId } = f.listings.team
  const base = '/api/agent-store/listings/' + listing.slug
  const install = (name: string, learned = true, path = base) => f.app.inject({
    method: 'POST', url: path + '/install', payload: {
      name, visibility: 'team', modelTier: 'medium', apps: [], tools: [],
      include: { checklists: false, documents: false, learned, schedules: false },
    },
  })
  const installed = () => prisma.agentListingInstall.findMany({ where: { listingId: listing.id }, orderBy: { id: 'asc' } })
  const state = () => prisma.agentListing.findUniqueOrThrow({ where: { id: listing.id },
    select: { installCount: true, publishedVersionId: true, status: true } })
  const copies = () => prisma.thought.findMany({ where: { organizationId: f.ids.organizationId,
    metadata: { path: ['store', 'listingId'], equals: listing.id } }, orderBy: { id: 'asc' } })
  const reload = (agentId: string) => f.app.inject({ method: 'POST', url: '/api/agents/' + agentId + '/store/load-learned' })
  const withdraw = () => f.app.inject({ method: 'POST', url: base + '/withdraw' })

  // The same listing and install payload reach the real route in each selected team.
  f.as('orgOwner')
  const deniedBefore = await state()
  const deniedInstall = await install('Wrong selected team')
  assert.equal(deniedInstall.statusCode, 404, deniedInstall.body)
  assert.deepEqual(await state(), deniedBefore)
  assert.deepEqual(await installed(), [])
  assert.deepEqual(await copies(), [])
  assert.equal(await prisma.agent.count({ where: { name: 'Wrong selected team', organizationId: f.ids.organizationId } }), 0)
  f.as('orgOwner', f.ids.teamA)
  const switchedListing = await f.app.inject({ method: 'GET', url: base })
  assert.equal(switchedListing.statusCode, 200, switchedListing.body)
  f.as('owner')
  const first = await install('Refund Desk first')
  const second = await install('Refund Desk second')
  const omitted = await install('Refund Desk without learning', false)
  for (const response of [first, second, omitted]) assert.equal(response.statusCode, 201, response.body)
  const agentA = first.json().data.agentId as string
  const agentB = second.json().data.agentId as string
  const agentOmitted = omitted.json().data.agentId as string
  const installs = await installed()
  assert.equal(installs.length, 3)
  for (const row of installs) {
    assert.equal(row.versionId, version.id)
    assert.equal(row.teamId, f.ids.teamA)
    assert.equal(row.installedByUserId, f.people.owner.id)
    assert.equal(row.includeLearned, row.agentId !== agentOmitted)
  }
  const loaded = await copies()
  assert.equal(loaded.length, 2)
  const a = loaded.find(row => row.ownerId === agentA)!
  const b = loaded.find(row => row.ownerId === agentB)!
  assert.ok(a && b)
  for (const row of [a, b]) {
    assert.equal(row.privateToAgentId, row.ownerId)
    assert.equal(row.ownerType, 'agent')
    assert.equal(row.visibility, 'team')
    assert.equal(row.audienceId, f.ids.teamA)
    assert.equal(row.content, preparedText)
    assert.equal(row.memoryType, 'procedural')
    assert.deepEqual(row.metadata, {
      memory_origin: 'agent_store_install', kind: 'procedure', store: { listingId: listing.id, versionId: version.id, itemId },
      remember_admission: 'pending', remember_agent_id: row.ownerId, remember_asker_id: f.people.owner.id,
    })
  }
  const omittedReload = await reload(agentOmitted)
  assert.equal(omittedReload.statusCode, 200, omittedReload.body)
  assert.deepEqual(omittedReload.json().data.learned, { filed: 0, total: 0 })
  assert.deepEqual(await copies(), loaded)
  const sourceItem = await prisma.agentListingItem.findUniqueOrThrow({ where: { id: itemId } })
  assert.equal(sourceItem.sourceText, ORIGINAL_TEXT)
  const versionRow = await prisma.agentListingVersion.findUniqueOrThrow({
    where: { id: version.id },
    select: { findingDecisions: true },
  })
  assert.equal(parseAgentListingFindingDecisions(versionRow.findingDecisions).filter((d) => d.itemId === itemId).length, 1)

  const room = async (teamId: string, memberId: string) => {
    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
    return prisma.channel.create({ data: {
      label: 'Refund desk approval', slug: `refund-desk-${teamId}`, teamId, projectId: team.projectId,
      organizationId: f.ids.organizationId, members: { create: { userId: memberId } },
    } })
  }
  const primary = await room(f.ids.teamA, f.people.owner.id)
  const sibling = await room(f.people.admin.teamId, f.people.admin.id)
  await prisma.agentBinding.createMany({ data: [agentA, agentB, agentOmitted].map(agentId => ({ agentId, channelId: primary.id })) })
  const openRun = async (agentId: string, channel: typeof primary, background = false) => {
    const human = await prepareLocalFixtureActor(prisma, f.actor())
    const thread = await prisma.thread.create({ data: { channelId: channel.id, startedByUserId: human.actor.actorId } })
    const actorContext = background ? buildAgentActorContext({ agentId, channelId: channel.id, threadId: thread.id,
      organizationId: f.ids.organizationId, teamId: channel.teamId, projectId: channel.projectId, source: 'scheduled-trigger' }) : human
    const run = await prisma.run.create({ data: { agentId, threadId: thread.id, status: 'running' } })
    const runContext = {
      agent: { id: agentId, agentKind: 'shared', systemSlug: null },
      boundAgentIds: [agentId],
      channel: { ...channel, owningTeamId: channel.teamId },
      consumedSources: createConsumedSourceSink(),
      run,
      task: { id: randomUUID() },
    } as unknown as RunContext
    const body = { actorContext, interactive: !background }
    const live = background ? undefined
      : { kind: 'local' as const, organizationId: f.ids.organizationId, userId: actorContext.actor.actorId }
    const context = { actorContext, agentId, channel: runContext.channel, consumedSources: runContext.consumedSources,
      memoryCaptureConfig: capture, prisma, run, runContext } as unknown as BuiltinToolRuntimeContext
    return { context, async automatic() {
      return retrieveRunRecall({ prisma, searchConfig: capture }, runContext, body, query, live)
    }, async ask() {
      assert.ok(live)
      const viewer = await resolveDisclosureViewer(prisma, body as never, f.ids.organizationId, channel.teamId, live)
      assert.equal(viewer.kind, 'user')
      runContext.consumedSources.openRequestedReads({ messageId: randomUUID(), userId: live.userId,
        scopeKeys: new Set(viewer.scopes.map(scope => scope.scopeType + ':' + scope.scopeId)) })
    } }
  }
  const receipts = (runId: string, thoughtId?: string) => prisma.thoughtRecall.findMany({ where: { runId, thoughtId } })
  const read = async (run: Awaited<ReturnType<typeof openRun>>, id: string) => {
    const page = async (offset = 0) => JSON.parse(await runMemoryReadTool(run.context, { id, offset })) as {
      id: string; content: string; nextOffset: number | null; state: null; evidence: string
    }
    const head = await page()
    assert.equal(head.id, id)
    assert.equal(head.state, null)
    assert.match(head.evidence, /Reading is not proof/)
    assert.equal(head.nextOffset, 4000)
    const tail = await page(head.nextOffset)
    assert.equal(tail.nextOffset, null)
    assert.equal(head.content + tail.content, preparedText)
    assert.ok(tail.content.endsWith(qualifier))
    assert.equal((await receipts(run.context.run.id, id)).filter(row => row.appliedAt).length, 1)
  }
  const runA = await openRun(agentA, primary)
  const recallA = await runA.automatic()
  assert.deepEqual(recallA.memories.map(row => row.id), [a.id])
  const automatic = buildMemoryContext({ memories: recallA.memories }).text!
  assert.ok(automatic.includes(a.id))
  assert.match(automatic, /Installed procedure .*unverified/)
  assert.ok(buildMemoryContext({ memories: recallA.memories }).hasProcedureIndex)
  assert.ok(!automatic.includes(qualifier))
  await runA.ask()
  const deliberate = await runMemorySearchTool(runA.context, { query: a.id })
  assert.match(deliberate, /view=index/)
  assert.ok(!deliberate.includes(qualifier))
  assert.ok(!(await receipts(runA.context.run.id, a.id)).some(row => row.appliedAt))
  await read(runA, a.id)
  for (const value of [automatic, deliberate, preparedText]) {
    assert.ok(!value.includes(ORIGINAL_TEXT))
    assert.ok(!value.includes(JUDGE_REASON))
    assert.ok(!value.includes(JSON.stringify(sourceItem.sourceRef)))
  }
  const runB = await openRun(agentB, primary)
  assert.deepEqual((await runB.automatic()).memories.map(row => row.id), [b.id])
  await runB.ask()
  await assert.rejects(runMemoryReadTool(runB.context, { id: a.id }), unavailable)
  assert.deepEqual(await receipts(runB.context.run.id, a.id), [])
  await read(runB, b.id)

  const autonomous = await openRun(agentA, primary, true)
  assert.deepEqual((await autonomous.automatic()).memories.map(row => row.id), [a.id])
  await assert.rejects(runMemoryReadTool(autonomous.context, { id: b.id }), unavailable)
  assert.deepEqual(await receipts(autonomous.context.run.id, b.id), [])

  f.as('orgOwner')
  const siblingInstall = await install('Sibling organization listing', true,
    '/api/agent-store/listings/' + f.listings.organization.listing.slug)
  assert.equal(siblingInstall.statusCode, 201, siblingInstall.body)
  const siblingAgent = siblingInstall.json().data.agentId as string
  const siblingCopy = await prisma.thought.findFirstOrThrow({ where: { ownerId: siblingAgent, ownerType: 'agent' } })
  await prisma.agentBinding.create({ data: { agentId: siblingAgent, channelId: sibling.id } })
  const other = await openRun(siblingAgent, sibling)
  assert.deepEqual((await other.automatic()).memories.map(row => row.id), [siblingCopy.id])
  await other.ask()
  await assert.rejects(runMemoryReadTool(other.context, { id: a.id }), unavailable)
  assert.deepEqual(await receipts(other.context.run.id, a.id), [])
  await read(other, siblingCopy.id)
  const deniedReload = await reload(agentA)
  const deniedWithdrawal = await withdraw()
  assert.equal(deniedReload.statusCode, 404, deniedReload.body)
  assert.equal(deniedWithdrawal.statusCode, 404, deniedWithdrawal.body)
  assert.equal((await state()).status, 'listed')
  assert.deepEqual((await copies()).map(row => row.id), loaded.map(row => row.id))

  const input = { agentId: agentA, askerUserId: f.people.owner.id, runId: runA.context.run.id, teamId: f.ids.teamA,
    identity: { organizationId: randomUUID(), teamId: randomUUID(), subject: randomUUID(), tokenVersion: null } }
  const waiting = { id: a.id, audience_id: a.audienceId!, audience_type: a.audienceType, content: a.content,
    metadata: a.metadata as Record<string, unknown>, team_id: a.teamId! }
  const proposal = admissionFor(waiting, input)
  assert.ok(proposal)
  assert.equal(proposal.cohort.agentId, agentA)
  assert.equal(proposal.cohort.teamId, input.identity.teamId)
  assert.deepEqual(proposal.body.sources, [{ relation: 'supports', source: {
    epoch: 1, id: itemId, kind: 'artifact', revision: '1', rootId: version.id, scopeKey: 'team:' + f.ids.teamA,
  } }])
  assert.equal(admissionFor(waiting, { ...input, teamId: f.people.admin.teamId }), null)
  assert.equal((await prisma.thought.findUniqueOrThrow({ where: { id: a.id } })).deletedAt, null)

  f.as('owner')
  const returned = await withdraw()
  assert.equal(returned.statusCode, 204, returned.body)
  const afterWithdrawal = await state()
  assert.equal(afterWithdrawal.status, 'withdrawn')
  assert.equal(afterWithdrawal.publishedVersionId, version.id)
  const tooLate = await install('Withdrawn install')
  assert.equal(tooLate.statusCode, 404, tooLate.body)
  assert.deepEqual(await state(), afterWithdrawal)
  assert.deepEqual(await installed(), installs)
  assert.equal(await prisma.agent.count({ where: { name: 'Withdrawn install', organizationId: f.ids.organizationId } }), 0)
  const after = await openRun(agentA, primary)
  await read(after, a.id)
  // This is the local retirement operation used after public Remember authorization.
  const retire = (cohortAgentId: string) => forgetThoughtOfRecord({ cohortAgentId, userId: null,
    organizationId: f.ids.organizationId, teamId: f.ids.teamA, recordId: thoughtRecordId(a.id) }, pool)
  assert.equal(await retire(agentB), 0)
  assert.equal((await prisma.thought.findUniqueOrThrow({ where: { id: a.id } })).deletedAt, null)
  assert.equal(await retire(agentA), 1)
  const retry = await reload(agentA)
  assert.equal(retry.statusCode, 200, retry.body)
  assert.equal(retry.json().data.listing, null)
  assert.equal(retry.json().data.version, version.number)
  assert.equal(await retire(agentA), 0)
  const final = await copies()
  assert.equal(final.length, 2)
  const forgotten = final.find(row => row.id === a.id)
  assert.ok(forgotten?.deletedAt)
  assert.equal((forgotten.metadata as Record<string, unknown>).remember_admission, 'forgotten')
  assert.equal(final.find(row => row.id === b.id)?.deletedAt, null)
  const freshA = await openRun(agentA, primary)
  assert.deepEqual((await freshA.automatic()).memories, [])
  await assert.rejects(runMemoryReadTool(freshA.context, { id: a.id }), unavailable)
  assert.deepEqual(await receipts(freshA.context.run.id), [])
  await read(await openRun(agentB, primary), b.id)
  assert.deepEqual(calls, [])

  const receipt = (route: string, observations: Record<string, unknown>) =>
    t.diagnostic('catalogue ' + JSON.stringify({ pair: 'K20/' + route, observations: {
      listingId: listing.id, versionId: version.id, itemId, agentA, agentB, firstCopy: a.id, independentCopy: b.id, ...observations,
    } }))
  receipt('R05', { automaticRunId: runA.context.run.id, lexicalSelected: [a.id], deliberateIndex: true,
    appliedOnlyAfterBody: true, exactQualifier: qualifier, omittedAgentId: agentOmitted, independentRead: true })
  receipt('R13', { selectedTeamId: f.ids.teamA, siblingTeamId: f.people.admin.teamId, siblingInstall: deniedInstall.statusCode,
    sameOwnerEligibleListing: switchedListing.statusCode, siblingOwnCopy: siblingCopy.id,
    backgroundRunId: autonomous.context.run.id, deniedBackgroundReceipts: 0, deniedCrossAgentReceipts: 0,
    deniedSiblingReceipts: 0, independentRead: true })
  receipt('R14', { localCopyRead: true, exactArtifactCohort: proposal.cohort, wrongTeamProposal: null,
    remoteCalls: 0, independentRead: true })
  receipt('R17', { reviewedArtifact: true, pendingCopies: 2, unverifiedIndex: true, appliedOnlyAfterBody: true,
    exactQualifier: qualifier, independentRead: true })
  receipt('R28', { deniedReload: deniedReload.statusCode, deniedWithdrawal: deniedWithdrawal.statusCode,
    withdrawal: returned.statusCode, deniedInstall: tooLate.statusCode, wrongCohortLocalRetirement: 0,
    authorizedLocalRetirement: 1, retainedCopyRead: true, deniedRetiredReceipts: 0, retry: retry.statusCode, finalCopies: 2 })
})
