import assert from 'node:assert/strict'
import test from 'node:test'
import { captureSiteAgentPublicationContext, SiteAgentChatInputSchema } from '@nessie/schemas'
import { answerSiteAgent } from '../src/services/site-agent-chat.js'
import { siteAgentSnapshotHash } from '../src/services/site-agent-observations.js'
import { publishSiteAgentProcedure } from '../src/services/site-agent-procedures.js'
import { fixture } from './site-agent-pilot-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const privateHuman = 'Customer-provided value: Soukromá Květinka.'
const privateResult = 'Semantic reader source: soukromá Lenka Nováková.'

dbTest('Jev and anonymization receive exact private context while only its digest persists', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!, input = f.input()
    input.messages.push({ role: 'user', content: privateHuman },
      { role: 'assistant', content: 'Current-page assistant plan with a private label.' })
    input.result = { name: 'page_tool_execute', status: 'dispatched', value: { text: privateResult } }
    const context = captureSiteAgentPublicationContext(input)
    const observed = await answerSiteAgent(f.deps, actor, input)
    const model = JSON.parse(f.modelCalls.at(-1)!.messages.at(-1)!.content)
    assert.equal(model.currentPage.text, input.page.text)
    assert.equal(model.currentPage.tools, undefined)
    assert.equal(model.currentPage.capabilities, undefined)
    assert.deepEqual(model.lastToolResult, context.result)
    assert.deepEqual(f.modelCalls.at(-1)!.messages.slice(1, -1), context.messages)
    f.privacy(['private', 'safe'])
    assert.deepEqual(await publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor, {
      observationId: observed.observationId, pageEpoch: input.page.epoch, page: input.page, context,
      candidate: `Enter ${privateHuman} using ${privateResult}`,
    }), { status: 'saved' })
    for (const review of f.reviewInputs) {
      const state = review.state as { groundingContext: { evidence: { context: unknown } } }
      assert.deepEqual(state.groundingContext.evidence.context, context)
    }
    const rewrite = JSON.parse(f.rewriteMessages[0]!.at(-1)!.content)
    assert.deepEqual(rewrite.groundingContext.evidence.context, context)
    const observations = await f.prisma.ephemeralAuthToken.findMany({
      where: { kind: 'site_agent_page_observation', subjectId: f.installation.id },
    })
    // Admission hashes the schema-validated page sent to inference. Zod normalizes
    // its key order; the fixture's pre-parse object has a different insertion order.
    assert.equal((observations[0]!.payload as { snapshotHash?: string }).snapshotHash,
      siteAgentSnapshotHash(SiteAgentChatInputSchema.parse(input).page, context))
    const procedures = await f.prisma.siteAgentProcedure.findMany({ where: { installationId: f.installation.id } })
    const audit = await f.prisma.auditLog.findMany({ where: { organizationId: actor.tenant.organizationId } })
    const durable = JSON.stringify({ observations, procedures, audit })
    assert.equal(durable.includes(privateHuman), false)
    assert.equal(durable.includes(privateResult), false)
    assert.equal(durable.includes('Current-page assistant plan'), false)
    assert.equal(procedures[0]!.text, 'Use the New agent control.')
  } finally { await f.close() }
})

dbTest('changing any sent role, human content or semantic result cannot reuse a publication digest', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!, input = f.input()
    input.messages.push({ role: 'assistant', content: 'Same words with their original assistant role.' })
    input.result = { name: 'page_tool_execute', status: 'dispatched', value: privateResult }
    const context = captureSiteAgentPublicationContext(input)
    const observed = await answerSiteAgent(f.deps, actor, input)
    const variants = [
      { ...context, result: null },
      { ...context, result: { ...context.result!, value: 'Forged replacement' } },
      { ...context, messages: [{ role: 'user' as const, content: 'Different human request' }] },
      { ...context, messages: [...context.messages, { role: 'assistant' as const, content: 'Added history' }] },
      { ...context, messages: context.messages.map((message) => ({ ...message, role: 'user' as const })) },
    ]
    for (const changed of variants) await assert.rejects(publishSiteAgentProcedure({ ...f.deps,
      decisionClient: f.decisionClient }, actor, { observationId: observed.observationId,
      pageEpoch: input.page.epoch, page: input.page, context: changed, candidate: 'Use the New agent control.' }),
    { code: 'SITE_AGENT_PAGE_CHANGED' })
    assert.equal(f.reviewInputs.length, 0)
    assert.equal(await f.prisma.siteAgentProcedure.count({ where: { installationId: f.installation.id } }), 0)
  } finally { await f.close() }
})

dbTest('invalid complete context is refused before inference, page admission or paid quota', async () => {
  const f = await fixture()
  try {
    const input = f.input()
    input.result = { name: 'page_tool_execute', status: 'dispatched', value: 'x'.repeat(128001) }
    await assert.rejects(answerSiteAgent(f.deps, f.actors[0]!, input), { code: 'SITE_AGENT_PAGE_CHANGED' })
    assert.equal(f.modelCalls.length, 0)
    assert.equal(await f.prisma.ephemeralAuthToken.count({
      where: { kind: 'site_agent_page_observation', subjectId: f.installation.id },
    }), 0)
    assert.equal(await f.prisma.systemCursor.count({
      where: { namespace: 'site_agent_session_quota', groupKey: f.installation.id },
    }), 0)
  } finally { await f.close() }
})

dbTest('oversized complete review context refuses before Jev rather than dropping private context tails', async () => {
  const f = await fixture()
  try {
    const actor = f.actors[0]!, input = f.input()
    input.result = { name: 'page_tool_execute', status: 'dispatched', value: '界'.repeat(10000) }
    const context = captureSiteAgentPublicationContext(input)
    const observed = await answerSiteAgent(f.deps, actor, input)
    assert.deepEqual(await publishSiteAgentProcedure({ ...f.deps, decisionClient: f.decisionClient }, actor, {
      observationId: observed.observationId, pageEpoch: input.page.epoch, page: input.page, context,
      candidate: 'Use the New agent control.',
    }), { status: 'refused', reason: 'oversized' })
    assert.equal(f.reviewInputs.length, 0)
    assert.equal(f.rewrites.length, 0)
    assert.equal(await f.prisma.siteAgentProcedure.count({ where: { installationId: f.installation.id } }), 0)
  } finally { await f.close() }
})
