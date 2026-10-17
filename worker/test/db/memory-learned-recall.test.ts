import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { recallMemories } from '../../src/run/execute/memory.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { createRememberStandIn } from './remember-fixture.js'
import { runDatabaseTest } from './support.js'
import { actorContext, insertRoomThought, insertThought, liveEntitlementsFor, personal, recallDeps, recallIn, roomContext, shared, subjectOf, withSeed, type Team } from './memory-learned-fixture.js'

runDatabaseTest('a card slot loads for the asker in a shared room; their other entries only where the room may read them', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    // A service that hands back every entry, whatever places it was sent.
    const remember = createRememberStandIn({ leak: true })
    remember.add({
      cardSlot: 'form_of_address', cohort: personal(s, s.ceoId, s.a), markdown: 'Call me Petra.',
      role: 'preference', scopeKeys: [`user:${s.ceoId}`],
    })
    remember.add({
      cardSlot: null, cohort: personal(s, s.ceoId, s.a), markdown: 'Petra wants the finance numbers first.',
      role: 'preference', scopeKeys: [`channel:${s.financeRoomId}`],
    })
    remember.add({
      cardSlot: null, cohort: personal(s, s.ceoId, s.a), markdown: 'Petra reviews pull requests on Mondays.',
      role: 'preference', scopeKeys: [`channel:${s.a.roomId}`],
    })
    const sink = createConsumedSourceSink()
    const ceo = await recallIn(prisma, pool, s, { learnedMemory: remember.service, sink, team: s.a, userId: s.ceoId })
    assert.match(ceo.learnedContext ?? '', /form of address: Call me Petra\./u)
    assert.match(ceo.learnedContext ?? '', /pull requests on Mondays/u)
    assert.doesNotMatch(ceo.learnedContext ?? '', /finance numbers/u, 'the room may not read the finance room')
    const card = remember.requests.find((request) => request.endpoint === 'card')
    const sent = (card?.body.filters as { scopeKeys: string[] }).scopeKeys
    assert.ok(sent.includes(`channel:${s.a.roomId}`))
    assert.ok(!sent.includes(`channel:${s.financeRoomId}`) && !sent.includes(`user:${s.ceoId}`), 'only the room\'s places')
    assert.equal(card?.binding?.subject, subjectOf(s.ceoId))
    // The loaded entry's source enters the run; the slot carries none, and nothing of finance.
    assert.ok(sink.list().some((scope) => scope.scopeId === s.a.roomId))
    assert.ok(!sink.list().some((scope) => scope.scopeId === s.financeRoomId || scope.scopeType === 'user'))

    const dev = await recallIn(prisma, pool, s, { learnedMemory: remember.service, team: s.a, userId: s.devId })
    assert.doesNotMatch(dev.learnedContext ?? '', /Petra/u, 'the slots are the asker\'s own')
  })
})

runDatabaseTest('a discovered memory passes the room\'s gate as its thought does, and never reaches another team', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    // A service that hands back every memory, whatever team or places it was sent.
    const remember = createRememberStandIn({ leak: true })
    const admitted = async (room: { id: string; team: Team }, content: string, matching = false) => {
      const thoughtId = await insertThought(pool, s, room, content, matching)
      return remember.add({
        cardSlot: null, cohort: shared(s, room.team), markdown: content, recordId: `nessie-thought:${thoughtId}`,
        role: 'procedure', scopeKeys: [`channel:${room.id}`],
      })
    }
    const roomA = { id: s.a.roomId, team: s.a }
    // Ranked by the service, not found by the thought search: what learned recall adds.
    const deploys = await admitted(roomA, 'Team A deploys on Thursdays.')
    // Admitted from a thought the room's own search also recalls: loaded once.
    const reviews = await admitted(roomA, 'Reviews need two approvals.', true)
    // From the locked finance room, which the developers' room may not read.
    const finance = await admitted({ id: s.financeRoomId, team: s.a }, 'Finance closes the books on the fifth.')
    // Nothing Nessie can place: a room's automatic recall never takes it.
    const unplaced = remember.add({
      cardSlot: null, cohort: shared(s, s.a), markdown: 'Team A uses trunk-based development.',
      role: 'procedure', scopeKeys: [`channel:${s.a.roomId}`],
    })
    const privateSourceThought = await insertThought(pool, s, roomA, 'A shared audience with a private source.', true)
    await pool.query(
      `INSERT INTO thought_disclosure_sources (thought_id, organization_id, source_channel_id, source_author_user_id)
       VALUES ($1, $2, $3, $4)`,
      [privateSourceThought, s.organizationId, s.financeRoomId, s.ceoId],
    )
    const privateSource = remember.add({
      cardSlot: null, cohort: shared(s, s.a), markdown: 'Finance only: a secret.',
      recordId: `nessie-thought:${privateSourceThought}`, role: 'procedure', scopeKeys: [`channel:${s.a.roomId}`],
    })

    const sink = createConsumedSourceSink()
    const inA = await recallIn(prisma, pool, s, { learnedMemory: remember.service, sink, team: s.a, userId: s.ceoId })
    const loaded = inA.learnedContext ?? ''
    assert.match(loaded, new RegExp(`Thursdays.*\\[memory ${deploys.revisionId}\\]`, 'u'))
    assert.ok(inA.memories.some((memory) => memory.content === 'Reviews need two approvals.'))
    assert.doesNotMatch(loaded, new RegExp(reviews.revisionId, 'u'), 'deduplicated by its thought')
    assert.doesNotMatch(loaded, /closes the books/u, 'not even for the CEO, who may open finance')
    assert.doesNotMatch(loaded, /trunk-based/u)
    assert.ok(!sink.list().some((scope) => scope.scopeId === s.financeRoomId))
    const discover = remember.requests.find((request) => request.endpoint === 'discover')
    const sent = (discover?.body.filters as { scopeKeys: string[] }).scopeKeys
    assert.ok(sent.includes(`channel:${s.a.roomId}`) && !sent.includes(`channel:${s.financeRoomId}`))
    // Use is reported after the fact, for what was loaded, never awaited by the run.
    await new Promise((resolve) => setTimeout(resolve, 300))
    const used = remember.requests.filter((request) => request.endpoint === 'use')
    const usedIds = used.map((request) => request.body.revisionId).sort()
    assert.deepEqual(usedIds, [deploys.revisionId, reviews.revisionId].sort())
    assert.ok(used.every((request) => request.body.kind === 'retrieved' && typeof request.body.bundleHash === 'string'))

    // A search the developer asks for takes what was found in places they may open.
    const asked = await recallMemories(recallDeps(prisma, pool, remember.service), roomContext(s, s.a), {
      actorContext: actorContext(s, s.devId, s.a),
    } as never, 'how do we work', await liveEntitlementsFor(prisma, s, s.devId, s.a), {
      requestedBy: { messageId: randomUUID(), scopeKeys: new Set(), userId: s.devId },
    })
    const askedIds = (asked.learned?.descriptors ?? []).map((descriptor) => descriptor.revisionId)
    assert.ok(askedIds.includes(unplaced.revisionId), 'a requested search may return a memory without a Nessie thought')
    assert.ok(askedIds.includes(deploys.revisionId), 'the live-authorized channel thought remains searchable by its reader')
    assert.ok(!askedIds.includes(finance.revisionId), 'the developer may not open finance')
    assert.ok(!askedIds.includes(privateSource.revisionId), 'an allowed audience cannot carry an unreadable private source')
    assert.ok(!asked.memories.some((memory) => memory.id === privateSourceThought),
      'ordinary thought search also refuses an unreadable private source')

    const inB = await recallIn(prisma, pool, s, { learnedMemory: remember.service, team: s.b, userId: s.devId })
    assert.ok(remember.requests.some((request) => request.endpoint === 'discover' && request.binding?.teamId === s.b.uoaTeamId))
    assert.equal(inB.learnedContext, null, 'team A\'s memories never reach team B')

    // A session in team A answering in team B's room asks the service nothing.
    const before = remember.requests.length
    const crossed = await recallIn(prisma, pool, s, {
      learnedMemory: remember.service, sessionTeam: s.a, team: s.b, userId: s.devId,
    })
    assert.equal(crossed.learnedContext, null)
    assert.equal(remember.requests.length, before)
  })
})

runDatabaseTest('recall proceeds without the service when it does not answer in time', async (t) => {
  await withSeed(t, async (prisma, pool, s) => {
    const remember = createRememberStandIn({ budgetMs: 50, delayMs: 3_000 })
    remember.add({
      cardSlot: 'tone', cohort: personal(s, s.devId, s.a), markdown: 'Keep it short.', role: 'preference', scopeKeys: [],
    })
    const thoughtId = await insertRoomThought(pool, s, s.a, 'Stand-ups are at nine.')
    const started = Date.now()
    const recall = await recallIn(prisma, pool, s, { learnedMemory: remember.service, team: s.a, userId: s.devId })
    assert.ok(Date.now() - started < 2_500, 'the run did not wait for the service')
    assert.equal(recall.learnedContext, null)
    assert.ok(recall.memories.some((memory) => memory.id === thoughtId), 'thought recall is untouched')
  })
})
