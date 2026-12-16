import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { LearningTokenTypes } from '@remember-ninja/learning'
import { createRememberClient, memoryEditGrant, thoughtRecordId, MEMORY_PAIRING_PROBE, memoryLearnGrant, rememberContentHash } from '@nessie/memory'
import type { RememberCohort } from '@nessie/schemas'
import { NESSIE_ISSUER, REMEMBER_ORIGIN, revisionOf, signAsRemember, strangerKey,
  testRememberConnection } from './remember-stub.js'
import { organizationId, teamA, teamB, ana, agentId, otherAgentId, chanA, chanSecret, chanB,
  EXT_ORG, EXT_A, EXT_B, SUBJECT, personal, shared, harness, readableFor, type Harness } from './agent-memories-route-fixture.js'

const seed = (stub: Harness['stub']) => ({
  slot: stub.add(revisionOf({ cardSlot: 'form_of_address', cohort: personal(EXT_A), markdown: 'Call me Ana.', role: 'preference', scopeKeys: [`user:${ana}`] })),
  entry: stub.add(revisionOf({ cohort: personal(EXT_A), markdown: 'Prefers answers as tables.', role: 'preference', scopeKeys: [`channel:${chanA}`] })),
  learned: stub.add(revisionOf({ cohort: personal(EXT_A, agentId), markdown: 'Ana\'s sprint ends on Friday.', scopeKeys: [`channel:${chanA}`] })),
  deploy: stub.add(revisionOf({ cohort: shared(EXT_A), markdown: 'Deploy with the release checklist.', scopeKeys: [`channel:${chanA}`] })),
  secret: stub.add(revisionOf({ cohort: shared(EXT_A), markdown: 'Q3 spend was 1.2M.', scopeKeys: [`channel:${chanSecret}`] })),
  procedure: stub.add(revisionOf({ cohort: shared(EXT_A, otherAgentId), markdown: 'To publish a doc: draft, link the ticket.', role: 'procedure', scopeKeys: [`team:${teamA}`] })),
  roadmap: stub.add(revisionOf({ cohort: shared(EXT_B), markdown: 'Team B roadmap: ship billing.', scopeKeys: [`channel:${chanB}`] })),
})

const texts = (items: { text: string }[]) => items.map((item) => item.text)

test('the connection says it is not set up, and Check connection says so for both legs', async t => {
  const { app } = await harness(t, { configured: false })
  const status = await app.inject({ method: 'GET', url: '/api/v1/agents/memory/connection' })
  assert.deepEqual(status.json().data, { configured: false, identityReady: true, service: null })
  const check = (await app.inject({ method: 'POST', url: '/api/v1/agents/memory/connection/check' })).json().data
  assert.deepEqual([check.read, check.write], [{ failure: 'not_configured', ok: false }, { failure: 'not_configured', ok: false }])
})

test('Check connection proves a read and a write as the person, each through the source callback', async t => {
  const { app, stub } = await harness(t)
  const check = (await app.inject({ method: 'POST', url: '/api/v1/agents/memory/connection/check' })).json().data
  assert.deepEqual([check.read, check.write], [{ failure: null, ok: true }, { failure: null, ok: true }])
  const byEndpoint = Object.fromEntries(stub.requests.map((request) => [request.endpoint, request]))
  assert.equal(byEndpoint.health?.binding?.operation, 'memory.read')
  assert.equal(byEndpoint.writeHealth?.binding?.operation, 'memory.write')
  assert.equal(byEndpoint.health?.binding?.subject, SUBJECT)
  assert.equal(byEndpoint.health?.binding?.localTeamId, teamA)
  assert.deepEqual(stub.callbacks.map((callback) => callback.status), [200, 200])
  assert.equal(stub.revisions.length, 0, 'a connection check writes no memory')
})

test('a memory service that does not share this Nessie\'s secret is not paired, and nothing is asked of it', async t => {
  const { app, stub } = await harness(t, { paired: false })
  const check = (await app.inject({ method: 'POST', url: '/api/v1/agents/memory/connection/check' })).json().data
  assert.deepEqual([check.read, check.write], [{ failure: 'not_paired', ok: false }, { failure: 'not_paired', ok: false }])
  assert.deepEqual(stub.callbacks, [], 'an unverified request never reaches the source check')
  const list = await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories?scope=personal` })
  assert.equal(list.statusCode, 502)
  assert.equal(list.json().error.code, 'MEMORY_NOT_PAIRED')
})

test('the pairing check proves both services reach and verify each other, for no person, and discloses nothing', async t => {
  const { stub } = await harness(t)
  seed(stub)
  const client = createRememberClient({ connection: testRememberConnection, fetch: stub.fetch })
  await client.probe()
  const probe = stub.requests.at(-1)!
  assert.equal(probe.endpoint, 'health')
  assert.equal(probe.binding?.subject, MEMORY_PAIRING_PROBE)
  assert.equal(probe.binding?.operation, 'memory.read')
  const decision = stub.callbacks.at(-1)!.decision!
  assert.deepEqual([decision.allowedRevisionIds, decision.allowedSources, decision.admission,
    decision.mayForget, decision.mayProcess],
    [[], [], null, false, false], 'the answer to a probe allows nothing')
  const unpaired = createRememberClient({ connection: { ...testRememberConnection, key: strangerKey },
    fetch: stub.fetch })
  await assert.rejects(unpaired.probe(), (error: { failure?: string }) => error.failure === 'not_paired')
})

test('a probe grant never opens a memory: it is refused the moment it names a person, a write or a source', async t => {
  const { app, stub } = await harness(t)
  const revision = seed(stub).deploy
  const seconds = Math.floor(Date.now() / 1000)
  const { rememberRequestHash } = await import('@nessie/memory')
  const ask = async (change: { binding?: Record<string, unknown>; revisionSources?: unknown[]; cohort?: unknown }) => {
    const binding = {
      agentId: MEMORY_PAIRING_PROBE, bodyHash: 'a'.repeat(64), destinationId: `probe:${MEMORY_PAIRING_PROBE}`,
      grantId: `probe.${randomUUID()}`, localOrganizationId: MEMORY_PAIRING_PROBE, localTeamId: MEMORY_PAIRING_PROBE,
      operation: 'memory.read', organizationId: MEMORY_PAIRING_PROBE, requestId: 'req', runId: null,
      subject: MEMORY_PAIRING_PROBE, teamId: MEMORY_PAIRING_PROBE, tokenVersion: 0, ...change.binding,
    }
    const body = { binding, cohort: change.cohort ?? null, processorId: null,
      revisionSources: change.revisionSources ?? [], sources: [] }
    const requestHash = rememberRequestHash(body)
    return app.inject({
      headers: { 'x-remember-source-request': signAsRemember({ aud: NESSIE_ISSUER, exp: seconds + 30, iat: seconds,
        iss: REMEMBER_ORIGIN, jti: randomUUID(), requestHash, sub: binding.subject }) },
      method: 'POST', payload: { ...body, requestHash }, url: '/api/internal/remember/source-authorize',
    })
  }
  assert.equal((await ask({})).statusCode, 200)
  assert.equal((await ask({ binding: { subject: SUBJECT } })).statusCode, 403, 'a probe is never a person')
  assert.equal((await ask({ binding: { operation: 'memory.write' } })).statusCode, 403, 'a probe never writes')
  assert.equal((await ask({ cohort: revision.cohort })).statusCode, 403, 'a probe names no cohort')
  assert.equal((await ask({ revisionSources: [{ cohort: revision.cohort, revisionId: revision.revisionId,
    sources: revision.evidence.map((evidence) => evidence.source) }] })).statusCode, 403, 'a probe names no memory')
})

test('the personal list leads with the card and continues with what was learned, inside the readable places', async t => {
  const { app, stub } = await harness(t)
  seed(stub)
  const list = (await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories?scope=personal` })).json().data
  assert.deepEqual(texts(list.card.slots), ['Call me Ana.'])
  assert.equal(list.card.slots[0].slot, 'form_of_address')
  assert.deepEqual(texts(list.card.entries), ['Prefers answers as tables.'])
  assert.deepEqual(texts(list.records), ['Ana\'s sprint ends on Friday.'], 'a card entry is not listed twice')
  const discover = stub.requests.find((request) => request.endpoint === 'discover')!
  assert.deepEqual((discover.body.filters as { scopeKeys: string[] }).scopeKeys, readableFor(teamA))
  assert.equal(discover.binding?.teamId, EXT_A)
  assert.equal(discover.body.mode, 'inspection')
})

test('the shared list hides a memory learned where the person cannot look, and another team\'s', async t => {
  const { app, stub } = await harness(t)
  seed(stub)
  const list = (await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories?scope=shared` })).json().data
  assert.equal(list.card, null)
  assert.deepEqual(texts(list.records).sort(), ['Deploy with the release checklist.', 'To publish a doc: draft, link the ticket.'])
  assert.equal(list.records.find((item: { text: string }) => item.text.startsWith('To publish')).otherAgent, true)
})

test('inspecting names the places a memory was learned, and who may change it', async t => {
  const { app, stub } = await harness(t)
  const memories = seed(stub)
  const detail = (await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories/${memories.deploy.revisionId}` })).json().data
  assert.equal(detail.markdown, 'Deploy with the release checklist.')
  assert.deepEqual(detail.sources, [{ count: 1, href: `/channels/${chanA}`, kind: 'channel', label: 'general' }])
  assert.deepEqual([detail.canEdit, detail.canForget, detail.otherAgent], [true, true, false])
  const lesson = (await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories/${memories.procedure.revisionId}` })).json().data
  assert.deepEqual([lesson.canEdit, lesson.otherAgent], [false, true], 'another agent\'s lesson is changed through that agent')
})

test('a memory from a place the person cannot open does not exist for them', async t => {
  const { app, stub } = await harness(t)
  const memories = seed(stub)
  const response = await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories/${memories.secret.revisionId}` })
  assert.equal(response.statusCode, 404)
  assert.equal(response.json().error.code, 'MEMORY_NOT_FOUND')
  assert.deepEqual(stub.callbacks.at(-1)?.decision?.allowedRevisionIds, [])
})

test('editing saves a draft revision of the version the person read; the agent keeps using the old one', async t => {
  const { app, stub } = await harness(t)
  const memories = seed(stub)
  const response = await app.inject({
    method: 'POST',
    payload: { markdown: 'Prefers answers as short tables.', requestId: randomUUID() },
    url: `/api/v1/agents/${agentId}/memories/${memories.entry.revisionId}/revisions`,
  })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().data.state, 'draft')
  assert.deepEqual(stub.requests.map((request) => request.endpoint).slice(-3), ['materialise', 'fence', 'admit'])
  const fence = stub.requests.at(-2)!
  const admit = stub.requests.at(-1)!
  assert.equal(fence.maintenance?.teamId, EXT_A, 'maintenance signs the original external team, not local teamA')
  assert.deepEqual(fence.body.cohort, memories.entry.cohort)
  assert.deepEqual(admit.body.cohort, memories.entry.cohort)
  assert.deepEqual((admit.body.proposal as { evidence: unknown }).evidence, memories.entry.evidence)
  assert.equal(fence.body.reviewId, admit.body.reviewId)
  assert.deepEqual(fence.body.window, admit.body.window)
  const draft = stub.revisions.at(-1)!
  assert.deepEqual([draft.markdown, draft.state, draft.parentRevisionId], ['Prefers answers as short tables.', 'candidate', memories.entry.revisionId])
  const decision = stub.callbacks.at(-1)!.decision!
  assert.deepEqual(
    [decision.admission?.mayEdit, decision.admission?.mayActivate, decision.mayProcess],
    [true, false, true],
  )
})

test('a memory shared with the team changes only with the agent page\'s Save authority', async t => {
  const { app, authority, stub } = await harness(t)
  const memories = seed(stub)
  authority.canEdit = false
  const detail = (await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories/${memories.deploy.revisionId}` })).json().data
  assert.deepEqual([detail.canEdit, detail.canForget], [false, false])
  const edit = await app.inject({
    method: 'POST',
    payload: { markdown: 'Deploy on Fridays.', requestId: randomUUID() },
    url: `/api/v1/agents/${agentId}/memories/${memories.deploy.revisionId}/revisions`,
  })
  assert.equal(edit.statusCode, 403)
  assert.equal(stub.requests.some((request) => request.endpoint === 'admit'), false)
  const ownEdit = await app.inject({
    method: 'POST',
    payload: { markdown: 'Call me Ana, please.', requestId: randomUUID() },
    url: `/api/v1/agents/${agentId}/memories/${memories.slot.revisionId}/revisions`,
  })
  assert.equal(ownEdit.statusCode, 200, 'a person\'s own memory is theirs to correct')
})

test('forgetting removes the memory; a shared one needs the Save authority, at Nessie and at the callback', async t => {
  const { app, authority, stub } = await harness(t)
  const memories = seed(stub)
  authority.canEdit = false
  const refused = await app.inject({ method: 'POST', url: `/api/v1/agents/${agentId}/memories/${memories.deploy.revisionId}/forget` })
  assert.equal(refused.statusCode, 403)
  const own = await app.inject({ method: 'POST', url: `/api/v1/agents/${agentId}/memories/${memories.learned.revisionId}/forget` })
  assert.equal(own.statusCode, 200)
  assert.equal(stub.forgotten.has(memories.learned.recordId), true)
  authority.canEdit = true
  const sharedForget = await app.inject({ method: 'POST', url: `/api/v1/agents/${agentId}/memories/${memories.deploy.revisionId}/forget` })
  assert.equal(sharedForget.statusCode, 200)
  assert.equal(stub.callbacks.at(-1)?.decision?.mayForget, true)
  const after = (await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories?scope=shared` })).json().data
  assert.equal(texts(after.records).includes('Deploy with the release checklist.'), false)
})

test('the per-agent switch follows the Save authority', async t => {
  const { app, authority, updates } = await harness(t)
  const settings = (await app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memory` })).json().data
  assert.deepEqual([settings.enabled, settings.canChange, settings.connection.configured], [false, true, true])
  const on = await app.inject({ method: 'PUT', payload: { enabled: true }, url: `/api/v1/agents/${agentId}/memory` })
  assert.equal(on.json().data.enabled, true)
  assert.deepEqual(updates, [{ data: { memoryEnabled: true }, where: { id: agentId } }])
  authority.canEdit = false
  const refused = await app.inject({ method: 'PUT', payload: { enabled: false }, url: `/api/v1/agents/${agentId}/memory` })
  assert.equal(refused.statusCode, 403)
  assert.equal(refused.json().error.message, 'Only its owner can change it.')
})

test('team B never sees team A\'s memories, even from a memory service that returns them', async t => {
  const h = await harness(t, { leak: true })
  seed(h.stub)
  h.actor = h.actorFor(teamB, EXT_B)
  const list = (await h.app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories?scope=shared` })).json().data
  assert.deepEqual(texts(list.records), ['Team B roadmap: ship billing.'])
  const discover = h.stub.requests.find((request) => request.endpoint === 'discover')!
  assert.deepEqual((discover.body.filters as { scopeKeys: string[] }).scopeKeys, readableFor(teamB))
  assert.equal(discover.binding?.teamId, EXT_B)
  const personalList = (await h.app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories?scope=personal` })).json().data
  const everything = [...personalList.card.slots, ...personalList.card.entries, ...personalList.records]
  assert.deepEqual(texts(everything), [],
    'the person\'s own team A memories, the card included, stay in team A')
  const card = h.stub.requests.find((request) => request.endpoint === 'card')!
  assert.equal(card.binding?.teamId, EXT_B, 'the card is read under team B\'s key')
})

test('what a run learned is admitted as the person who asked, from places they may open, with no Save authority', async t => {
  const { authority, stub, actorFor, captureRun } = await harness(t)
  authority.canEdit = false
  const client = createRememberClient({ connection: testRememberConnection, fetch: stub.fetch })
  type Learned = { cohort: RememberCohort; markdown: string; role: string; runId: string | null; scopeKey: string }
  const learn = async (input: Learned) => {
    if (input.runId) await captureRun(input.runId)
    const reviewId = `learn:${randomUUID()}`
    const window = { afterSequence: 0, manifestHash: 'b'.repeat(64), policyVersion: 'v1', streamId: 'run', throughSequence: 1 }
    const evidence = [{
      relation: 'supports', source: { epoch: 1, id: randomUUID(), kind: 'message', revision: '1', rootId: 'thread', scopeKey: input.scopeKey },
    }]
    await client.fence({ cohort: input.cohort, epoch: 1, expiresAt: Date.now() + 60_000, reviewId, window })
    return client.human('admit', {
      cohort: input.cohort, epoch: 1, idempotencyKey: randomUUID(),
      proposal: {
        applicability: 'When it applies.', descriptor: input.markdown, evidence, expectedRevisionId: null, manifest: null,
        markdown: input.markdown, recordId: randomUUID(), revalidateAfter: null, risk: 'read_only', role: input.role,
      },
      reviewId, sources: evidence, window,
    }, {
      actor: actorFor(teamA, EXT_A), agentId, destinationId: `channel:${chanA}`,
      grantId: memoryLearnGrant({ markdownHash: rememberContentHash(input.markdown), risk: 'read_only', role: input.role }),
      ...(input.runId ? { runId: input.runId } : {}),
    })
  }
  const procedure = await learn({
    cohort: shared(EXT_A), markdown: 'Deploys go out on Thursdays.', role: 'procedure', runId: randomUUID(), scopeKey: `channel:${chanA}`,
  })
  assert.equal(stub.revisions.find((revision) => revision.revisionId === procedure.revisionId)?.state, 'candidate',
    'learning alone does not activate an unverified procedure')
  const admission = stub.callbacks.at(-1)?.decision?.admission
  assert.deepEqual([admission?.support, admission?.explicitSubjectInstruction, admission?.mayActivate], ['supported', false, false])
  await learn({ cohort: personal(EXT_A), markdown: 'Call me Ana.', role: 'preference', runId: randomUUID(), scopeKey: `user:${ana}` })
  assert.equal(stub.callbacks.at(-1)?.decision?.admission?.explicitSubjectInstruction, true, 'their own stated preference')
  assert.equal(stub.callbacks.at(-1)?.decision?.admission?.mayActivate, true)
  await assert.rejects(learn({
    cohort: shared(EXT_A), markdown: 'Q3 spend was 1.2M.', role: 'knowledge', runId: randomUUID(), scopeKey: `channel:${chanSecret}`,
  }), /source_denied/u, 'never from a place they cannot open')
  assert.equal(stub.callbacks.at(-1)?.decision?.admission, null)
  await assert.rejects(learn({
    cohort: shared(EXT_A), markdown: 'Reviews need two approvals.', role: 'procedure', runId: null, scopeKey: `channel:${chanA}`,
  }), /revision_not_authorized/u, 'learning belongs to a run')
})

test('the source callback refuses a forged or stale proof, an unknown person and a malformed request', async t => {
  const { app, actor } = await harness(t)
  const seconds = Math.floor(Date.now() / 1000)
  const binding = {
    agentId, bodyHash: 'a'.repeat(64), destinationId: `knowledge:${agentId}`,
    grantId: `${randomUUID()}.uoa.${actor.actionContext.uoaIdentity!.assuranceCredentialId}`,
    localOrganizationId: organizationId, localTeamId: teamA, operation: 'memory.read', organizationId: EXT_ORG,
    requestId: 'req', runId: null, subject: SUBJECT, teamId: EXT_A, tokenVersion: 3,
  }
  const body = { binding, cohort: null, processorId: null, revisionSources: [], sources: [] }
  const { rememberRequestHash } = await import('@nessie/memory')
  const requestHash = rememberRequestHash(body)
  const claims = {
    aud: NESSIE_ISSUER, exp: seconds + 30, iat: seconds, iss: REMEMBER_ORIGIN, jti: randomUUID(),
    requestHash, sub: SUBJECT,
  }
  const call = (proof: string, payload: unknown = { ...body, requestHash }) => app.inject({
    headers: { 'x-remember-source-request': proof }, method: 'POST', payload, url: '/api/internal/remember/source-authorize',
  })
  assert.equal((await call(signAsRemember(claims))).statusCode, 200)
  assert.equal((await call(signAsRemember(claims, strangerKey))).statusCode, 403, 'not the shared secret')
  assert.equal((await call(signAsRemember(claims, undefined, LearningTokenTypes.context))).statusCode, 403,
    'a context Nessie signed is not a source check')
  assert.equal((await call(signAsRemember({ ...claims, exp: seconds + 600 }))).statusCode, 403, 'longer-lived than a source check')
  assert.equal((await call(signAsRemember({ ...claims, exp: seconds - 1, iat: seconds - 31 }))).statusCode, 403, 'expired')
  assert.equal((await call(signAsRemember({ ...claims, aud: 'https://elsewhere.test' }))).statusCode, 403, 'for another Nessie')
  const stranger = { ...body, binding: { ...binding, subject: 'uoa-sub-nobody' } }
  const strangerHash = rememberRequestHash(stranger)
  assert.equal((await call(signAsRemember({ ...claims, requestHash: strangerHash, sub: 'uoa-sub-nobody' }),
    { ...stranger, requestHash: strangerHash })).statusCode, 403, 'nobody here signs in as that subject')
  assert.equal((await call(signAsRemember(claims), { binding })).statusCode, 400)
})

test('learned history passes a bounded limit and cursor to Remember without disclosing totals', async t => {
  const h = await harness(t)
  for (let index = 0; index < 23; index++) h.stub.add(revisionOf({
    cohort: shared(EXT_A), markdown: `Team lesson ${index}`, scopeKeys: [`channel:${chanA}`],
  }))
  h.stub.add(revisionOf({ cohort: shared(EXT_B), markdown: 'Foreign team lesson', scopeKeys: [`channel:${chanB}`] }))
  const first = (await h.app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories?scope=shared&limit=10` })).json()
  assert.equal(first.data.records.length, 10)
  assert.equal(first.meta.total, undefined)
  assert.equal(first.meta.hasMore, true)
  const cursor = encodeURIComponent(first.meta.nextCursor)
  const second = (await h.app.inject({ method: 'GET',
    url: `/api/v1/agents/${agentId}/memories?scope=shared&limit=10&cursor=${cursor}` })).json()
  assert.equal(second.data.records.length, 10)
  assert.equal(second.data.records[0].text, 'Team lesson 10')
  const last = (await h.app.inject({ method: 'GET',
    url: `/api/v1/agents/${agentId}/memories?scope=shared&limit=10&cursor=${encodeURIComponent(second.meta.nextCursor)}` })).json()
  assert.equal(last.data.records.length, 3)
  assert.equal(last.meta.hasMore, false)
  assert.equal(h.stub.requests.filter(request => request.endpoint === 'discover').at(-1)!.body.limit, 10)
  assert.equal(h.stub.requests.filter(request => request.endpoint === 'discover').at(-1)!.body.offset, 20)
  for (const suffix of ['limit=101', 'limit=0', 'cursor=memory-offset:NaN', 'direction=backward']) {
    assert.equal((await h.app.inject({ method: 'GET', url: `/api/v1/agents/${agentId}/memories?${suffix}` })).statusCode, 400)
  }
  h.actor = h.actorFor(teamB, EXT_B)
  const switched = (await h.app.inject({ method: 'GET',
    url: `/api/v1/agents/${agentId}/memories?scope=shared&limit=10&cursor=${cursor}` })).json()
  assert.deepEqual(switched.data.records, [], 'the previous team cursor never admits its records')
})


test('a healthy later sign-in cannot authorise a callback captured from a withdrawn original', async t => {
  const h = await harness(t)
  const credentialId = h.actor.actionContext.uoaIdentity!.assuranceCredentialId!
  const binding = { agentId, bodyHash: 'a'.repeat(64), destinationId: `knowledge:${agentId}`,
    grantId: `${randomUUID()}.uoa.${credentialId}`, localOrganizationId: organizationId, localTeamId: teamA,
    operation: 'memory.read', organizationId: EXT_ORG, requestId: randomUUID(), runId: null,
    subject: SUBJECT, teamId: EXT_A, tokenVersion: 3 }
  const body = { binding, cohort: null, processorId: null, revisionSources: [], sources: [] }
  const { rememberRequestHash } = await import('@nessie/memory')
  const requestHash = rememberRequestHash(body)
  const seconds = Math.floor(Date.now() / 1000)
  const proof = signAsRemember({ aud: NESSIE_ISSUER, exp: seconds + 30, iat: seconds,
    iss: REMEMBER_ORIGIN, jti: randomUUID(), requestHash, sub: SUBJECT })
  const call = () => h.app.inject({ headers: { 'x-remember-source-request': proof },
    method: 'POST', payload: { ...body, requestHash }, url: '/api/internal/remember/source-authorize' })
  assert.equal((await call()).statusCode, 200)
  await h.revokeOriginal()
  await h.withHealthySuccessor(async () => { assert.equal((await call()).statusCode, 403) })
})


test('Reliable uses the source-authorized Remember lifecycle receipt, with no promotion on a denied write', async t => {
  const { app, stub, authority } = await harness(t)
  const revision = stub.add(revisionOf({ cohort: shared(EXT_A), markdown: 'Read the current report.',
    role: 'procedure', state: 'candidate', scopeKeys: [`channel:${chanA}`] }))
  const url = `/api/v1/agents/${agentId}/memories/${revision.revisionId}/reliable`
  authority.canEdit = false
  assert.equal((await app.inject({ method: 'PUT', url, payload: { reliable: true } })).statusCode, 403)
  assert.equal(revision.state, 'candidate')
  const deniedLearning = (await app.inject({ method: 'GET',
    url: `/api/v1/agents/${agentId}/memories/${revision.revisionId}` })).json().data.learning
  assert.equal(deniedLearning.canSetReliable, false)
  assert.equal(deniedLearning.reliableRefusal, 'write_denied')
  authority.canEdit = true
  const activated = await app.inject({ method: 'PUT', url, payload: { reliable: true } })
  assert.equal(activated.statusCode, 200, activated.body)
  assert.equal(revision.state, 'active')
  assert.equal(revision.stateReason?.code, 'marked_reliable')
  const suspended = await app.inject({ method: 'PUT', url, payload: { reliable: false } })
  assert.equal(suspended.statusCode, 200, suspended.body)
  assert.equal(revision.state, 'suspended')
  assert.equal(revision.stateReason?.code, 'marked_unreliable')
})


test('consequential procedures require trials for activation while an active one may still be suspended', async t => {
  const { app, stub } = await harness(t)
  const revision = stub.add({ ...revisionOf({ cohort: shared(EXT_A), markdown: 'Dispatch after current proof.',
    role: 'procedure', state: 'candidate', scopeKeys: [`channel:${chanA}`] }), risk: 'consequential_write' })
  const url = `/api/v1/agents/${agentId}/memories/${revision.revisionId}`
  const learning = (await app.inject({ method: 'GET', url })).json().data.learning
  assert.equal(learning.canSetReliable, false)
  assert.equal(learning.reliableRefusal, 'requires_trials')
  assert.equal((await app.inject({ method: 'PUT', url: `${url}/reliable`, payload: { reliable: true } })).statusCode, 409)
  assert.equal(stub.requests.some(request => request.endpoint === 'activate'), false)
  revision.state = 'active'
  assert.equal((await app.inject({ method: 'GET', url })).json().data.learning.canSetReliable, true)
  const suspended = await app.inject({ method: 'PUT', url: `${url}/reliable`, payload: { reliable: false } })
  assert.equal(suspended.statusCode, 200, suspended.body)
  assert.equal(revision.state, 'suspended')
})

test('a team practice can be forgotten but a direct draft cannot bypass Jev', async t => {
  const { app, authority, stub, authorityDb, actorFor } = await harness(t)
  authority.canEdit = true
  const thought = await authorityDb.thought.create({ data: { organizationId, teamId: teamA,
    audienceId: teamA, audienceType: 'team', ownerType: 'agent', ownerId: agentId,
    content: 'Check the result.', contentHash: randomUUID(), metadata: { memory_origin: 'team_practice' } } })
  const practice = stub.add(revisionOf({ cohort: shared(EXT_A), markdown: thought.content,
    recordId: thoughtRecordId(thought.id), role: 'example', scopeKeys: [`team:${teamA}`] }))
  Object.assign(practice.evidence[0]!.source, { kind: 'artifact', id: thought.id, rootId: thought.id })
  const url = `/api/v1/agents/${agentId}/memories/${practice.revisionId}`
  const detail = (await app.inject({ method: 'GET', url })).json().data
  assert.deepEqual([detail.canEdit, detail.canForget], [false, true])
  const edit = await app.inject({ method: 'POST', url: `${url}/revisions`,
    payload: { markdown: 'New version', requestId: randomUUID() } })
  assert.equal(edit.statusCode, 403)
  assert.equal(stub.requests.some(request => request.endpoint === 'admit'), false)

  // Even a direct signed edit grant must not admit a practice through the source callback.
  const client = createRememberClient({ connection: testRememberConnection, fetch: stub.fetch })
  const reviewId = randomUUID()
  const window = { afterSequence: 0, manifestHash: 'b'.repeat(64), policyVersion: 'v1', streamId: 'run', throughSequence: 1 }
  const { cohort, recordId, role, evidence, risk } = practice
  await client.fence({ cohort, epoch: 1, expiresAt: Date.now() + 60_000, reviewId, window })
  const markdown = 'A direct revision'
  await assert.rejects(client.human('admit', { cohort, epoch: 1, idempotencyKey: randomUUID(),
    proposal: { applicability: 'Whenever', descriptor: markdown, evidence, expectedRevisionId: practice.revisionId,
      manifest: null, markdown, recordId, revalidateAfter: null, risk, role },
    reviewId, sources: evidence, window,
  }, { actor: actorFor(teamA, EXT_A), agentId, destinationId: `channel:${chanA}`,
    grantId: memoryEditGrant({ markdownHash: rememberContentHash(markdown), risk, role }) }))
  assert.equal(stub.callbacks.at(-1)?.decision?.admission, null)
})

test('ordinary team evidence remains readable and editable', async t => {
  const { app, stub } = await harness(t)
  const ordinary = stub.add(revisionOf({ cohort: shared(EXT_A), markdown: 'Older note', scopeKeys: [`team:${teamA}`] }))
  const url = `/api/v1/agents/${agentId}/memories/${ordinary.revisionId}`
  assert.equal((await app.inject({ method: 'GET', url })).json().data.canEdit, true)
  const edit = await app.inject({ method: 'POST', url: `${url}/revisions`,
    payload: { markdown: 'New version', requestId: randomUUID() } })
  assert.equal(edit.statusCode, 200, edit.body)
})
