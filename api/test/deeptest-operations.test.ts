import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError, type UoaDeepTestComplianceClient } from '@nessie/runtime'
import { CODE_REVIEW_INPUTS, CommsContactAgentRequestSchema, type CodeReviewsAgentAnswer } from '@nessie/schemas'

import type { McpToolContext } from '../src/mcp/tool-context.js'
import { codeReviewTools } from '../src/mcp/tools/code-reviews.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createCodeReviewsAgentOperation } from '../src/services/deeptest-agent-operation.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { finding, inWorld, type World } from './support/deeptest-review-world.js'

// The review page, a connected program and the person's own assistant decide about the same findings.
type Answer = Record<string, never> & { [key: string]: unknown }

const programFor = (w: World) => {
  const tools = new Map(codeReviewTools().map((tool) => [tool.name, tool]))
  return (name: string, input: Record<string, unknown>, scopes = ['boards_read', 'boards_write']) =>
    tools.get(`nessie_code_review_${name}`)!.run(
      { actorContext: w.actor, codeReviews: w.deps, scopes } as unknown as McpToolContext,
      input,
    ) as Promise<Answer>
}

const assistantFor = async (w: World, prisma: PrismaClient) => {
  const { organizationId, teamId } = w.actor.tenant as { organizationId: string; teamId: string }
  const home = await ensurePersonalAssistantBootstrap(prisma, { organizationId, teamId, userId: w.user.id })
  const trigger = await prisma.message.create({ data: {
    threadId: home.threadId, userId: w.user.id, role: 'user', content: 'Založ mi z těch nálezů tikety, prosím.' } })
  const run = await prisma.run.create({ data: {
    agentId: home.agentId, threadId: home.threadId, triggerMessageId: trigger.id, status: 'running' } })
  for (const toolId of ['code_reviews_read', 'code_reviews_change']) {
    await prisma.toolRegistryEntry.upsert({
      where: { organizationId_scopeKey_toolId: { organizationId, scopeKey: 'builtin', toolId } },
      create: { organizationId, scopeKey: 'builtin', toolId, builtin: true, enabled: true, handlerKind: 'builtin',
        label: toolId, description: 'Isolated fixture', overview: 'Isolated fixture', safe: false },
      update: { enabled: true },
    })
  }
  const operate = createCodeReviewsAgentOperation({
    prisma,
    encryptionKeyRing: w.deps.encryptionKeyRing,
    personDisplays: w.deps.personDisplays,
    deepTestClient: w.deps.deepTestClient,
    realtimeHub: null,
    isProjectAccessibleToActor: async () => w.state.access.read,
    canActorModifyProject: async () => w.state.access.change,
    humanAuthority: { prepare: async () => ({
      decision: { status: 'allowed', entitlements: { kind: 'local' }, recheckBy: null }, receipt: {} }) },
  } as unknown as RouteDeps)
  return (tool: 'code_reviews_change' | 'code_reviews_read', input: Record<string, unknown>, as = w.user.id) => {
    const request = CommsContactAgentRequestSchema.parse({
      agentId: home.agentId, runId: run.id,
      action: { operation: 'code_reviews', call: { tool, input } },
      actorContext: { ...w.actor, actor: { ...w.actor.actor, actorId: as },
        actionContext: { ...w.actor.actionContext, agentId: home.agentId, channelId: home.channelId, toolId: tool } },
    })
    if (request.action.operation !== 'code_reviews') throw new Error('unreachable')
    return operate(request, request.action) as Promise<CodeReviewsAgentAnswer & { result: Answer }>
  }
}

inWorld('a program reads a review, ignores findings and makes tickets of the rest, as its page does', async (w) => {
  assert.deepEqual(codeReviewTools().map(({ name }) => name).sort(),
    Object.keys(CODE_REVIEW_INPUTS).map((name) => `nessie_code_review_${name}`).sort())
  const call = programFor(w)
  const projectId = w.project.id
  const repository = { host: 'github', repository: 'northwind/orders', branch: 'main' }
  assert.deepEqual((await call('project_list', {})).ordinary, [], 'nothing to review is set yet')
  assert.equal((await call('start', { projectId })).code, 'REPOSITORY_REQUIRED', 'a refusal is an answer, not an error')
  assert.equal((await call('start', { projectId, repository, inference: 'nessie' })).code, 'DEEPTEST_INFERENCE_UNAVAILABLE')
  assert.equal((await call('start', { projectId, repository, tracks: ['security'] })).code, 'SECURITY_PROJECT_REQUIRED')
  await call('start', { projectId, repository })
  const [listed, ...others] = (await call('project_list', {})).ordinary as { id: string; repository: object; latestReview: object }[]
  assert.deepEqual([listed?.id, listed?.repository, others],
    [projectId, { host: 'github', label: 'northwind/orders', branch: 'main' }, []])
  assert.ok(listed?.latestReview)
  w.state.access = { read: false, change: false }
  assert.deepEqual((await call('project_list', {})).ordinary, [], 'a project they may not open is not named')
  w.state.access = { read: true, change: true }

  const list = await call('finding_list', { projectId, severities: ['high'], limit: 1 }) as unknown as {
    findings: { id: string; severity: string }[]; nextOffset: number; total: number }
  assert.deepEqual([list.total, list.nextOffset, list.findings.length], [2, 1, 1])
  await call('findings_ignore', { projectId, findingIds: ['d'], ignored: true })
  const made = await call('findings_import', { projectId, groupBy: 'severity' })
  assert.deepEqual([made.made, made.remaining, (made.epics as unknown[]).length], [3, 0, 2])
  const after = await call('get', { projectId })
  assert.deepEqual(after.decisions, { new: 0, ticket: 3, ignored: 1 })
  assert.equal(after.path, `/projects/${projectId}/architecture`)
  assert.deepEqual([after.findings, after.liveWsPath], [undefined, undefined], 'an overview leaves out the list and the page’s own connection')
  await assert.rejects(call('findings_import', { projectId }, ['boards_read']), /boards_write/)
})

inWorld('a refused identity check closes security projects to a program, and nothing else', async (w, prisma) => {
  await w.start()
  const { id: projectId } = w.project
  const call = programFor(w)
  const refuse = (error: Error) => {
    w.deps.uoaCompliance = { getOrgContract: async () => { throw error } } as unknown as UoaDeepTestComplianceClient
  }
  // What the Authenticator answers to a connection it does not take for this read.
  refuse(new UoaOrgRequestRejectedError('[uoa] the org API refused the request (401)', 401))
  const listed = await call('project_list', {})
  assert.deepEqual((listed.ordinary as { id: string }[]).map(({ id }) => id), [projectId])
  assert.deepEqual(listed.security, [])
  assert.equal((listed.securityUnavailable as { code: string }).code, 'SECURITY_IDENTITY_UNCONFIRMED')
  assert.equal((await call('get', { projectId })).code, undefined)

  await prisma.project.update({ where: { id: projectId }, data: { isSecurityProject: true } })
  assert.equal((await call('get', { projectId })).code, 'SECURITY_PROJECT_NOT_FOUND', 'only its members hear it exists')
  await prisma.projectMember.create({ data: { projectId, userId: w.user.id } })
  const refused = await call('get', { projectId })
  assert.deepEqual([refused.code, refused.retryable], ['SECURITY_IDENTITY_UNCONFIRMED', false])
  refuse(new UoaOrgRequestUnavailableError('[uoa] the org API is temporarily unavailable'))
  const silent = await call('finding_list', { projectId })
  assert.deepEqual([silent.code, silent.retryable, silent.findings], ['SECURITY_IDENTITY_UNAVAILABLE', true, undefined])
  refuse(new Error('a fault of ours'))
  await assert.rejects(call('project_list', {}), /a fault of ours/)
})

inWorld('a program gets the code behind a finding as text, and the places of what does not fit', async (w) => {
  await w.start()
  const content = Array.from({ length: 60 }, (_, line) => `const total${line} = order.lines[${line}]`.padEnd(60, ' ')).join('\n')
  w.state.findings = [finding('long', { evidence: Array.from({ length: 30 }, (_, index) => ({
    content, locator: { path: `src/orders/part${index}.ts`, start_line: 11, end_line: 12 }, verification: 'verified' })) })]
  const read = await programFor(w)('finding_get', { projectId: w.project.id, findingId: 'long' })
  const { evidence, moreEvidence } = read.finding as {
    evidence: { code: string; where: string }[]; moreEvidence: string[] }
  assert.deepEqual(evidence[0], { code: content, verified: true, where: 'src/orders/part0.ts:11-70' })
  assert.equal(evidence.length + moreEvidence.length, 30, 'every place is named')
  assert.ok(JSON.stringify(read).length < 12_000)
})

inWorld('one call makes as many tickets as it has time for', async (w) => {
  await w.start()
  w.state.findings = Array.from({ length: 95 }, (_, index) => finding(`n${index}`))
  const made = await programFor(w)('findings_import', { projectId: w.project.id, groupBy: 'none' })
  assert.equal(Number(made.made) + Number(made.remaining), 95)
  assert.equal((await w.tasks()).length, made.made)
  assert.ok(Number(made.made) >= 40)
})

inWorld('the person’s own assistant does the same for them, and nobody else through it', async (w, prisma) => {
  const ask = await assistantFor(w, prisma)
  const projectId = w.project.id
  await w.start()
  const read = await ask('code_reviews_read', { action: 'finding_list', projectId, decision: 'new' })
  assert.equal(read.result.total, 4)
  assert.equal(read.projectId, projectId, 'whoever may open an ordinary project may hear what its review found')
  const made = await ask('code_reviews_change', { action: 'findings_import', projectId, findingIds: ['a', 'b'], groupBy: 'review' })
  assert.equal(made.result.made, 2)
  assert.equal((await w.tasks()).length, 3)

  await prisma.project.update({ where: { id: projectId }, data: { isSecurityProject: true } })
  const secured = await ask('code_reviews_read', { action: 'get', projectId })
  assert.equal(secured.projectId, null, 'what a security project holds stays with the person asking')
  const listed = await ask('code_reviews_read', { action: 'project_list' })
  assert.deepEqual([listed.projectId, listed.result.ordinary], [null, []])
  await assert.rejects(ask('code_reviews_read', { action: 'get', projectId }, randomUUID()))
})
