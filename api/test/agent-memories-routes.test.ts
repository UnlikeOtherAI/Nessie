import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify, { type FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { createRememberClient, memoryLearnGrant, rememberContentHash } from '@nessie/memory'
import { UoaDelegatedIdentityError } from '@nessie/runtime'
import type { AuthorizedActionContext, RememberCohort } from '@nessie/schemas'

import { registerAgentMemoryRoutes } from '../src/routes/agent-memories.js'
import type { AgentMemoriesDeps } from '../src/services/agent-memories.js'
import {
  createRememberStub,
  NESSIE_ISSUER,
  REMEMBER_ORIGIN,
  rememberKeyResolver,
  revisionOf,
  signAsRemember,
  strangerKey,
  testRememberConnection,
} from './remember-stub.js'

/**
 * The Memories view and its connection, against a memory service stand-in
 * that verifies Nessie's signed requests and calls the source check back the
 * way remember.ninja does (`remember-stub.ts`).
 */

const organizationId = '00000000-0000-4000-8000-00000000a001'
const teamA = '00000000-0000-4000-8000-00000000a002'
const teamB = '00000000-0000-4000-8000-00000000a003'
const ana = '00000000-0000-4000-8000-00000000a004'
const agentId = '00000000-0000-4000-8000-00000000a005'
const otherAgentId = '00000000-0000-4000-8000-00000000a006'
const chanA = '00000000-0000-4000-8000-00000000a007'
const chanSecret = '00000000-0000-4000-8000-00000000a008'
const chanB = '00000000-0000-4000-8000-00000000a009'
const EXT_ORG = 'uoa-org'
const EXT_A = 'uoa-team-a'
const EXT_B = 'uoa-team-b'
const SUBJECT = 'uoa-sub-ana'

const identityIn = (externalTeamId: string) =>
  ({ organizationId: EXT_ORG, subject: SUBJECT, teamId: externalTeamId, tokenVersion: 3 })

const actorIn = (teamId: string, externalTeamId: string): AuthorizedActionContext => ({
  actionContext: { requestId: `req-${randomUUID()}`, teamId, uoaIdentity: identityIn(externalTeamId) },
  actor: { actorId: ana, actorType: 'user', roles: ['member'] },
  tenant: { organizationId, teamId },
} as AuthorizedActionContext)

/** What Ana may open in each team: the one memory gate's answer, fixed for these routes. */
const readableFor = (teamId: string): string[] => teamId === teamA
  ? [`user:${ana}`, `channel:${chanA}`, `team:${teamA}`, `organization:${organizationId}`]
  : [`user:${ana}`, `channel:${chanB}`, `team:${teamB}`, `organization:${organizationId}`]

const personal = (externalTeamId: string, agent: string | null = null): RememberCohort =>
  ({ agentId: agent, organizationId: EXT_ORG, scope: 'personal', subject: SUBJECT, teamId: externalTeamId })
const shared = (externalTeamId: string, agent = agentId): RememberCohort =>
  ({ agentId: agent, organizationId: EXT_ORG, scope: 'shared', subject: null, teamId: externalTeamId })

type Harness = {
  actor: AuthorizedActionContext
  app: FastifyInstance
  authority: { canEdit: boolean }
  refuseWrite: { value: boolean }
  stub: ReturnType<typeof createRememberStub>
  updates: unknown[]
}

const harness = (options: { configured?: boolean; leak?: boolean } = {}): Harness => {
  const authority = { canEdit: true }
  const refuseWrite = { value: false }
  const updates: unknown[] = []
  const state = { actor: actorIn(teamA, EXT_A) } as { actor: AuthorizedActionContext }
  const app = Fastify()
  const stub = createRememberStub({ app: () => app, leak: options.leak })
  const prisma = {
    agent: {
      findFirst: async ({ where }: { where: { id: string } }) => [agentId, otherAgentId].includes(where.id)
        ? { id: where.id, memoryEnabled: false, organizationId, ownerUserId: null, systemManaged: false, visibility: 'team' }
        : null,
      update: async (input: unknown) => { updates.push(input) },
    },
    channel: {
      findMany: async ({ where }: { where: { id: { in: string[] }; teamId: string } }) =>
        [{ dmKey: null, id: chanA, label: 'general', teamId: teamA }, { dmKey: null, id: chanB, label: 'roadmap', teamId: teamB }]
          .filter((channel) => where.id.in.includes(channel.id) && channel.teamId === where.teamId),
    },
    productAccountLink: {
      findFirst: async ({ where }: { where: { organizationId: string; uoaSub: string } }) =>
        where.uoaSub === SUBJECT && where.organizationId === organizationId
          ? { uoaTokenVersion: 3, userId: ana }
          : null,
    },
    project: { findMany: async () => [] },
    team: {
      findFirst: async ({ where }: { where: { id: string } }) => where.id === teamA
        ? { externalOrgId: EXT_ORG, externalTeamId: EXT_A }
        : where.id === teamB ? { externalOrgId: EXT_ORG, externalTeamId: EXT_B } : null,
      findMany: async () => [{ id: teamA, name: 'Developers' }],
    },
  } as unknown as PrismaClient
  const delegation = {
    requestHeaders: async (_attribution: unknown, input: { delegationScope: string }) => {
      if (refuseWrite.value && input.delegationScope === 'memory.write') {
        throw new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'no delegation', { code: null, kind: 'refused', status: 403 })
      }
      return { 'X-Nessie-Context': 'ignored', 'X-UOA-Delegation': `uoa.${input.delegationScope}` }
    },
  }
  const configured = options.configured !== false
  const memories: AgentMemoriesDeps = {
    agentAuthority: async () => ({ canEdit: authority.canEdit, refusal: authority.canEdit ? null : 'Only its owner can change it.' }),
    client: configured
      ? createRememberClient({ connection: testRememberConnection, delegation, fetch: stub.fetch })
      : null,
    connection: configured ? testRememberConnection : null,
    pool: {} as AgentMemoriesDeps['pool'],
    prisma,
    readableScopeKeys: async (viewer) => readableFor(viewer.teamId),
  }
  registerAgentMemoryRoutes(app, {
    isAgentAccessibleToActor: async () => true,
    memories,
    rememberKeys: rememberKeyResolver,
    requireActorContext: () => state.actor,
    sourceAuthority: {
      agentAuthority: async () => ({ canEdit: authority.canEdit }),
      entitlements: async () => ({ entitlements: { kind: 'local', organizationId, userId: ana } }),
      readableScopeKeys: async ({ teamId }) => readableFor(teamId),
    },
  } as Parameters<typeof registerAgentMemoryRoutes>[1])
  return {
    get actor() { return state.actor },
    set actor(value) { state.actor = value },
    app, authority, refuseWrite, stub, updates,
  } as Harness
}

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

test('the connection says it is not set up, and Check connection says so for both legs', async () => {
  const { app } = harness({ configured: false })
  const status = await app.inject({ method: 'GET', url: '/api/memory/connection' })
  assert.deepEqual(status.json().data, { configured: false, identityReady: true, service: null })
  const check = (await app.inject({ method: 'POST', url: '/api/memory/connection/check' })).json().data
  assert.deepEqual([check.read, check.write], [{ failure: 'not_configured', ok: false }, { failure: 'not_configured', ok: false }])
})

test('Check connection proves a read and a write as the person, each through the source callback', async () => {
  const { app, stub } = harness()
  const check = (await app.inject({ method: 'POST', url: '/api/memory/connection/check' })).json().data
  assert.deepEqual([check.read, check.write], [{ failure: null, ok: true }, { failure: null, ok: true }])
  const byEndpoint = Object.fromEntries(stub.requests.map((request) => [request.endpoint, request]))
  assert.equal(byEndpoint.health?.binding?.operation, 'memory.read')
  assert.equal(byEndpoint.writeHealth?.binding?.operation, 'memory.write')
  assert.equal(byEndpoint.health?.binding?.subject, SUBJECT)
  assert.equal(byEndpoint.health?.binding?.localTeamId, teamA)
  assert.deepEqual(stub.callbacks.map((callback) => callback.status), [200, 200])
  assert.equal(stub.revisions.length, 0, 'a connection check writes no memory')
})

test('a write UOA never delegated fails on its own leg; the read still says it works', async () => {
  const { app, refuseWrite } = harness()
  refuseWrite.value = true
  const check = (await app.inject({ method: 'POST', url: '/api/memory/connection/check' })).json().data
  assert.deepEqual(check.read, { failure: null, ok: true })
  assert.deepEqual(check.write, { failure: 'delegation_missing', ok: false })
})

test('the personal list leads with the card and continues with what was learned, inside the readable places', async () => {
  const { app, stub } = harness()
  seed(stub)
  const list = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories?scope=personal` })).json().data
  assert.deepEqual(texts(list.card.slots), ['Call me Ana.'])
  assert.equal(list.card.slots[0].slot, 'form_of_address')
  assert.deepEqual(texts(list.card.entries), ['Prefers answers as tables.'])
  assert.deepEqual(texts(list.records), ['Ana\'s sprint ends on Friday.'], 'a card entry is not listed twice')
  const discover = stub.requests.find((request) => request.endpoint === 'discover')!
  assert.deepEqual((discover.body.filters as { scopeKeys: string[] }).scopeKeys, readableFor(teamA))
  assert.equal(discover.binding?.teamId, EXT_A)
  assert.equal(discover.body.mode, 'inspection')
})

test('the shared list hides a memory learned where the person cannot look, and another team\'s', async () => {
  const { app, stub } = harness()
  seed(stub)
  const list = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories?scope=shared` })).json().data
  assert.equal(list.card, null)
  assert.deepEqual(texts(list.records).sort(), ['Deploy with the release checklist.', 'To publish a doc: draft, link the ticket.'])
  assert.equal(list.records.find((item: { text: string }) => item.text.startsWith('To publish')).otherAgent, true)
})

test('inspecting names the places a memory was learned, and who may change it', async () => {
  const { app, stub } = harness()
  const memories = seed(stub)
  const detail = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories/${memories.deploy.revisionId}` })).json().data
  assert.equal(detail.markdown, 'Deploy with the release checklist.')
  assert.deepEqual(detail.sources, [{ count: 1, href: `/channels/${chanA}`, kind: 'channel', label: 'general' }])
  assert.deepEqual([detail.canEdit, detail.canForget, detail.otherAgent], [true, true, false])
  const lesson = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories/${memories.procedure.revisionId}` })).json().data
  assert.deepEqual([lesson.canEdit, lesson.otherAgent], [false, true], 'another agent\'s lesson is changed through that agent')
})

test('a memory from a place the person cannot open does not exist for them', async () => {
  const { app, stub } = harness()
  const memories = seed(stub)
  const response = await app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories/${memories.secret.revisionId}` })
  assert.equal(response.statusCode, 404)
  assert.equal(response.json().error.code, 'MEMORY_NOT_FOUND')
  assert.deepEqual(stub.callbacks.at(-1)?.decision?.allowedRevisionIds, [])
})

test('editing saves a draft revision of the version the person read; the agent keeps using the old one', async () => {
  const { app, stub } = harness()
  const memories = seed(stub)
  const response = await app.inject({
    method: 'POST',
    payload: { markdown: 'Prefers answers as short tables.', requestId: randomUUID() },
    url: `/api/agents/${agentId}/memories/${memories.entry.revisionId}/revisions`,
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

test('a memory shared with the team changes only with the agent page\'s Save authority', async () => {
  const { app, authority, stub } = harness()
  const memories = seed(stub)
  authority.canEdit = false
  const detail = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories/${memories.deploy.revisionId}` })).json().data
  assert.deepEqual([detail.canEdit, detail.canForget], [false, false])
  const edit = await app.inject({
    method: 'POST',
    payload: { markdown: 'Deploy on Fridays.', requestId: randomUUID() },
    url: `/api/agents/${agentId}/memories/${memories.deploy.revisionId}/revisions`,
  })
  assert.equal(edit.statusCode, 403)
  assert.equal(stub.requests.some((request) => request.endpoint === 'admit'), false)
  const ownEdit = await app.inject({
    method: 'POST',
    payload: { markdown: 'Call me Ana, please.', requestId: randomUUID() },
    url: `/api/agents/${agentId}/memories/${memories.slot.revisionId}/revisions`,
  })
  assert.equal(ownEdit.statusCode, 200, 'a person\'s own memory is theirs to correct')
})

test('forgetting removes the memory; a shared one needs the Save authority, at Nessie and at the callback', async () => {
  const { app, authority, stub } = harness()
  const memories = seed(stub)
  authority.canEdit = false
  const refused = await app.inject({ method: 'POST', url: `/api/agents/${agentId}/memories/${memories.deploy.revisionId}/forget` })
  assert.equal(refused.statusCode, 403)
  const own = await app.inject({ method: 'POST', url: `/api/agents/${agentId}/memories/${memories.learned.revisionId}/forget` })
  assert.equal(own.statusCode, 200)
  assert.equal(stub.forgotten.has(memories.learned.recordId), true)
  authority.canEdit = true
  const sharedForget = await app.inject({ method: 'POST', url: `/api/agents/${agentId}/memories/${memories.deploy.revisionId}/forget` })
  assert.equal(sharedForget.statusCode, 200)
  assert.equal(stub.callbacks.at(-1)?.decision?.mayForget, true)
  const after = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories?scope=shared` })).json().data
  assert.equal(texts(after.records).includes('Deploy with the release checklist.'), false)
})

test('the per-agent switch follows the Save authority', async () => {
  const { app, authority, updates } = harness()
  const settings = (await app.inject({ method: 'GET', url: `/api/agents/${agentId}/memory` })).json().data
  assert.deepEqual([settings.enabled, settings.canChange, settings.connection.configured], [false, true, true])
  const on = await app.inject({ method: 'PUT', payload: { enabled: true }, url: `/api/agents/${agentId}/memory` })
  assert.equal(on.json().data.enabled, true)
  assert.deepEqual(updates, [{ data: { memoryEnabled: true }, where: { id: agentId } }])
  authority.canEdit = false
  const refused = await app.inject({ method: 'PUT', payload: { enabled: false }, url: `/api/agents/${agentId}/memory` })
  assert.equal(refused.statusCode, 403)
  assert.equal(refused.json().error.message, 'Only its owner can change it.')
})

test('team B never sees team A\'s memories, even from a memory service that returns them', async () => {
  const h = harness({ leak: true })
  seed(h.stub)
  h.actor = actorIn(teamB, EXT_B)
  const list = (await h.app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories?scope=shared` })).json().data
  assert.deepEqual(texts(list.records), ['Team B roadmap: ship billing.'])
  const discover = h.stub.requests.find((request) => request.endpoint === 'discover')!
  assert.deepEqual((discover.body.filters as { scopeKeys: string[] }).scopeKeys, readableFor(teamB))
  assert.equal(discover.binding?.teamId, EXT_B)
  const personalList = (await h.app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories?scope=personal` })).json().data
  const everything = [...personalList.card.slots, ...personalList.card.entries, ...personalList.records]
  assert.deepEqual(texts(everything), [],
    'the person\'s own team A memories, the card included, stay in team A')
  const card = h.stub.requests.find((request) => request.endpoint === 'card')!
  assert.equal(card.binding?.teamId, EXT_B, 'the card is read under team B\'s key')
})

test('what a run learned is admitted as the person who asked, from places they may open, with no Save authority', async () => {
  const { authority, stub } = harness()
  authority.canEdit = false
  const client = createRememberClient({
    connection: testRememberConnection,
    delegation: { requestHeaders: async (_a: unknown, input: { delegationScope: string }) =>
      ({ 'X-UOA-Delegation': `uoa.${input.delegationScope}` }) } as never,
    fetch: stub.fetch,
  })
  type Learned = { cohort: RememberCohort; markdown: string; role: string; runId: string | null; scopeKey: string }
  const learn = async (input: Learned) => {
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
      actor: actorIn(teamA, EXT_A), agentId, destinationId: `channel:${chanA}`,
      grantId: memoryLearnGrant({ markdownHash: rememberContentHash(input.markdown), risk: 'read_only', role: input.role }),
      ...(input.runId ? { runId: input.runId } : {}),
    })
  }
  const procedure = await learn({
    cohort: shared(EXT_A), markdown: 'Deploys go out on Thursdays.', role: 'procedure', runId: randomUUID(), scopeKey: `channel:${chanA}`,
  })
  assert.equal(stub.revisions.find((revision) => revision.revisionId === procedure.revisionId)?.state, 'active')
  const admission = stub.callbacks.at(-1)?.decision?.admission
  assert.deepEqual([admission?.support, admission?.explicitSubjectInstruction], ['supported', false])
  await learn({ cohort: personal(EXT_A), markdown: 'Call me Ana.', role: 'preference', runId: randomUUID(), scopeKey: `user:${ana}` })
  assert.equal(stub.callbacks.at(-1)?.decision?.admission?.explicitSubjectInstruction, true, 'their own stated preference')
  await assert.rejects(learn({
    cohort: shared(EXT_A), markdown: 'Q3 spend was 1.2M.', role: 'knowledge', runId: randomUUID(), scopeKey: `channel:${chanSecret}`,
  }), /source_denied/u, 'never from a place they cannot open')
  assert.equal(stub.callbacks.at(-1)?.decision?.admission, null)
  await assert.rejects(learn({
    cohort: shared(EXT_A), markdown: 'Reviews need two approvals.', role: 'procedure', runId: null, scopeKey: `channel:${chanA}`,
  }), /revision_not_authorized/u, 'learning belongs to a run')
})

test('the source callback refuses a forged or stale proof, an unknown person and a malformed request', async () => {
  const { app } = harness()
  const seconds = Math.floor(Date.now() / 1000)
  const binding = {
    agentId, bodyHash: 'a'.repeat(64), destinationId: `knowledge:${agentId}`, grantId: randomUUID(),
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
  assert.equal((await call(signAsRemember(claims, strangerKey))).statusCode, 403, 'not Remember\'s key')
  assert.equal((await call(signAsRemember({ ...claims, exp: seconds - 1, iat: seconds - 31 }))).statusCode, 403, 'expired')
  assert.equal((await call(signAsRemember({ ...claims, aud: 'https://elsewhere.test' }))).statusCode, 403, 'for another Nessie')
  const stranger = { ...body, binding: { ...binding, subject: 'uoa-sub-nobody' } }
  const strangerHash = rememberRequestHash(stranger)
  assert.equal((await call(signAsRemember({ ...claims, requestHash: strangerHash, sub: 'uoa-sub-nobody' }),
    { ...stranger, requestHash: strangerHash })).statusCode, 403, 'nobody here signs in as that subject')
  const malformed = await call(signAsRemember(claims), { binding })
  assert.equal(malformed.statusCode, 400)
  assert.deepEqual(malformed.json(), { error: 'invalid_source_request' })
  const refused = await call(signAsRemember(claims, strangerKey))
  assert.equal(refused.statusCode, 403)
  assert.deepEqual(refused.json(), { error: 'source_authority_denied' })
})

test('learned history passes a bounded limit and cursor to Remember without disclosing totals', async () => {
  const h = harness()
  for (let index = 0; index < 23; index++) h.stub.add(revisionOf({
    cohort: shared(EXT_A), markdown: `Team lesson ${index}`, scopeKeys: [`channel:${chanA}`],
  }))
  h.stub.add(revisionOf({ cohort: shared(EXT_B), markdown: 'Foreign team lesson', scopeKeys: [`channel:${chanB}`] }))
  const first = (await h.app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories?scope=shared&limit=10` })).json()
  assert.equal(first.data.records.length, 10)
  assert.equal(first.meta.total, undefined)
  assert.equal(first.meta.hasMore, true)
  const cursor = encodeURIComponent(first.meta.nextCursor)
  const second = (await h.app.inject({ method: 'GET',
    url: `/api/agents/${agentId}/memories?scope=shared&limit=10&cursor=${cursor}` })).json()
  assert.equal(second.data.records.length, 10)
  assert.equal(second.data.records[0].text, 'Team lesson 10')
  const last = (await h.app.inject({ method: 'GET',
    url: `/api/agents/${agentId}/memories?scope=shared&limit=10&cursor=${encodeURIComponent(second.meta.nextCursor)}` })).json()
  assert.equal(last.data.records.length, 3)
  assert.equal(last.meta.hasMore, false)
  assert.equal(h.stub.requests.filter(request => request.endpoint === 'discover').at(-1)!.body.limit, 10)
  assert.equal(h.stub.requests.filter(request => request.endpoint === 'discover').at(-1)!.body.offset, 20)
  for (const suffix of ['limit=101', 'limit=0', 'cursor=memory-offset:NaN', 'direction=backward']) {
    assert.equal((await h.app.inject({ method: 'GET', url: `/api/agents/${agentId}/memories?${suffix}` })).statusCode, 400)
  }
  h.actor = actorIn(teamB, EXT_B)
  const switched = (await h.app.inject({ method: 'GET',
    url: `/api/agents/${agentId}/memories?scope=shared&limit=10&cursor=${cursor}` })).json()
  assert.deepEqual(switched.data.records, [], 'the previous team cursor never admits its records')
})
