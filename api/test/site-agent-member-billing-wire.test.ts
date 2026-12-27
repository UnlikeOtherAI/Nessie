import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import test from 'node:test'
import {
  createLedgerDecisionClient, createLedgerIdentityService, createModelClient, inferenceTransport,
  type LedgerAttribution, type ModelUsageSink,
} from '@nessie/runtime'
import { captureSiteAgentPublicationContext, type AuthorizedActionContext } from '@nessie/schemas'

import { createSiteAgentDecisionClient } from '../src/services/site-agent-decision-client.js'
import { answerSiteAgent } from '../src/services/site-agent-chat.js'
import { publishSiteAgentProcedure } from '../src/services/site-agent-procedures.js'
import { fixture } from './site-agent-pilot-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const AUDIENCE = 'https://ledger.unlikeotherai.com'
const SOURCE = 'api.nessie.test'
type Claims = Record<string, unknown>

// These ephemeral keys and the synthetic UOA/provider responses test the signed wire,
// not live UOA membership, responsible-account selection or a customer debit.
const keys = () => generateKeyPairSync('rsa', { modulusLength: 2048 })
const signedToken = (claims: Claims, key: ReturnType<typeof keys>['privateKey']) => {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'fixture', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const input = `${header}.${body}`
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), key).toString('base64url')}`
}
const verifiedClaims = (token: string, key: ReturnType<typeof keys>['publicKey']): Claims => {
  const [header, payload, signature] = token.split('.')
  assert.ok(header && payload && signature)
  assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), key,
    Buffer.from(signature, 'base64url')), true, 'The outgoing header must contain a real RS256 signature')
  assert.equal(JSON.parse(Buffer.from(header, 'base64url').toString()).alg, 'RS256')
  return JSON.parse(Buffer.from(payload, 'base64url').toString()) as Claims
}

dbTest('member chat and authorised privacy calls carry real signed selected-team headers to both clients', async (t) => {
  const f = await fixture()
  const memberId = randomUUID()
  const member = structuredClone(f.actors[1]!)
  member.actor = { actorId: memberId, actorType: 'user', roles: ['member'] }
  member.actionContext = { requestId: randomUUID(), sessionId: randomUUID(), uoaIdentity: {
    ...member.actionContext.uoaIdentity!, subject: `uoa_${memberId}`,
  } }
  const teacher = f.actors[0]!
  const nessieKeys = keys()
  const uoaKeys = keys()
  const exchanges: Claims[] = []
  const wires: Array<{ endpoint: 'chat' | 'jev'; context: Claims; delegation: Claims }> = []
  const metered: Array<{ invocations: Parameters<ModelUsageSink>[0]; usage: LedgerAttribution }> = []
  const recordUsage: ModelUsageSink = async (invocations, usage) => { metered.push({ invocations, usage }) }
  const expectedActor = (subject: unknown) => {
    const actor = [member, teacher].find((candidate) => candidate.actionContext.uoaIdentity!.subject === subject)
    assert.ok(actor, 'The outgoing call must name an admitted human, never the installation agent owner')
    return actor
  }
  const checkWire = (endpoint: 'chat' | 'jev', headers: HeadersInit | undefined) => {
    const outgoing = new Headers(headers)
    assert.equal(outgoing.get('authorization'), 'Bearer synthetic-ledger-key')
    const context = verifiedClaims(outgoing.get('x-nessie-context') ?? '', nessieKeys.publicKey)
    const delegation = verifiedClaims(outgoing.get('x-uoa-delegation') ?? '', uoaKeys.publicKey)
    const actor = expectedActor(context.sub)
    assert.equal(context.aud, AUDIENCE)
    assert.equal(context.source_domain, SOURCE)
    assert.equal(context.actor_id, actor.actor.actorId)
    assert.equal(context.user_id, actor.actor.actorId)
    assert.equal(context.organization_id, actor.tenant.organizationId)
    assert.equal(context.team_id, actor.tenant.teamId)
    assert.equal(context.request_id, actor.actionContext.requestId)
    assert.equal(context.agent_id, f.installation.agentId, 'The product agent is provenance, not the payer')
    assert.equal(context.system_component, 'site-agent-pilot')
    assert.equal(delegation.sub, actor.actionContext.uoaIdentity!.subject)
    assert.equal(delegation.aud, AUDIENCE)
    assert.equal(delegation.scope, 'ai.invoke')
    assert.equal(delegation.product, 'nessie')
    assert.deepEqual(delegation.active, { orgId: actor.actionContext.uoaIdentity!.organizationId,
      teamId: actor.actionContext.uoaIdentity!.teamId })
    assert.equal('payer_id' in context || 'owner_id' in context || 'billing_account_id' in context, false)
    wires.push({ endpoint, context, delegation })
  }
  try {
    await f.prisma.user.create({ data: { id: memberId, email: `${memberId}@test.local`, displayName: 'Member fixture' } })
    const sessionId = member.actionContext.sessionId!
    await f.prisma.authSession.create({ data: { id: sessionId, userId: memberId } })
    await f.prisma.refreshToken.create({ data: { id: randomUUID(), familyId: randomUUID(), sessionId,
      userId: memberId, providerId: 'uoa', providerType: 'uoa', tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 3_600_000) } })
    await f.prisma.integratedProduct.findUniqueOrThrow({ where: { slug: 'deep-water' } })
    for (const actor of [member, teacher]) {
      await f.prisma.productAccountLink.create({ data: { organizationId: actor.tenant.organizationId,
        userId: actor.actor.actorId, productSlug: 'deep-water', status: 'linked',
        uoaSub: actor.actionContext.uoaIdentity!.subject, uoaTokenVersion: 1,
        activeOrgId: 'unrelated-last-seen-org', activeTeamId: 'unrelated-last-seen-team' } })
    }
    const ledgerIdentity = createLedgerIdentityService({ prisma: f.prisma, settings: {
      authBaseUrl: 'https://uoa.example.test', clientSecret: 'synthetic-domain-secret',
      configUrl: `https://${SOURCE}/api/auth/sso/config`, kid: 'fixture', ledgerAudience: AUDIENCE,
      privateKeyPem: nessieKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), sourceDomain: SOURCE,
    }, fetchImpl: async (url, init) => {
      assert.equal(new URL(url.toString()).origin, 'https://uoa.example.test')
      const request = JSON.parse(String(init?.body)) as Claims
      assert.equal(request.product, 'nessie')
      assert.equal(request.resource, AUDIENCE)
      assert.equal(request.scope, 'ai.invoke')
      const assertion = verifiedClaims(String(request.subject_token), nessieKeys.publicKey)
      const actor = expectedActor(assertion.sub)
      assert.equal(assertion.tv, actor.actionContext.uoaIdentity!.tokenVersion)
      assert.deepEqual(assertion.active, { orgId: actor.actionContext.uoaIdentity!.organizationId,
        teamId: actor.actionContext.uoaIdentity!.teamId })
      exchanges.push(assertion)
      return Response.json({ expires_in: 300, access_token: signedToken({
        sub: assertion.sub, tv: assertion.tv, active: assertion.active, scope: 'ai.invoke', product: 'nessie',
        aud: AUDIENCE, source_domain: SOURCE, exp: Math.floor(Date.now() / 1000) + 300,
      }, uoaKeys.privateKey) })
    } })
    const requestHeaders = (usage: LedgerAttribution) =>
      ledgerIdentity.requestHeaders(usage, { requireUoaIdentity: true })
    let chatCalls = 0
    t.mock.method(inferenceTransport, 'fetch', async (url: string, init: RequestInit) => {
      assert.equal(url, `${AUDIENCE}/v1/deepseek/chat/completions`)
      checkWire('chat', init.headers)
      chatCalls++
      const content = chatCalls <= 2 ? { reply: 'The generic procedure is prepared.', turnState: 'complete',
        procedureCandidate: 'Use the New agent control.' } : { text: 'Use the New agent control.' }
      const request = JSON.parse(String(init.body)) as { tools?: Array<{ function: { name: string;
        parameters: { properties: Record<string, unknown> } } }> }
      const native = request.tools?.find((tool) => tool.function.name === 'finish_turn')
      const { procedureCandidate: candidate, ...answer } = content as { reply?: string; turnState?: string;
        procedureCandidate?: string; text?: string }
      const message = native ? { role: 'assistant', content: null, tool_calls: [{ id: randomUUID(),
        type: 'function', function: { name: 'finish_turn', arguments: JSON.stringify({ ...answer,
          ...(native.function.parameters.properties.procedureCandidate ? { procedureCandidate: candidate } : {}),
        }) } }] }
        : { role: 'assistant', content: JSON.stringify(content) }
      return Response.json({ id: randomUUID(), model: 'deepseek-flash',
        choices: [{ message, finish_reason: native ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 23, completion_tokens: 11, total_tokens: 34 } })
    })
    const modelClient = createModelClient({ provider: 'deepseek', modelName: 'deepseek-flash',
      baseUrl: `${AUDIENCE}/v1/deepseek`, apiKey: 'synthetic-ledger-key' }, { requestHeaders, recordUsage })
    let jevCalls = 0
    const decisionClient = createLedgerDecisionClient({ baseUrl: `${AUDIENCE}/v1/deepseek`,
      apiKey: 'synthetic-ledger-key', requestHeaders, recordUsage,
      transport: { resolveHost: async () => ['8.8.8.8'], fetchImpl: async (url, init) => {
        assert.equal(url.toString(), `${AUDIENCE}/v1/typesafe/systemone`)
        assert.equal(init.method, 'POST')
        checkWire('jev', init.headers)
        jevCalls++
        const choice = jevCalls === 1 ? 'private' : 'safe'
        return Response.json({ model: 'jev-latest', answers: { privacy: { type: 'choice', choice,
          probabilities: { safe: 0, private: 0, unsafe: 0, uncertain: 0, [choice]: 1 } } },
        usage: { input_tokens: 31, output_tokens: 7 } })
      } } })
    const siteAgentDecisionClient = createSiteAgentDecisionClient({ provider: 'deepseek', modelName: 'deepseek-flash',
      baseUrl: `${AUDIENCE}/v1/deepseek`, apiKey: 'synthetic-ledger-key' }, { requestHeaders, recordUsage })
    const deps = { ...f.deps, modelClient, siteAgentDecisionClient, ledgerIdentity, decisionClient }
    f.setRole('member')
    const memberInput = f.input()
    const memberAnswer = await answerSiteAgent(deps, member, memberInput)
    assert.equal(memberAnswer.canTeach, false)
    assert.equal('procedureCandidate' in memberAnswer, false)
    await assert.rejects(publishSiteAgentProcedure(deps, member, {
      observationId: memberAnswer.observationId, pageEpoch: memberInput.page.epoch,
      candidate: 'Use the New agent control.', page: memberInput.page,
      context: captureSiteAgentPublicationContext(memberInput),
    }), { code: 'SITE_AGENT_TEACHER_REQUIRED' })
    assert.equal(wires.length, 1, 'Member publication refusal must spend no privacy inference')
    assert.notEqual(wires[0]!.context.team_id, f.installation.teamId)
    assert.notEqual(wires[0]!.context.user_id, teacher.actor.actorId)

    f.setRole('admin')
    const teacherInput = f.input()
    const teacherAnswer = await answerSiteAgent(deps, teacher, teacherInput)
    const saved = await publishSiteAgentProcedure(deps, teacher, {
      observationId: teacherAnswer.observationId, pageEpoch: teacherInput.page.epoch,
      candidate: 'Use private customer Květinka in the New agent control.', page: teacherInput.page,
      context: captureSiteAgentPublicationContext(teacherInput),
    })
    assert.deepEqual(saved, { status: 'saved' })
    assert.deepEqual(wires.map(({ endpoint }) => endpoint), ['chat', 'chat', 'jev', 'chat', 'jev'])
    assert.deepEqual(metered.map(({ invocations }) => invocations[0]!.provider),
      ['deepseek', 'deepseek', 'typesafe', 'deepseek', 'typesafe'])
    assert.equal(exchanges.length, 2, 'Each exact human/team obtains its own delegation; later calls reuse its bounded grant')
    for (const [index, event] of metered.entries()) {
      const actor: AuthorizedActionContext = index === 0 ? member : teacher
      assert.equal(event.usage.organizationId, actor.tenant.organizationId)
      assert.equal(event.usage.teamId, actor.tenant.teamId)
      assert.equal(event.usage.userId, actor.actor.actorId)
      assert.equal(event.usage.sessionId, actor.actionContext.sessionId)
      assert.deepEqual(event.usage.uoaIdentity, actor.actionContext.uoaIdentity)
      assert.equal(event.usage.systemComponent, 'site-agent-pilot')
    }
    assert.equal(metered[2]!.invocations[0]!.metadata?.wireProtocol, 'jev_systemone')
    assert.equal(metered[4]!.invocations[0]!.metadata?.wireProtocol, 'jev_systemone')
    const rows = await f.prisma.siteAgentProcedure.findMany({ where: { installationId: f.installation.id } })
    assert.deepEqual(rows.map(({ text }) => text), ['Use the New agent control.'])
  } finally {
    await f.prisma.user.deleteMany({ where: { id: memberId } })
    await f.close()
  }
})
