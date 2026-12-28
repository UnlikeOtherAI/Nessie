import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, CODE_REVIEW_TOOL_DEFINITIONS } from '@nessie/runtime'
import { CODE_REVIEWS_CHANGE_TOOL_ID, CODE_REVIEWS_READ_TOOL_ID, parseOrganizationId, parseTeamId,
  type CommsContactAgentRequest } from '@nessie/schemas'

import { clientsReplyRunHolds } from '../execute/clients-reply-setup.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { builtinCatalogOperations } from '../tool-catalog-adapter.js'
import { CODE_REVIEW_TOOL_RUNNERS } from './code-reviews.js'

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const USER = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const RUN = '55555555-5555-4555-8555-555555555555'
const PROJECT = '66666666-6666-4666-8666-666666666666'

const fixture = (projectId: string | null) => {
  const calls: CommsContactAgentRequest[] = []
  const context = {
    actorContext: {
      actionContext: { agentId: AGENT, purpose: '', requestId: 'request', toolId: CODE_REVIEWS_READ_TOOL_ID },
      actor: { actorId: USER, actorType: 'user' },
      tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
    },
    agentId: AGENT, channel: { organizationId: parseOrganizationId(ORG), owningTeamId: TEAM },
    clientsIdentityOperation: async (request: CommsContactAgentRequest) => {
      calls.push(request)
      return { projectId, result: { total: 3 } }
    },
    consumedSources: createConsumedSourceSink(), run: { id: RUN, interactive: true },
  }
  const run = (tool: string, args: Record<string, unknown>) => CODE_REVIEW_TOOL_RUNNERS[tool]!(context as never, args)
  return { calls, context, run }
}

test('the tools load on every model and a customer’s message never reaches them', () => {
  for (const definition of CODE_REVIEW_TOOL_DEFINITIONS) {
    assert.ok(BUILTIN_TOOL_DEFINITIONS.includes(definition), definition.id)
    assert.ok(definition.requiresLiveRequester && definition.requiresExplicitGrant, definition.id)
    assert.equal(clientsReplyRunHolds(definition.id), false)
    const { descriptor } = builtinCatalogOperations([definition])[0]!
    for (const keyword of ['anyOf', 'oneOf', 'allOf']) assert.ok(!(keyword in descriptor.inputSchema), keyword)
    assert.ok(Buffer.byteLength(JSON.stringify(descriptor)) < 22_000, `${definition.id} must fit activation budget`)
  }
})

test('what an ordinary project’s review found is for the project, and a security project’s for the person asking', async () => {
  const open = fixture(PROJECT)
  const answer = await open.run(CODE_REVIEWS_READ_TOOL_ID, { action: 'finding_list', projectId: PROJECT })
  assert.equal(answer.outputPreview, '{"total":3}')
  assert.deepEqual(open.context.consumedSources.list(), [{ scopeId: PROJECT, scopeType: 'project' }])
  assert.equal(open.calls[0]!.actorContext.actor.actorId, USER)

  const secured = fixture(null)
  await secured.run(CODE_REVIEWS_READ_TOOL_ID, { action: 'get', projectId: PROJECT })
  assert.deepEqual(secured.context.consumedSources.list(), [{ scopeId: USER, scopeType: 'user' }])
})

test('nothing runs without the person there, with a changed identity, or on what the team may not read', async () => {
  const { calls, context, run } = fixture(PROJECT)
  await assert.rejects(run(CODE_REVIEWS_CHANGE_TOOL_ID,
    { action: 'findings_import', projectId: PROJECT, teamId: TEAM }))
  await assert.rejects(run(CODE_REVIEWS_READ_TOOL_ID, { action: 'start', projectId: PROJECT }))
  context.run.interactive = false
  await assert.rejects(run(CODE_REVIEWS_READ_TOOL_ID, { action: 'project_list' }), /live person/)
  context.run.interactive = true
  context.consumedSources.add({ scopeId: USER, scopeType: 'user' })
  await assert.rejects(run(CODE_REVIEWS_CHANGE_TOOL_ID, { action: 'findings_import', projectId: PROJECT }),
    /nothing was changed/)
  assert.equal(calls.length, 0)
})
