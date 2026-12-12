import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { captureSiteAgentPublicationContext, type SiteAgentChatInput } from '@nessie/schemas'
import { answerSiteAgent } from '../src/services/site-agent-chat.js'
import { recordSiteAgentPage } from '../src/services/site-agent-observations.js'
import { publishSiteAgentProcedure } from '../src/services/site-agent-procedures.js'
import { requireSiteAgentScope } from '../src/services/site-agent-authority.js'
import { fixture } from './site-agent-pilot-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const fingerprint = 'a'.repeat(64)
const nextFingerprint = 'b'.repeat(64)
const context = (f: Awaited<ReturnType<typeof fixture>>) =>
  JSON.parse(f.modelCalls.at(-1)!.messages.at(-1)!.content)
const nativePage = (input: SiteAgentChatInput) => {
  input.page.tools.push({ name: 'page_tool_execute', description: 'Use a currently indexed function.',
    inputSchema: { type: 'object' } })
  input.page.capabilities = [{ ref: 'capability-current', name: 'Customer-only custom function',
    description: 'A private customer label used only as current-page evidence.',
    inputSchema: { type: 'object', properties: { 'Private custom field': { type: 'string' } } },
    annotations: { readOnlyHint: false, consequentialHint: true, untrustedContentHint: true } }]
  return input
}

dbTest('reviewed guidance is tied to the complete current capability version without persisting definitions', async () => {
  const f = await fixture()
  try {
    const teacher = f.actors[0]!
    const input = nativePage(f.input())
    const observed = await answerSiteAgent(f.deps, teacher, input)
    assert.deepEqual(await publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, teacher, {
      observationId: observed.observationId, pageEpoch: input.page.epoch, page: input.page,
      context: captureSiteAgentPublicationContext(input),
      candidate: 'Use the visible New agent control.',
    }), { status: 'saved' })
    const state = f.reviewInputs[0]!.state as { groundingContext: { evidence: unknown } }
    assert.deepEqual(state.groundingContext.evidence, { title: input.page.title,
      text: input.page.text, tools: input.page.tools, capabilities: input.page.capabilities,
      context: captureSiteAgentPublicationContext(input) })
    const procedures = await f.prisma.siteAgentProcedure.findMany({ where: { installationId: f.installation.id } })
    assert.equal(procedures[0]!.capabilityFingerprint, fingerprint)
    const observations = await f.prisma.ephemeralAuthToken.findMany({
      where: { kind: 'site_agent_page_observation', subjectId: f.installation.id },
    })
    assert.equal((observations[0]!.payload as { capabilityFingerprint?: string }).capabilityFingerprint, fingerprint)
    assert.equal(JSON.stringify({ procedures, observations }).includes('Private custom'), false)
    assert.equal(JSON.stringify({ procedures, observations }).includes('Customer-only'), false)
    await answerSiteAgent(f.deps, f.actors[1]!, nativePage(f.input()))
    assert.deepEqual(context(f).publishedProcedures, ['Use the visible New agent control.'])
    const updated = nativePage(f.input())
    updated.page.capabilityFingerprint = nextFingerprint
    await answerSiteAgent(f.deps, f.actors[1]!, updated)
    assert.deepEqual(context(f).publishedProcedures, [])
  } finally { await f.close() }
})

dbTest('unversioned, stale, other-route and incomplete-index procedures never reach inference', async () => {
  const f = await fixture()
  try {
    for (const [text, capabilityFingerprint, routeTemplate] of [
      ['legacy guidance', null, '/admin/agents'],
      ['stale guidance', nextFingerprint, '/admin/agents'],
      ['other route guidance', fingerprint, '/admin/site-agents'],
      ['current guidance', fingerprint, '/admin/agents'],
    ] as const) await f.prisma.siteAgentProcedure.create({ data: {
      installationId: f.installation.id, sourceObservationId: randomUUID(), text, capabilityFingerprint, routeTemplate,
    } })
    await answerSiteAgent(f.deps, f.actors[1]!, f.input())
    assert.deepEqual(context(f).publishedProcedures, ['current guidance'])
    for (const status of ['unavailable', 'truncated'] as const) {
      const input = f.input()
      input.page.capabilityStatus = status
      const observed = await answerSiteAgent(f.deps, f.actors[0]!, input)
      assert.deepEqual(context(f).publishedProcedures, [])
      assert.deepEqual(await publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, f.actors[0]!, {
        observationId: observed.observationId, pageEpoch: input.page.epoch, page: input.page, candidate: 'Use New agent.',
        context: captureSiteAgentPublicationContext(input),
      }), { status: 'refused', reason: 'capability_index_unavailable' })
    }
    assert.equal(f.reviewInputs.length, 0, 'An incomplete index cannot produce paid publication review')
  } finally { await f.close() }
})

dbTest('definition changes retire publication during review while retaining its original evidence', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!
    const input = nativePage(f.input())
    const observed = await answerSiteAgent(f.deps, actor, input)
    f.onReview(async () => {
      await recordSiteAgentPage(f.prisma, { installationId: f.installation.id, scope: requireSiteAgentScope(actor),
        page: { ...input.page, epoch: randomUUID() } })
    })
    await assert.rejects(publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor, {
      observationId: observed.observationId, pageEpoch: input.page.epoch, page: input.page,
      context: captureSiteAgentPublicationContext(input),
      candidate: 'Use the visible New agent control.',
    }), { code: 'SITE_AGENT_PAGE_CHANGED' })
    assert.equal(await f.prisma.siteAgentProcedure.count({ where: { installationId: f.installation.id } }), 0)
  } finally { await f.close() }
})

dbTest('native selections bind current refs and versions; invented and unavailable functions are rejected', async () => {
  const f = await fixture()
  try {
    const input = nativePage(f.input())
    const action = { name: 'page_tool_execute', arguments: {
      ref: 'capability-current', capabilityFingerprint: fingerprint, arguments: {},
    } }
    f.toolCalls([{ toolCallId: randomUUID(), toolName: 'native_0', arguments: {} }])
    assert.deepEqual((await answerSiteAgent(f.deps, f.actors[0]!, input)).action, action)
    for (const toolName of ['native_1', 'invented-ref', 'page_tool_execute']) {
      f.toolCalls([{ toolCallId: randomUUID(), toolName, arguments: action.arguments }])
      await assert.rejects(answerSiteAgent(f.deps, f.actors[0]!, input), { code: 'SITE_AGENT_MODEL_INVALID' })
    }
    f.toolCalls([{ toolCallId: randomUUID(), toolName: 'native_0', arguments: {} }])
    input.page.capabilityStatus = 'unavailable'
    await assert.rejects(answerSiteAgent(f.deps, f.actors[0]!, input), { code: 'SITE_AGENT_MODEL_INVALID' })
    input.page.capabilityStatus = 'ready'
    input.progress = [{ fromRouteTemplate: '/private-record-address', toRouteTemplate: '/admin/agents',
      action: 'page_click', status: 'dispatched' }]
    const calls = f.modelCalls.length
    await assert.rejects(answerSiteAgent(f.deps, f.actors[0]!, input), { code: 'SITE_AGENT_ROUTE_UNSUPPORTED' })
    assert.equal(f.modelCalls.length, calls)
  } finally { await f.close() }
})
