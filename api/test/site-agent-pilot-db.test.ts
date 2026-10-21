import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { PrismaClient } from '@prisma/client'
import { SITE_AGENT_ROUTE_TEMPLATES, SiteAgentChatResponseSchema,
  type AuthorizedActionContext, type SiteAgentChatInput } from '@nessie/schemas'
import type { DecisionModelClient, LedgerAttribution, ModelMessage } from '@nessie/runtime'

import { answerSiteAgent, type SiteAgentChatDeps } from '../src/services/site-agent-chat.js'
import { publishSiteAgentProcedure } from '../src/services/site-agent-procedures.js'
import { recordSiteAgentPage, requireSiteAgentObservation } from '../src/services/site-agent-observations.js'
import { loadSiteAgentAuthority, requireSiteAgentScope } from '../src/services/site-agent-authority.js'
import { registerSiteAgentPilotRoutes } from '../src/routes/site-agent-pilot.js'
import { registerSiteAgentEmbedRoutes } from '../src/routes/site-agent-embed.js'
import { registerSiteAgentScriptRoute } from '../src/routes/site-agent-script.js'
import { createApiCorsOptions } from '../src/lib/server-origin-policy.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const ORIGIN = 'https://app.example.test'
const AGENTS_ROUTE = '/admin/agents'
assert.ok((SITE_AGENT_ROUTE_TEMPLATES as readonly string[]).includes(AGENTS_ROUTE))

const fixture = async () => {
  const prisma = new PrismaClient()
  const userId = randomUUID()
  const organizations = await Promise.all(['author', 'consumer'].map((label) => prisma.organization.create({
    data: { name: `pilot-${label}-${randomUUID()}`, externalOrgId: `org_${randomUUID()}` },
  })))
  await prisma.user.create({ data: { id: userId, email: `${userId}@test.local`, displayName: 'Pilot fixture' } })
  const teams = []
  for (const org of organizations) {
    const project = await prisma.project.create({ data: { name: 'Pilot fixture', organizationId: org.id } })
    teams.push(await prisma.team.create({ data: { name: 'Pilot fixture', projectId: project.id,
      externalTeamId: `team_${randomUUID()}`, externalOrgId: org.externalOrgId } }))
  }
  const agent = await prisma.agent.create({ data: { name: 'Pilot teacher', organizationId: organizations[0]!.id,
    teamId: teams[0]!.id, systemPrompt: 'PRIVATE INSTRUCTIONS MUST NOT REACH THE MODEL' } })
  const installation = await prisma.siteAgentInstallation.create({ data: { name: 'Pilot product',
    organizationId: organizations[0]!.id, teamId: teams[0]!.id, agentId: agent.id, frontendOrigin: ORIGIN,
    instructions: 'PRIVATE INSTALLATION DATA MUST NOT REACH THE MODEL' } })
  const actors: AuthorizedActionContext[] = []
  for (let index = 0; index < 2; index++) {
    const sessionId = randomUUID()
    await prisma.authSession.create({ data: { id: sessionId, userId } })
    await prisma.refreshToken.create({ data: { id: randomUUID(), familyId: randomUUID(), sessionId,
      userId, providerId: 'uoa', providerType: 'uoa', tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 3_600_000) } })
    actors.push({ actor: { actorId: userId, actorType: 'user', roles: ['admin'] },
      tenant: { organizationId: organizations[index]!.id, teamId: teams[index]!.id },
      actionContext: { requestId: randomUUID(), sessionId, uoaIdentity: { subject: `uoa_${userId}`,
        organizationId: organizations[index]!.externalOrgId!, teamId: teams[index]!.externalTeamId!,
        tokenVersion: 1 } } })
  }
  let liveRole = 'admin'
  let revoked = false
  let onReview: (() => Promise<void>) | undefined
  let onModel: (() => void) | undefined
  let privacyChoices: Array<'safe' | 'private' | 'uncertain'> = []
  let modelAnswer: unknown = { reply: 'Open the visible control.', action: { name: 'page_click', arguments: { ref: 'r1' } },
    procedureCandidate: 'Use the New agent control.' }
  const modelCalls: { usage: LedgerAttribution | undefined; messages: ModelMessage[] }[] = []
  const signed: LedgerAttribution[] = []
  const rewrites: LedgerAttribution[] = []
  const deps: SiteAgentChatDeps = {
    prisma, pilot: { installationId: installation.id, origin: ORIGIN }, ledgerRouted: true,
    ledgerIdentity: { requestHeaders: async (usage, options) => {
      assert.equal(options?.requireUoaIdentity, true)
      signed.push(usage)
      return { 'x-fixture-delegation': 'synthetic' }
    } },
    authorize: async (_org, identity) => revoked ? { status: 'forbidden' }
      : { status: 'allowed', role: liveRole, externalTeamIds: [identity!.teamId] },
    modelClient: {
      chatJson: async <T>(messages: ModelMessage[], options?: { usage?: LedgerAttribution }) => {
        modelCalls.push({ messages, usage: options?.usage })
        onModel?.()
        if (modelAnswer instanceof Error) throw modelAnswer
        return modelAnswer as T
      },
      chatResult: async (_messages, options) => {
        rewrites.push(options!.usage!)
        return { text: '{"text":"Use the New agent control."}', finishReason: 'stop' }
      },
    },
  }
  const decisionClient: DecisionModelClient = { evaluate: async () => {
    await onReview?.()
    const choice = privacyChoices.shift() ?? 'safe'
    return { privacy: { type: 'choice', choice,
      probabilities: { safe: 0, private: 0, unsafe: 0, uncertain: 0, [choice]: 1 } } }
  } }
  const pageEpoch = randomUUID()
  const instanceId = randomUUID()
  const input = (): SiteAgentChatInput => ({ page: { instanceId, epoch: pageEpoch, routeTemplate: AGENTS_ROUTE,
    title: 'Agents', text: 'New agent', tools: [{ name: 'page_click', description: 'Click a visible page control',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' } }, required: ['ref'] } }] },
  messages: [{ role: 'user', content: 'Ukaž mi, jak přidat agenta.' }] })
  return { prisma, deps, actors, input, installation, modelCalls, signed, decisionClient, rewrites,
    privacy: (choices: typeof privacyChoices) => { privacyChoices = choices },
    setRole: (role: string) => { liveRole = role }, revoke: () => { revoked = true },
    onReview: (callback: () => Promise<void>) => { onReview = callback },
    onModel: (callback: () => void) => { onModel = callback },
    answer: (value: unknown) => { modelAnswer = value },
    close: async () => {
      await prisma.organization.deleteMany({ where: { id: { in: organizations.map((org) => org.id) } } })
      await prisma.user.delete({ where: { id: userId } })
      await prisma.$disconnect()
    } }
}

dbTest('the selected consumer team pays while only approved product guidance crosses teams', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[1]!
    const result = await answerSiteAgent(f.deps, actor, f.input())
    assert.equal(result.canTeach, false)
    assert.equal('procedureCandidate' in result, false)
    assert.equal(f.modelCalls[0]!.usage!.organizationId, actor.tenant.organizationId)
    assert.equal(f.modelCalls[0]!.usage!.teamId, actor.tenant.teamId)
    assert.equal(f.modelCalls[0]!.usage!.userId, actor.actor.actorId)
    assert.equal(f.modelCalls[0]!.usage!.agentId, f.installation.agentId)
    assert.deepEqual(f.modelCalls[0]!.usage!.uoaIdentity, actor.actionContext.uoaIdentity)
    assert.ok(f.signed.every((usage) => usage.teamId === actor.tenant.teamId))
    assert.ok(!JSON.stringify(f.modelCalls).includes('PRIVATE'))
    const original = f.input()
    const teacher = f.actors[0]!
    const observed = await answerSiteAgent(f.deps, teacher, original)
    assert.equal(SiteAgentChatResponseSchema.parse(observed).procedureCandidate, 'Use the New agent control.')
    assert.equal(observed.reply, 'Open the visible control.')
    const save = { observationId: observed.observationId, pageEpoch: original.page.epoch,
      candidate: 'Use the New agent control.', page: original.page }
    await assert.rejects(publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor, save),
      { code: 'SITE_AGENT_TEACHER_REQUIRED' })
    assert.deepEqual(await publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, teacher, save),
      { status: 'saved' })
    const procedures = await f.prisma.siteAgentProcedure.findMany({ where: { installationId: f.installation.id } })
    assert.equal(procedures.length, 1)
    assert.equal(procedures[0]!.text, save.candidate)
    assert.deepEqual(await publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, teacher,
      { ...save, candidate: 'Another distinct procedure.' }), { status: 'refused', reason: 'procedure_conflict' })
    const observations = await f.prisma.siteAgentPageObservation.findMany({
      where: { installationId: f.installation.id },
    })
    assert.ok(!JSON.stringify(observations).includes('New agent'))
    assert.ok(!JSON.stringify(observations).includes('Ukaž'))
    await answerSiteAgent(f.deps, actor, f.input())
    assert.ok(JSON.stringify(f.modelCalls.at(-1)!.messages).includes(save.candidate))
  } finally { await f.close() }
})

dbTest('exact UOA team binding, signer, provider and revocation fail closed', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!
    await assert.rejects(answerSiteAgent({ ...f.deps, ledgerIdentity: null }, actor, f.input()),
      { code: 'SITE_AGENT_UNAVAILABLE' })
    await assert.rejects(answerSiteAgent({ ...f.deps, ledgerRouted: false }, actor, f.input()),
      { code: 'SITE_AGENT_UNAVAILABLE' })
    const wrong = structuredClone(actor)
    wrong.actionContext.uoaIdentity!.teamId = f.actors[1]!.actionContext.uoaIdentity!.teamId
    await assert.rejects(answerSiteAgent(f.deps, wrong, f.input()), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
    const unlinked = structuredClone(actor)
    delete unlinked.actionContext.uoaIdentity
    await assert.rejects(answerSiteAgent(f.deps, unlinked, f.input()), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
    const impersonated = structuredClone(actor)
    impersonated.actionContext.effectiveUserId = randomUUID()
    await assert.rejects(answerSiteAgent(f.deps, impersonated, f.input()), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
    await f.prisma.team.update({ where: { id: actor.tenant.teamId! }, data: { externalOrgId: 'org_misbound' } })
    await assert.rejects(answerSiteAgent(f.deps, actor, f.input()), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
    await f.prisma.team.update({ where: { id: actor.tenant.teamId! },
      data: { externalOrgId: actor.actionContext.uoaIdentity!.organizationId } })
    f.revoke()
    await assert.rejects(answerSiteAgent(f.deps, actor, f.input()), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
    assert.equal(f.modelCalls.length, 0)
  } finally { await f.close() }
})

dbTest('private Czech teaching reaches persistence only after a separate rewrite and safe review', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!
    const input = f.input()
    input.page.text = 'New agent. Soukromý zákazník Olga Nová.'
    const candidate = 'Pro zákazníka Olga Nová klikni na New agent.'
    const observed = await answerSiteAgent(f.deps, actor, input)
    const save = { observationId: observed.observationId, pageEpoch: input.page.epoch, candidate, page: input.page }
    f.privacy(['private', 'safe'])
    assert.deepEqual(await publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor, save),
      { status: 'saved' })
    assert.equal(f.rewrites.length, 1)
    assert.equal(f.rewrites[0]!.teamId, actor.tenant.teamId)
    const published = await f.prisma.siteAgentProcedure.findMany({ where: { installationId: f.installation.id } })
    assert.equal(published[0]!.text, 'Use the New agent control.')
    const observations = await f.prisma.siteAgentPageObservation.findMany({
      where: { installationId: f.installation.id },
    })
    const audit = await f.prisma.auditLog.findMany({ where: {
      organizationId: actor.tenant.organizationId, resourceType: 'site_agent_procedure',
    } })
    assert.ok(!JSON.stringify({ published, observations, audit }).includes('Olga'))
    const next = await answerSiteAgent(f.deps, actor, input)
    f.privacy(['private', 'uncertain'])
    assert.deepEqual(await publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor,
      { ...save, observationId: next.observationId }), { status: 'refused', reason: 'privacy_not_cleared' })
    assert.equal(await f.prisma.siteAgentProcedure.count({ where: { installationId: f.installation.id } }), 1)
  } finally { await f.close() }
})

dbTest('publication rejects changed pages, forged snapshots, demotion and ended sessions', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!
    const input = f.input()
    const observed = await answerSiteAgent(f.deps, actor, input)
    const save = { observationId: observed.observationId, pageEpoch: input.page.epoch,
      candidate: 'Use the New agent control.', page: input.page }
    await assert.rejects(publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor,
      { ...save, page: { ...input.page, text: 'FORGED' } }), { code: 'SITE_AGENT_PAGE_CHANGED' })
    f.onReview(async () => { await recordSiteAgentPage(f.prisma, { installationId: f.installation.id,
      scope: requireSiteAgentScope(actor), page: { instanceId: input.page.instanceId,
        epoch: randomUUID(), routeTemplate: AGENTS_ROUTE } }) })
    await assert.rejects(publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor, save),
      { code: 'SITE_AGENT_PAGE_CHANGED' })
    await recordSiteAgentPage(f.prisma, { installationId: f.installation.id,
      scope: requireSiteAgentScope(actor), page: input.page })
    const fresh = await answerSiteAgent(f.deps, actor, input)
    f.onReview(async () => { f.setRole('member') })
    await assert.rejects(publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor,
      { ...save, observationId: fresh.observationId }), { code: 'SITE_AGENT_TEACHER_REQUIRED' })
    f.setRole('admin')
    f.onReview(async () => { await f.prisma.authSession.update({ where: { id: actor.actionContext.sessionId! },
      data: { revokedAt: new Date() } }) })
    await assert.rejects(publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor,
      { ...save, observationId: fresh.observationId }), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
    assert.equal(await f.prisma.siteAgentProcedure.count({ where: { installationId: f.installation.id } }), 0)
  } finally { await f.close() }
})

dbTest('page fences bind session, team and token epoch and enforce a server round limit', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!
    const input = f.input()
    const authority = await loadSiteAgentAuthority({ ...f.deps, actor })
    const row = await recordSiteAgentPage(f.prisma, { installationId: f.installation.id,
      scope: authority.scope, page: input.page, snapshot: input.page })
    for (const scope of [{ ...authority.scope, sessionId: randomUUID() }, { ...authority.scope, teamId: randomUUID() },
      { ...authority.scope, tokenVersion: 2 }]) {
      await assert.rejects(requireSiteAgentObservation(f.prisma, { installationId: f.installation.id,
        scope, observationId: row.id, pageEpoch: input.page.epoch,
        instanceId: input.page.instanceId }), { code: 'SITE_AGENT_PAGE_CHANGED' })
    }
    await f.prisma.siteAgentSessionQuota.update({ where: { installationId_sessionId: {
      installationId: f.installation.id, sessionId: authority.scope.sessionId,
    } }, data: { turns: 60 } })
    await assert.rejects(answerSiteAgent(f.deps, actor, input), { code: 'SITE_AGENT_RATE_LIMIT' })
    assert.equal(f.modelCalls.length, 0)
    for (let index = 0; index < 15; index++) {
      await recordSiteAgentPage(f.prisma, { installationId: f.installation.id, scope: authority.scope,
        page: { ...input.page, instanceId: randomUUID() } })
    }
    await assert.rejects(recordSiteAgentPage(f.prisma, { installationId: f.installation.id,
      scope: authority.scope, page: { ...input.page, instanceId: randomUUID() } }), { code: 'SITE_AGENT_RATE_LIMIT' })
    await f.prisma.siteAgentPageObservation.update({ where: { id: row.id },
      data: { expiresAt: new Date(Date.now() - 1_000) } })
    await recordSiteAgentPage(f.prisma, { installationId: f.installation.id, scope: authority.scope,
      page: { ...input.page, instanceId: randomUUID() } })
    assert.equal(await f.prisma.siteAgentPageObservation.count({ where: {
      installationId: f.installation.id, sessionId: authority.scope.sessionId,
    } }), 16)
  } finally { await f.close() }
})

dbTest('two tabs of one session keep independent page fences while sharing the paid quota', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!
    const first = f.input()
    const second = f.input()
    second.page.instanceId = randomUUID()
    const a = await answerSiteAgent(f.deps, actor, first)
    const b = await answerSiteAgent(f.deps, actor, second)
    const scope = requireSiteAgentScope(actor)
    const secondFence = { installationId: f.installation.id, scope, observationId: b.observationId,
      pageEpoch: second.page.epoch, instanceId: second.page.instanceId }
    await requireSiteAgentObservation(f.prisma, { ...secondFence, observationId: a.observationId,
      instanceId: first.page.instanceId })
    await assert.rejects(requireSiteAgentObservation(f.prisma, { ...secondFence,
      instanceId: first.page.instanceId }), { code: 'SITE_AGENT_PAGE_CHANGED' })
    await recordSiteAgentPage(f.prisma, { installationId: f.installation.id, scope,
      page: { ...first.page, epoch: randomUUID() } })
    await requireSiteAgentObservation(f.prisma, secondFence)
    await assert.rejects(answerSiteAgent(f.deps, actor, first), { code: 'SITE_AGENT_PAGE_CHANGED' })
    await f.prisma.siteAgentSessionQuota.update({ where: { installationId_sessionId: {
      installationId: f.installation.id, sessionId: scope.sessionId,
    } }, data: { turns: 60 } })
    const third = f.input()
    third.page.instanceId = randomUUID()
    await assert.rejects(answerSiteAgent(f.deps, actor, third), { code: 'SITE_AGENT_RATE_LIMIT' })
  } finally { await f.close() }
})

dbTest('Fastify routes keep same-origin reads usable and reject untrusted writes and payer input', async () => {
  const f = await fixture()
  const reviewLogs: unknown[] = []
  const app = Fastify({ logger: { stream: { write: (chunk: string) => {
    const event = JSON.parse(chunk)
    if (event.msg === 'site_agent.procedure_review') {
      reviewLogs.push({ requestId: event.requestId, decision: event.siteAgentReview })
    }
  } } } })
  let requestActor = f.actors[0]!
  try {
    const routeDeps: Parameters<typeof registerSiteAgentPilotRoutes>[1] = {
      prisma: f.prisma, sharedModelClient: f.deps.modelClient as Parameters<typeof registerSiteAgentPilotRoutes>[1]['sharedModelClient'],
      ledgerIdentity: f.deps.ledgerIdentity, decisionClient: f.decisionClient, siteAgentPilot: f.deps.pilot,
      config: { mode: 'local', api: {},
        model: { baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek' },
      } as Parameters<typeof registerSiteAgentPilotRoutes>[1]['config'],
      requireActorContext: () => requestActor,
      requireUserActor: (actor): actor is AuthorizedActionContext & {
        actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
      } => actor.actor.actorType === 'user',
      isJsonContentType: (request) => request.headers['content-type']?.includes('application/json') ?? false,
    }
    registerSiteAgentPilotRoutes(app, routeDeps, { authorize: f.deps.authorize })
    assert.equal((await app.inject({ method: 'GET', url: '/api/site-agent/pilot' })).statusCode, 200)
    assert.equal((await app.inject({ method: 'POST', url: '/api/site-agent/chat',
      headers: { origin: 'https://attacker.example.test' }, payload: f.input() })).statusCode, 403)
    assert.equal((await app.inject({ method: 'POST', url: '/api/site-agent/chat', headers: { origin: ORIGIN },
      payload: { ...f.input(), payerTeamId: randomUUID() } })).statusCode, 400)
    const turn = f.input()
    turn.messages.push({ role: 'assistant', content: 'The previous step is complete.' },
      { role: 'user', content: 'teď jen navrhni obecn postup pls, nic nedělej' })
    turn.result = { name: 'page_fill', status: 'dispatched', value: [
      { status: 'dispatched', value: [{ ref: 'r1', status: 'dispatched' }] },
    ] }
    const result = await app.inject({ method: 'POST', url: '/api/site-agent/chat',
      headers: { origin: ORIGIN }, payload: turn })
    assert.equal(result.statusCode, 200, result.body)
    assert.equal(result.headers['cache-control'], 'no-store')
    const teacher = SiteAgentChatResponseSchema.parse(result.json().data)
    assert.equal(teacher.canTeach, true)
    assert.equal(teacher.procedureCandidate, 'Use the New agent control.')
    assert.equal(teacher.reply, 'Open the visible control.')
    assert.deepEqual(teacher.action, { name: 'page_click', arguments: { ref: 'r1' } })
    const modelMessages = f.modelCalls.at(-1)!.messages
    assert.deepEqual(modelMessages.slice(1, -1), turn.messages)
    const context = JSON.parse(modelMessages.at(-1)!.content)
    assert.equal(context.latestHumanGoal, turn.messages.at(-1)!.content)
    assert.deepEqual(context.lastToolResult, turn.result)
    const publication = await app.inject({ method: 'POST', url: '/api/site-agent/procedures',
      headers: { origin: ORIGIN }, payload: { observationId: teacher.observationId,
        pageEpoch: turn.page.epoch, candidate: 'Use the New agent control.', page: turn.page } })
    assert.equal(publication.statusCode, 200, publication.body)
    assert.deepEqual(publication.json().data, { status: 'saved' }, 'Operational diagnostics do not alter the HTTP DTO')
    assert.deepEqual(reviewLogs, [{ requestId: requestActor.actionContext.requestId,
      decision: { phase: 'initial', outcome: 'safe', safeThresholdMet: true, choiceConsistent: true } }])
    assert.equal(JSON.stringify(reviewLogs).includes('New agent'), false)
    assert.equal(JSON.stringify(reviewLogs).includes('probabilities'), false)
    f.onModel(() => { f.setRole('member') })
    const demoted = await app.inject({ method: 'POST', url: '/api/site-agent/chat',
      headers: { origin: ORIGIN }, payload: f.input() })
    assert.equal(demoted.statusCode, 200, demoted.body)
    assert.equal(demoted.json().data.canTeach, false)
    assert.equal('procedureCandidate' in demoted.json().data, false)
    assert.match(f.modelCalls.at(-1)!.messages[0]!.content, /Teaching is enabled/)
    f.setRole('admin')
    f.answer({ reply: '', procedureCandidate: 'Use the New agent control.' })
    const emptyAfterDemotion = await app.inject({ method: 'POST', url: '/api/site-agent/chat',
      headers: { origin: ORIGIN }, payload: f.input() })
    assert.equal(emptyAfterDemotion.statusCode, 502)
    assert.equal(emptyAfterDemotion.json().error.code, 'SITE_AGENT_MODEL_INVALID')
    f.onModel(() => {})
    f.setRole('admin')
    f.answer({ reply: 'Consumer answer.', procedureCandidate: 'Use the New agent control.' })
    requestActor = f.actors[1]!
    const consumer = await app.inject({ method: 'POST', url: '/api/site-agent/chat',
      headers: { origin: ORIGIN }, payload: f.input() })
    assert.equal(consumer.statusCode, 200, consumer.body)
    assert.equal(consumer.json().data.canTeach, false)
    assert.equal('procedureCandidate' in consumer.json().data, false)
    assert.match(f.modelCalls.at(-1)!.messages[0]!.content, /Teaching is disabled/)
    const noGoal = f.input()
    noGoal.messages = [{ role: 'assistant', content: 'No human request.' }]
    assert.equal((await app.inject({ method: 'POST', url: '/api/site-agent/chat', headers: { origin: ORIGIN },
      payload: noGoal })).statusCode, 400)
    f.answer(new SyntaxError('PRIVATE MODEL DATA'))
    const invalid = await app.inject({ method: 'POST', url: '/api/site-agent/chat',
      headers: { origin: ORIGIN }, payload: f.input() })
    assert.equal(invalid.statusCode, 502)
    assert.ok(!invalid.body.includes('PRIVATE'))
    f.answer({ reply: '' })
    assert.equal((await app.inject({ method: 'POST', url: '/api/site-agent/chat',
      headers: { origin: ORIGIN }, payload: f.input() })).statusCode, 502)
    f.answer({ reply: 'Unsafe', action: { name: 'help_show', arguments: {} } })
    assert.equal((await app.inject({ method: 'POST', url: '/api/site-agent/chat',
      headers: { origin: ORIGIN }, payload: f.input() })).statusCode, 502)
  } finally { await app.close(); await f.close() }
})

dbTest('drop-in bootstrap admits one registered origin and frame calls reuse consumer-team billing', async () => {
  const f = await fixture()
  const app = Fastify()
  const hostOrigin = 'https://shop.example.test'
  try {
    await f.prisma.siteAgentInstallation.update({ where: { id: f.installation.id },
      data: { frontendOrigin: hostOrigin } })
    await app.register(cors, createApiCorsOptions({ allowedOrigins: new Set([ORIGIN]), mode: 'hosted' }))
    const deps: Parameters<typeof registerSiteAgentEmbedRoutes>[1] = {
      prisma: f.prisma,
      sharedModelClient: f.deps.modelClient as Parameters<typeof registerSiteAgentEmbedRoutes>[1]['sharedModelClient'],
      ledgerIdentity: f.deps.ledgerIdentity, decisionClient: f.decisionClient, siteAgentFrameOrigin: ORIGIN,
      config: { mode: 'hosted', api: {},
        model: { baseUrl: 'https://ledger.unlikeotherai.com/v1/deepseek' },
      } as Parameters<typeof registerSiteAgentEmbedRoutes>[1]['config'],
      requireActorContext: () => f.actors[1]!,
      requireUserActor: (actor): actor is AuthorizedActionContext & {
        actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
      } => actor.actor.actorType === 'user',
      isJsonContentType: (request) => request.headers['content-type']?.includes('application/json') ?? false,
    }
    registerSiteAgentEmbedRoutes(app, deps, { authorize: f.deps.authorize })
    registerSiteAgentScriptRoute(app, Buffer.from('window.fixture = true;'))
    const publicId = f.installation.publicId
    const path = `/api/site-agent/installations/${publicId}/bootstrap?origin=${encodeURIComponent(hostOrigin)}`
    const bootstrap = await app.inject({ method: 'GET', url: path, headers: { origin: hostOrigin } })
    assert.equal(bootstrap.statusCode, 200, bootstrap.body)
    assert.equal(bootstrap.headers['access-control-allow-origin'], hostOrigin)
    assert.equal(bootstrap.headers['access-control-allow-credentials'], undefined)
    assert.deepEqual(bootstrap.json().data, { installationPublicId: publicId, hostOrigin, frameOrigin: ORIGIN,
      framePath: `/site-agent/embed/${publicId}` })
    const denied = await app.inject({ method: 'GET', url: path, headers: { origin: 'https://attacker.example.test' } })
    assert.equal(denied.statusCode, 403)
    assert.equal(denied.headers['access-control-allow-origin'], undefined)
    const policy = await app.inject({ method: 'GET', url: `/api/site-agent/frame-policy/${publicId}` })
    assert.equal(policy.statusCode, 204)
    assert.equal(policy.headers['x-nessie-frame-ancestor'], hostOrigin)
    const input = f.input()
    input.page.routeTemplate = '/'
    const prefix = `/api/site-agent/embed/${publicId}`
    assert.equal((await app.inject({ method: 'GET', url: `${prefix}/config` })).json().data.canTeach, false)
    const frameHeaders = { origin: ORIGIN, 'x-nessie-site-origin': hostOrigin }
    const chat = await app.inject({ method: 'POST', url: `${prefix}/chat`, headers: frameHeaders, payload: input })
    assert.equal(chat.statusCode, 200, chat.body)
    assert.equal(f.modelCalls[0]!.usage!.teamId, f.actors[1]!.tenant.teamId)
    assert.equal((await app.inject({ method: 'POST', url: `${prefix}/chat`, headers: { origin: hostOrigin },
      payload: input })).statusCode, 403)
    await f.prisma.siteAgentInstallation.update({ where: { id: f.installation.id },
      data: { frontendOrigin: 'https://new-shop.example.test' } })
    assert.equal((await app.inject({ method: 'POST', url: `${prefix}/chat`, headers: frameHeaders,
      payload: input })).statusCode, 403)
    const script = await app.inject({ method: 'GET', url: '/api/site-agent/script.js' })
    assert.equal(script.statusCode, 200)
    assert.match(String(script.headers['content-type']), /javascript/)
    assert.equal(script.headers['cross-origin-resource-policy'], 'cross-origin')
    // This case owns the tombstone read fence; the separate lifecycle test owns deletion authority.
    await f.prisma.siteAgentInstallation.update({ where: { id: f.installation.id },
      data: { state: 'deleted', deletedAt: new Date() } })
    assert.equal((await app.inject({ method: 'POST', url: `${prefix}/chat`, headers: frameHeaders,
      payload: input })).statusCode, 404)
    assert.equal(f.modelCalls.length, 1)
  } finally { await app.close(); await f.close() }
})
