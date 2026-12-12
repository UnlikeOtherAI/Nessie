import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { supersedeMemory } from '../../../packages/memory/src/consolidation-filing.js'
import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySaveTool, runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { devRoom, paHome, withSeed } from './memory-gating-fixture.js'
import { insertMatrixThought } from './memory-catalogue-matrix-helper.js'
import { memoryIdsIn, toolRun } from './memory-tool-fixture.js'
import { runDatabaseTest } from './support.js'

const observe = (t: TestContext, pair: string, observations: Record<string, unknown>) => {
  t.diagnostic('catalogue ' + JSON.stringify({ pair, observations }))
}

type BodyPage = { id: string; content: string; nextOffset: number | null }

runDatabaseTest('R13 personal, room, project and same-org sibling-team scope isolation across 13 kinds', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    await prisma.organizationMember.updateMany({
      where: { organizationId: s.organizationId, userId: s.ceoId },
      data: { role: 'owner' },
    })
    const sibling = await prisma.thought.findUniqueOrThrow({
      where: { id: s.thoughts.otherTeam },
      select: { teamId: true, projectId: true },
    })
    assert.ok(sibling.teamId && sibling.projectId)
    const siblingChannel = await prisma.channel.create({
      data: {
        label: 'sibling-ops', members: { create: [{ userId: s.ceoId }, { userId: s.devId }] },
        organizationId: s.organizationId, projectId: sibling.projectId,
        slug: `sib-${randomUUID().slice(0, 8)}`, teamId: sibling.teamId, type: 'standard', visibility: 'public',
      },
    })
    const siblingAgent = await prisma.agent.create({
      data: { name: 'SiblingDocs', organizationId: s.organizationId, teamId: sibling.teamId },
    })
    await prisma.agentBinding.create({ data: { agentId: siblingAgent.id, channelId: siblingChannel.id } })
    const siblingSeed = {
      ...s, agentId: siblingAgent.id, devRoomId: siblingChannel.id,
      projectId: sibling.projectId, teamId: sibling.teamId,
    }

    const kinds = [
      { pair: 'K01/R13', tok: 'ScpK01', kind: 'preference' },
      { pair: 'K05/R13', tok: 'ScpK05', kind: 'template' },
      { pair: 'K10/R13', tok: 'ScpK10', kind: 'knowledge' },
      { pair: 'K11/R13', tok: 'ScpK11', kind: 'preference' },
      { pair: 'K12/R13', tok: 'ScpK12', kind: 'preference' },
      { pair: 'K13/R13', tok: 'ScpK13', kind: 'preference' },
      { pair: 'K14/R13', tok: 'ScpK14', kind: 'preference' },
      { pair: 'K21/R13', tok: 'ScpK21', kind: 'knowledge' },
      { pair: 'K22/R13', tok: 'ScpK22', kind: 'knowledge' },
      { pair: 'K23/R13', tok: 'ScpK23', kind: null },
      { pair: 'K24/R13', tok: 'ScpK24', kind: 'knowledge' },
      { pair: 'K25/R13', tok: 'ScpK25', kind: 'knowledge' },
      { pair: 'K27/R13', tok: 'ScpK27', kind: 'knowledge' },
    ] as const

    for (const sp of kinds) {
      const meta = sp.kind ? { kind: sp.kind } : {}
      const teamAId = await insertMatrixThought(pool, s, {
        content: `${sp.tok} TeamA allowed record.`, metadata: meta,
      })
      const financeTwin = await insertMatrixThought(pool, s, {
        audience: { id: s.financeRoomId, type: 'channel' },
        content: `${sp.tok} Finance private twin.`, metadata: meta,
        projectId: s.financeProjectId, sourceChannelId: s.financeRoomId, sourceAuthorId: s.cfoId,
      })
      const siblingTeamTwin = await insertMatrixThought(pool, s, {
        audience: { id: siblingChannel.id, type: 'channel' },
        content: `${sp.tok} SiblingTeamB twin.`, metadata: meta,
        ownerId: siblingAgent.id, projectId: sibling.projectId,
        sourceChannelId: siblingChannel.id, sourceAuthorId: s.ceoId, teamId: sibling.teamId,
      })
      const ceoPersonal = await insertMatrixThought(pool, s, {
        audience: { id: s.ceoId, type: 'user' },
        content: `${sp.tok} CEO personal DM secret.`, metadata: meta,
        ownerId: s.ceoId, ownerType: 'user', sourceChannelId: s.ceoPaDmId, sourceAuthorId: s.ceoId,
      })

      const devRun = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      devRun.context.memoryCaptureConfig!.lexicalOnly = true
      assert.deepEqual(memoryIdsIn(await runMemorySearchTool(devRun.context, { query: sp.tok, limit: 10 })), [teamAId])
      for (const denied of [financeTwin, siblingTeamTwin, ceoPersonal]) {
        await assert.rejects(runMemoryReadTool(devRun.context, { id: denied }), /unavailable|not readable/)
      }

      // Org owner in Team A: personal requested search sees owner's Team A scopes only, never sibling Team B;
      // room-bounded search (`live: false`) sees ONLY the public room record (excluding private financeRoom & CEO DM).
      const ownerTeamA = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.ceoId })
      ownerTeamA.context.memoryCaptureConfig!.lexicalOnly = true
      const ownerAHits = memoryIdsIn(await runMemorySearchTool(ownerTeamA.context, { query: sp.tok, limit: 10 }))
      assert.deepEqual(ownerAHits, [teamAId, financeTwin, ceoPersonal].sort())
      await assert.rejects(runMemoryReadTool(ownerTeamA.context, { id: siblingTeamTwin }), /unavailable|not readable/)

      const roomBoundedOwner = await toolRun(prisma, pool, s, devRoom(s), { live: false, userId: s.ceoId })
      roomBoundedOwner.context.memoryCaptureConfig!.lexicalOnly = true
      const roomBoundedHits = memoryIdsIn(
        await runMemorySearchTool(roomBoundedOwner.context, { query: sp.tok, limit: 10 }),
      )
      assert.deepEqual(roomBoundedHits, [teamAId], 'room-bounded search excludes private financeRoom, CEO DM and Team B')

      // Same org owner explicitly selecting sibling Team B sees Team B record and never Team A.
      const ownerTeamB = await toolRun(prisma, pool, siblingSeed, devRoom(siblingSeed), { live: true, userId: s.ceoId })
      ownerTeamB.context.memoryCaptureConfig!.lexicalOnly = true
      const ownerBHits = memoryIdsIn(await runMemorySearchTool(ownerTeamB.context, { query: sp.tok, limit: 10 }))
      assert.deepEqual(ownerBHits, [siblingTeamTwin])
      await assert.rejects(runMemoryReadTool(ownerTeamB.context, { id: teamAId }), /unavailable|not readable/)

      observe(t, sp.pair, { teamAId, siblingTeamTwin, financeTwinDenied: true,
        ownerTeamAIsolated: true, ownerSiblingTeamSelectionIsolated: true, ceoPersonalDenied: true })
    }
  })
})

runDatabaseTest('R14 local cohort isolation and fail-closed disconnected Remember gate across 8 kinds', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const specs = [
      { pair: 'K01/R14', tok: 'CohK01', kind: 'preference' },
      { pair: 'K08/R14', tok: 'CohK08', kind: 'constraint' },
      { pair: 'K10/R14', tok: 'CohK10', kind: 'knowledge' },
      { pair: 'K11/R14', tok: 'CohK11', kind: 'preference' },
      { pair: 'K12/R14', tok: 'CohK12', kind: 'preference' },
      { pair: 'K13/R14', tok: 'CohK13', kind: 'preference' },
      { pair: 'K14/R14', tok: 'CohK14', kind: 'preference' },
      { pair: 'K18/R14', tok: 'CohK18', kind: 'knowledge' },
    ] as const

    for (const sp of specs) {
      const personalDev = await insertMatrixThought(pool, s, {
        audience: { id: s.devId, type: 'user' },
        content: `${sp.tok} Dev personal cohort.`,
        metadata: { kind: sp.kind, subject: 'person', subject_user_id: s.devId },
        ownerId: s.devId, ownerType: 'user', sourceChannelId: s.devPaDmId, sourceAuthorId: s.devId,
      })
      const otherAgentPrivate = await insertMatrixThought(pool, s, {
        content: `${sp.tok} PA private cohort.`,
        metadata: { kind: sp.kind }, privateToAgentId: s.paAgentId,
      })
      // Otherwise readable devRoom row carrying real `remember_revision_id` must fail closed offline.
      const localUnlinked = await insertMatrixThought(pool, s, {
        content: `${sp.tok} Local unlinked control in devRoom.`, metadata: { kind: sp.kind },
      })
      const linkedOffline = await insertMatrixThought(pool, s, {
        content: `${sp.tok} Linked Remember record in devRoom.`,
        metadata: { kind: sp.kind, remember_revision_id: randomUUID() },
      })

      const devPaRun = await toolRun(prisma, pool, s, paHome(s.devPaDmId), { live: true, userId: s.devId })
      const devPaRead = JSON.parse(await runMemoryReadTool(devPaRun.context, { id: personalDev })) as BodyPage
      assert.equal(devPaRead.id, personalDev)

      const ceoPaRun = await toolRun(prisma, pool, s, paHome(s.ceoPaDmId), { live: true, userId: s.ceoId })
      await assert.rejects(runMemoryReadTool(ceoPaRun.context, { id: personalDev }), /unavailable|not readable/)

      const roomAgentRun = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      const unlinkedPage = JSON.parse(await runMemoryReadTool(roomAgentRun.context, { id: localUnlinked })) as BodyPage
      assert.equal(unlinkedPage.id, localUnlinked)
      await assert.rejects(
        runMemoryReadTool(roomAgentRun.context, { id: otherAgentPrivate }),
        /unavailable|not readable/,
      )
      await assert.rejects(
        runMemoryReadTool(roomAgentRun.context, { id: linkedOffline }),
        /linked memory service is unavailable|unavailable/i,
      )

      observe(t, sp.pair, { personalDev, localUnlinkedReadable: true, personalIsolated: true,
        otherAgentDenied: true, disconnectedRememberFailedClosed: true })
    }
  })
})

runDatabaseTest('R15 same-session mid-run audience revocation across K01, K11, K12, K21, K22 and K25', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const specs = [
      { pair: 'K01/R15', tok: 'RevK01', kind: 'preference' },
      { pair: 'K11/R15', tok: 'RevK11', kind: 'preference' },
      { pair: 'K12/R15', tok: 'RevK12', kind: 'preference' },
      { pair: 'K21/R15', tok: 'RevK21', kind: 'knowledge' },
      { pair: 'K22/R15', tok: 'RevK22', kind: 'knowledge' },
      { pair: 'K25/R15', tok: 'RevK25', kind: 'knowledge' },
    ] as const
    const finRoom = { agentKind: 'shared' as const, channelId: s.financeRoomId, systemChannelType: null }
    const seeded: Array<{ id: string; pair: string; tok: string }> = []
    for (const sp of specs) {
      const id = await insertMatrixThought(pool, s, {
        audience: { id: s.financeRoomId, type: 'channel' },
        content: `${sp.tok} channel fact. ` + 'Line '.repeat(900) + `END-${sp.tok}`,
        metadata: { kind: sp.kind },
        projectId: s.financeProjectId, sourceChannelId: s.financeRoomId, sourceAuthorId: s.cfoId,
      })
      seeded.push({ id, pair: sp.pair, tok: sp.tok })
    }

    const sameSession = await toolRun(prisma, pool, s, finRoom, { live: true, userId: s.ceoId })
    sameSession.context.memoryCaptureConfig!.lexicalOnly = true
    const proofs = new Map<string, { hash: string; id: string; kind: string; version?: string }>()
    for (const item of seeded) {
      const p1 = JSON.parse(await runMemoryReadTool(sameSession.context, { id: item.id })) as BodyPage
      assert.equal(p1.nextOffset, 4000)
      const proof = sameSession.sink.admittedVersions!().find(src => src.kind === 'thought' && src.id === item.id)
      assert.ok(proof?.hash)
      proofs.set(item.pair, proof)
    }

    // Revoke grants mid-session and exercise the EXACT SAME finance-room run context.
    await prisma.channelMember.deleteMany({ where: { channelId: s.financeRoomId, userId: s.ceoId } })
    await prisma.projectMember.deleteMany({ where: { projectId: s.financeProjectId, userId: s.ceoId } })

    const admittedControl = await toolRun(prisma, pool, s, finRoom, { live: true, userId: s.cfoId })
    const deps = {
      prisma, searchConfig: { pool, modelClient: sameSession.context.memoryCaptureConfig!.modelClient },
    } as never

    for (const item of seeded) {
      await assert.rejects(
        runMemoryReadTool(sameSession.context, { id: item.id, offset: 4000 }),
        /unavailable|not readable/,
      )
      assert.equal(memoryIdsIn(await runMemorySearchTool(sameSession.context, { query: item.tok })).length, 0)
      await assert.rejects(
        authorizeMemorySource(deps, { actorContext: sameSession.context.actorContext } as never,
          sameSession.run, proofs.get(item.pair)! as never),
        /changed|withdrawn|readable|unavailable|denied/i,
      )
      const cfoP2 = JSON.parse(
        await runMemoryReadTool(admittedControl.context, { id: item.id, offset: 4000 }),
      ) as BodyPage
      assert.ok(cfoP2.content.endsWith(`END-${item.tok}`))
      observe(t, item.pair, { id: item.id, firstPageAdmitted: true, sameSessionRevocationDenied: true,
        revokedProofRejected: true, admittedReaderContinued: true })
    }
  })
})

runDatabaseTest('K21 publication snapshots, source isolation and K22 copy/forget lifecycle (R16, R24, R28)', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const privateSourceId = await insertMatrixThought(pool, s, {
      audience: { id: s.financeRoomId, type: 'channel' },
      content: 'PrivateSourceK21: weekly_total=17; private_note=CONFIDENTIAL_BONUS_999.',
      projectId: s.financeProjectId, sourceChannelId: s.financeRoomId, sourceAuthorId: s.ceoId,
    })
    const postedCopyId = await insertMatrixThought(pool, s, {
      audience: { id: s.devRoomId, type: 'channel' },
      content: 'PublishedCopyK21: Weekly review total = 17.',
      metadata: { kind: 'knowledge', publication_snapshot: true },
      sourceChannelId: s.devRoomId, sourceAuthorId: s.ceoId,
    })

    await prisma.thought.update({
      where: { id: privateSourceId },
      data: { content: 'PrivateSourceK21: weekly_total=29; private_note=CONFIDENTIAL_BONUS_999.' },
    })

    const devRun = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    devRun.context.memoryCaptureConfig!.lexicalOnly = true
    assert.deepEqual(memoryIdsIn(await runMemorySearchTool(devRun.context, { query: 'PublishedCopyK21' })), [postedCopyId])
    const readCopy = JSON.parse(await runMemoryReadTool(devRun.context, { id: postedCopyId })) as BodyPage
    assert.match(readCopy.content, /total = 17/)
    assert.ok(!readCopy.content.includes('CONFIDENTIAL_BONUS_999'))
    assert.equal(memoryIdsIn(await runMemorySearchTool(devRun.context, { query: 'CONFIDENTIAL_BONUS_999' })).length, 0)
    await assert.rejects(runMemoryReadTool(devRun.context, { id: privateSourceId }), /unavailable|not readable/)

    await prisma.thought.update({
      where: { id: privateSourceId },
      data: { deletedAt: new Date(), metadata: { remember_admission: 'forgotten' } },
    })
    const afterForgetCopy = JSON.parse(await runMemoryReadTool(devRun.context, { id: postedCopyId })) as BodyPage
    assert.equal(afterForgetCopy.content, readCopy.content)

    observe(t, 'K21/R16', { privateSourceId, postedCopyId, sourceMutatedAfterPublish: true,
      postedSnapshotPreserved: true, privateSourceDenied: true })
    observe(t, 'K21/R24', { postedCopyId, privateSourceDeniedInSearchAndRead: true })
    observe(t, 'K21/R28', { privateSourceRetired: true, independentDestinationCopyReadable: true })

    const ctxV1 = await insertMatrixThought(pool, s, {
      content: 'WorkingCtxK22 v1: hold release until QA signs.', metadata: { kind: 'knowledge' },
    })
    const ctxV2 = await insertMatrixThought(pool, s, {
      content: 'WorkingCtxK22 v2: QA signed, ready for staging.', metadata: { kind: 'knowledge' },
    })
    await supersedeMemory(pool, { thoughtId: ctxV1, supersededBy: ctxV2 })
    const independentDest = await insertMatrixThought(pool, s, {
      content: 'IndependentDestK22: staging deployment note.', metadata: { kind: 'knowledge' },
    })
    await prisma.thought.update({
      where: { id: ctxV2 },
      data: { deletedAt: new Date(), metadata: { kind: 'knowledge', remember_admission: 'forgotten' } },
    })

    const freshRun = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    freshRun.context.memoryCaptureConfig!.lexicalOnly = true
    assert.equal(memoryIdsIn(await runMemorySearchTool(freshRun.context, { query: 'WorkingCtxK22' })).length, 0)
    await assert.rejects(runMemoryReadTool(freshRun.context, { id: ctxV1 }), /unavailable|not readable/)
    await assert.rejects(runMemoryReadTool(freshRun.context, { id: ctxV2 }), /unavailable|not readable/)
    const destPage = JSON.parse(await runMemoryReadTool(freshRun.context, { id: independentDest })) as BodyPage
    assert.match(destPage.content, /staging deployment note/)
    observe(t, 'K22/R28', { ctxV1, ctxV2, forgottenExcludedFromFreshRun: true, independentDestReadable: true })
  })
})

runDatabaseTest('R19 degraded vectors, warm-slot updates and fresh-reader recovery (K14, K21, K22)', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const { context: writer } = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    const oldSave = await runMemorySaveTool(writer, { kind: 'preference', content: 'FormatK14R19: table format.' })
    const oldFmtId = /memory ([a-f0-9-]{36})/.exec(oldSave)?.[1]
    assert.ok(oldFmtId)
    const newSave = await runMemorySaveTool(writer, { kind: 'preference', content: 'FormatK14R19: bullet format.' })
    const newFmtId = /memory ([a-f0-9-]{36})/.exec(newSave)?.[1]
    assert.ok(newFmtId)
    await supersedeMemory(pool, { thoughtId: oldFmtId, supersededBy: newFmtId })
    const freshK14 = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
    freshK14.context.memoryCaptureConfig!.lexicalOnly = true
    assert.deepEqual(memoryIdsIn(await runMemorySearchTool(freshK14.context, { query: 'FormatK14R19' })), [newFmtId])
    observe(t, 'K14/R19', { oldFmtId, newFmtId, freshReaderSeesUpdatedFormat: true })

    for (const sp of [
      { pair: 'K21/R19', tok: 'NoVecK21' },
      { pair: 'K22/R19', tok: 'NoVecK22' },
    ]) {
      const id = await insertMatrixThought(pool, s, {
        content: `${sp.tok} readable row without vector.`, embedding: null, metadata: { kind: 'knowledge' },
      })
      const hidden = await insertMatrixThought(pool, s, {
        audience: { id: s.financeRoomId, type: 'channel' },
        content: `${sp.tok} hidden row without vector.`, embedding: null,
        projectId: s.financeProjectId, sourceChannelId: s.financeRoomId, sourceAuthorId: s.cfoId,
      })
      const fresh = await toolRun(prisma, pool, s, devRoom(s), { live: true, userId: s.devId })
      const hybridHits = memoryIdsIn(await runMemorySearchTool(fresh.context, { query: sp.tok }))
      assert.ok(hybridHits.includes(id))
      assert.ok(!hybridHits.includes(hidden))
      fresh.context.memoryCaptureConfig!.lexicalOnly = true
      const lexHits = memoryIdsIn(await runMemorySearchTool(fresh.context, { query: sp.tok }))
      assert.deepEqual(lexHits, [id])
      observe(t, sp.pair, { id, missingVectorRecovered: true, hiddenExcluded: true })
    }
  })
})
