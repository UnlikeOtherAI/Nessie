import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ModelClient } from '@nessie/runtime'
import Fastify, { type FastifyReply } from 'fastify'

import { registerDesignerRoutes } from '../src/routes/designer.js'
import type { RouteDeps } from '../src/routes/types.js'
import { streamDesignerChat } from '../src/services/designer.js'
import type { DesignerChatInput } from '../src/services/designer-prompt.js'

// This suite guards the wiring between the route/service input and
// `buildDesignerSystemPrompt`: `streamDesignerChat` must forward every field
// of `DesignerChatInput` — including `pageContext` — as form context
// it sends to the model. `pageContext` was previously dropped on the call,
// so the "only act on controls this page offers" rule was enforced
// client-side only.
//
// It also guards the phase-4 unification (D9): the tool catalogue is read from
// the database by the service, not sent by the browser, so a registry row this
// organisation has must reach the prompt without the client saying anything.

const organizationId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'

const actorContext: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId },
  tenant: { organizationId, teamId },
  actionContext: { requestId: 'req-designer-test' },
}

const baseFormState: DesignerChatInput['formState'] = {
  name: '',
  role: '',
  systemPrompt: '',
  provider: '',
  model: '',
  tools: {},
}

/**
 * Minimal SSE body: a single `[DONE]` line, so `streamModelTurn` returns
 * immediately with no tool calls and the loop exits after one round.
 */
const fakeDoneResponse = (): Response => {
  const encoder = new TextEncoder()
  let sent = false
  const reader = {
    read: async () => {
      if (sent) return { done: true, value: undefined }
      sent = true
      return { done: false, value: encoder.encode('data: [DONE]\n\n') }
    },
    releaseLock: () => {},
  }
  return { body: { getReader: () => reader } } as unknown as Response
}

const fakeToolResponse = (name: string, args: Record<string, unknown>, id: string): Response => {
  const chunk = JSON.stringify({
    choices: [{ delta: { tool_calls: [{
      function: { arguments: JSON.stringify(args), name }, id, index: 0,
    }] } }],
  })
  const encoder = new TextEncoder()
  let sent = false
  const reader = {
    read: async () => {
      if (sent) return { done: true, value: undefined }
      sent = true
      return { done: false, value: encoder.encode(`data: ${chunk}\n\ndata: [DONE]\n\n`) }
    },
    releaseLock: () => {},
  }
  return { body: { getReader: () => reader } } as unknown as Response
}

/**
 * The registry reads `loadAgentToolCatalog` performs. A cast fake is unityped,
 * so a delegate it does not model is a runtime TypeError — this pair is exactly
 * what the catalogue queries, and the connector row proves the service reads
 * the organisation's own rows rather than a client-supplied list.
 */
const EXECUTOR_ID = '7a1b3c8a-0000-4000-8000-0000000012ab'

const executorRow = {
  authorizationRevision: 2,
  createdAt: new Date('2026-09-01T00:00:00.000Z'),
  id: EXECUTOR_ID,
  label: 'Ondrej’s Mac',
  lastSeenAt: new Date('2026-09-18T08:00:00.000Z'),
  machineKeyFingerprint: null,
  organizationId,
  // What a list read includes so the row can say how its reader reaches it.
  pairingOwner: { displayName: 'Ondrej', id: userId },
  pairingOwnerUserId: userId,
  platformFacts: null,
  profiles: ['workspace_sandbox'],
  privateAssignments: [],
  project: null,
  projectAccess: [],
  projectId: null,
  scopeKind: 'organization' as const,
  status: 'online' as const,
  statusDetail: null,
  teamAccess: null,
  updatedAt: new Date('2026-09-18T08:00:00.000Z'),
}

/**
 * The sidebar face holds no tools at all, so the only way it can ever learn an
 * executor exists is the catalogue block. This fake therefore models the
 * executor reads as well as the tool ones: the pair is exactly what the
 * service queries, and a delegate it does not model is a runtime TypeError.
 */
const fakePrisma = (overrides: { failExecutors?: boolean; withExecutors?: boolean } = {}): PrismaClient => ({
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  user: { findUnique: async () => ({ uoaSub: null }) },
  team: { findFirst: async () => ({ externalTeamId: null }) },
  executor: {
    findFirst: async () => {
      if (overrides.failExecutors) throw new Error('executor read failed')
      return overrides.withExecutors ? executorRow : null
    },
    findMany: async () => {
      if (overrides.failExecutors) throw new Error('executor read failed')
      return overrides.withExecutors ? [executorRow] : []
    },
    findUnique: async () => ({ localMcp: [], localMcpObservedAt: null }),
    updateMany: async () => ({ count: 0 }),
  },
  executorAgentOperationGrant: { findMany: async () => [] },
  executorCapabilityRevision: { findMany: async () => [] },
  executorTeamAccess: { findUnique: async () => null },
  executorPrivateAssignment: { findFirst: async () => null, findMany: async () => [] },
  executorSession: { findMany: async () => [] },
  organizationMember: {
    findUnique: async () => ({ deactivatedAt: null, role: 'owner' }),
  },
  projectMember: { findMany: async () => [], findUnique: async () => null },
  toolRegistryEntry: {
    findMany: async (args: { where?: { builtin?: boolean } }) =>
      (args.where?.builtin === true
        ? []
        : [
            {
              description: 'Create a ticket in the tracker.',
              enabled: true,
              handlerKind: 'mcp',
              id: '5e1b3c8a-0000-4000-8000-00000000abcd',
              label: 'Ticket create',
              metadata: null,
              source: 'mcp_remote',
              status: 'active',
              toolId: 'ticket_create',
            },
          ]),
  },
} as unknown as PrismaClient)

const createFakeReply = (): { chunks: string[]; reply: FastifyReply } => {
  const chunks: string[] = []
  const raw = {
    writeHead: () => raw,
    write: (chunk: string) => {
      chunks.push(chunk)
      return true
    },
    end: () => {},
    socket: { setNoDelay: () => {} },
  }
  // A designer logs the failures it reports into the stream; these fakes keep that quiet.
  const log = { error: () => {}, warn: () => {} }
  return { chunks, reply: { log, raw } as unknown as FastifyReply }
}

const runDesignerChat = async (
  input: DesignerChatInput,
  responses: Response[] = [fakeDoneResponse()],
  prismaOverrides: { failExecutors?: boolean; withExecutors?: boolean } = {},
) => {
  let capturedMessages: Array<{ content: string | null; role: string }> = []
  let calls = 0
  const modelClient = {
    chatModel: 'test-chat-model',
    fetchCompletion: async (body: Record<string, unknown>) => {
      calls += 1
      capturedMessages = body['messages'] as typeof capturedMessages
      return responses.shift() ?? fakeDoneResponse()
    },
    usage: { record: () => {} },
  } as unknown as ModelClient

  const { chunks, reply } = createFakeReply()

  await streamDesignerChat(
    reply,
    input,
    modelClient,
    {
      actorContext,
      designerModel: 'test-chat-model',
      ledgerIdentity: null,
      modelProvider: 'openai',
      prisma: fakePrisma(prismaOverrides),
    },
    {},
  )

  const systemMessage = capturedMessages.find((m) => m.role === 'system')
  assert.ok(systemMessage, 'a system message was sent to the model')
  return { calls, chunks, systemPromptSent: systemMessage!.content ?? '', messagesSent: capturedMessages }
}

test('streamDesignerChat forwards the supplied page context as form context', async () => {
  const { systemPromptSent, messagesSent } = await runDesignerChat({
    messages: [],
    formState: baseFormState,
    pageContext: {
      title: 'Tools',
      description: 'Review and change this agent’s tool access.',
      actions: ['enable or disable tools, then save the changes'],
    },
  })

  assert.doesNotMatch(systemPromptSent, /Review and change this agent’s tool access/)
  const data = messagesSent.find(message => message.role === 'user')?.content ?? ''
  assert.match(data, /- Tools: Review and change this agent’s tool access\./)
  assert.match(
    data,
    /Controls available on this page: enable or disable tools, then save the changes/,
  )
})

test('the tool catalogue reaches the on-demand guide from the database, not the browser', async () => {
  const { systemPromptSent, messagesSent } = await runDesignerChat({
    messages: [],
    formState: baseFormState,
  }, [fakeToolResponse('tool_catalog', { action: 'open', capabilityId: 'agent-tool-options' }, 'guide'),
    fakeDoneResponse()])

  // The connector row this organisation has, keyed by its registry uuid — the
  // request carried no tool list at all.
  assert.match(messagesSent.find((message) => message.role === 'tool')?.content ?? '',
    /5e1b3c8a-0000-4000-8000-00000000abcd/)
  assert.doesNotMatch(systemPromptSent, /5e1b3c8a-0000-4000-8000-00000000abcd/)
  // And the persona is the blueprint's, not a second one written here.
  assert.match(systemPromptSent, /You are the Agent Designer/)
  // The sidebar drives an unsaved form; it must never claim it created an agent.
  assert.match(systemPromptSent, /never say an agent has been created or changed/)
})

test('an unconfigured Ledger makes the prompt say search is unavailable', async () => {
  // Stated rather than inherited: a deployment WITH Ledger configured would
  // otherwise make this pass or fail by accident of the runner's environment.
  const ledgerUrl = process.env['LEDGER_PUBLIC_URL']
  const ledgerToken = process.env['LEDGER_PROXY_TOKEN']
  delete process.env['LEDGER_PUBLIC_URL']
  delete process.env['LEDGER_PROXY_TOKEN']
  try {
    const { systemPromptSent } = await runDesignerChat({
      messages: [],
      formState: baseFormState,
    })

    assert.match(systemPromptSent, /web_search is not configured on this deployment/)
  } finally {
    if (ledgerUrl !== undefined) process.env['LEDGER_PUBLIC_URL'] = ledgerUrl
    if (ledgerToken !== undefined) process.env['LEDGER_PROXY_TOKEN'] = ledgerToken
  }
})

test('streamDesignerChat falls back to the default page description when none is supplied', async () => {
  const { messagesSent } = await runDesignerChat({
    messages: [],
    formState: baseFormState,
  })

  assert.match(messagesSent[1]?.content ?? '', /- Agent configuration: Edit this agent’s configuration\./)
  assert.match(
    messagesSent[1]?.content ?? '',
    /Controls available on this page: set name, role, instructions, model, and tool access/,
  )
})

test('an explicit page context with no actions stays read-only', async () => {
  const { messagesSent } = await runDesignerChat({
    messages: [], formState: baseFormState,
    pageContext: { actions: [], description: 'Review only.', title: 'Overview' },
  })
  assert.match(messagesSent[1]?.content ?? '', /Controls available on this page: none/)
})

test('sequential draft updates continue through the Designer loop', async () => {
  const { calls } = await runDesignerChat({ messages: [], formState: baseFormState }, [
    fakeToolResponse('tool_catalog', { action: 'load',
      operationIds: ['set_name', 'set_role', 'batch_toggle_tools'] }, 'load'),
    fakeToolResponse('set_name', { name: 'Scout' }, 'name'),
    fakeToolResponse('set_role', { role: 'researcher' }, 'role'),
    fakeToolResponse('batch_toggle_tools', { tools: [{ enabled: false, toolId: 'web_search' }] }, 'tools'),
    fakeDoneResponse(),
  ])
  assert.equal(calls, 5)
})

test('a complete ordinary tool selection continues as one draft update', async () => {
  const { calls } = await runDesignerChat({ messages: [], formState: baseFormState }, [
    fakeToolResponse('tool_catalog', { action: 'load', operationIds: ['set_tool_selection'] }, 'load'),
    fakeToolResponse('set_tool_selection', {
      toolIds: ['5e1b3c8a-0000-4000-8000-00000000abcd'],
    }, 'selection'),
    fakeDoneResponse(),
  ])
  assert.equal(calls, 3)
})

test('only accepted edits reach the form, including when the model finishes without prose', async () => {
  const { chunks, messagesSent } = await runDesignerChat({ messages: [], formState: baseFormState }, [
    fakeToolResponse('agent_create', {}, 'unavailable'),
    fakeToolResponse('set_system_prompt', { content: 5 }, 'malformed'),
    fakeToolResponse('toggle_tool', { enabled: false, toolId: 'web_search' }, 'too-early'),
    fakeToolResponse('tool_catalog', { action: 'load', operationIds: ['toggle_tool', 'set_tool_selection', 'set_model'] }, 'load'),
    fakeToolResponse('set_tool_selection', { toolIds: ['web_search', 'not-in-the-catalogue'] }, 'invalid-selection'),
    fakeToolResponse('set_model', { model: 'missing', provider: 'unlisted' }, 'invalid-model'),
    fakeToolResponse('toggle_tool', { enabled: false, toolId: 'web_search' }, 'toggle'),
    fakeToolResponse('set_name', { name: 'Fern Clerk' }, 'name'),
    fakeDoneResponse(),
  ])
  const answers = messagesSent.filter((message) => message.role === 'tool').map((message) => message.content)
  assert.match(answers[0] ?? '', /unavailable here/)
  assert.match(answers[1] ?? '', /required arguments/)
  assert.match(answers[2] ?? '', /not loaded/)
  assert.match(answers[4] ?? '', /ordinary tool keys/)
  assert.match(answers[5] ?? '', /available-models guide/)
  const formEvents = chunks.filter((chunk) => chunk.startsWith('event: tool_call.'))
  assert.equal(formEvents.length, 4)
  assert.deepEqual(formEvents.filter((chunk) => chunk.startsWith('event: tool_call.done'))
    .map((chunk) => JSON.parse(chunk.split('data: ')[1]!).args), [
    { enabled: false, toolId: 'web_search' }, { name: 'Fern Clerk' },
  ])
  assert.ok(!chunks.some((chunk) => chunk.startsWith('event: error')))
})

test('Simple setup retries a text-only draft once and only shows the final explanation', async () => {
  const text = (content: string): Response => new Response(`data: ${JSON.stringify({
    choices: [{ delta: { content } }],
  })}\n\ndata: [DONE]\n\n`)
  const request = {
    formState: baseFormState, quickSetup: true,
    messages: [{ role: 'user' as const, content: 'Draft a project notes writer.' }],
  }
  const { calls, chunks, messagesSent } = await runDesignerChat(request, [
    text('I filled in the draft.'), fakeToolResponse('set_name', { name: 'Fern Clerk' }, 'name'),
    text('Review the name in the draft.'),
  ])
  assert.equal(calls, 3)
  assert.ok(!chunks.some((chunk) => chunk.includes('I filled in the draft.')))
  assert.ok(chunks.some((chunk) => chunk.includes('Review the name in the draft.')))
  assert.deepEqual(messagesSent.slice(0, 3).map((message) => message.role), ['system', 'user', 'user'])
  assert.match(messagesSent[0]?.content ?? '', /last attempt ended without changing/)
  assert.doesNotMatch(messagesSent[0]?.content ?? '', /Draft a project notes writer/)
  const advice = await runDesignerChat(request, [text('Provisional advice'), text('Final advice')])
  assert.equal(advice.calls, 2)
  assert.ok(advice.chunks.some((chunk) => chunk.includes('Final advice')))
  assert.ok(!advice.chunks.some((chunk) => chunk.includes('Provisional advice') || chunk.startsWith('event: tool_call.')))
})

test('a read-only page cannot load draft controls or emit edits', async () => {
  const { chunks } = await runDesignerChat({
    messages: [], formState: baseFormState,
    pageContext: { actions: [], title: 'Overview', description: 'Read only.' },
  }, [
    fakeToolResponse('tool_catalog', { action: 'load', operationIds: ['set_name'] }, 'load'),
    fakeToolResponse('set_name', { name: 'Fern Clerk' }, 'name'), fakeDoneResponse(),
  ])
  assert.ok(!chunks.some((chunk) => chunk.startsWith('event: tool_call.')))
  assert.ok(chunks.some((chunk) => chunk.startsWith('event: error')))
})

test('a Designer that keeps changing the draft has no round limit', async () => {
  const responses = [fakeToolResponse('tool_catalog', { action: 'load',
    operationIds: ['set_name'] }, 'load'), ...Array.from({ length: 30 }, (_, index) =>
    fakeToolResponse('set_name', { name: `Scout ${index}` }, `name-${index}`)), fakeDoneResponse()]
  const { calls, chunks } = await runDesignerChat({ messages: [], formState: baseFormState }, responses)
  assert.equal(calls, 32)
  assert.ok(!chunks.some((chunk) => chunk.includes('needs another message')))
})

test('a Designer that only repeats itself is ended and says its explanation is unfinished', async () => {
  const responses = [fakeToolResponse('tool_catalog', { action: 'load',
    operationIds: ['set_name'] }, 'load'), ...Array.from({ length: 20 }, (_, index) =>
    fakeToolResponse('set_name', { name: 'Scout' }, `name-${index}`))]
  const { calls, chunks } = await runDesignerChat({ messages: [], formState: baseFormState }, responses)
  // The load, the first change, then three rounds that add nothing.
  assert.equal(calls, 5)
  assert.ok(chunks.some((chunk) => chunk.includes('needs another message')))
})

test('a model turn with no reply or form update reports an error to the chat', async () => {
  const modelClient = {
    chatModel: 'test-chat-model',
    fetchCompletion: async () => fakeDoneResponse(),
    usage: { record: () => {} },
  } as unknown as ModelClient
  const { chunks, reply } = createFakeReply()

  await streamDesignerChat(
    reply,
    { formState: baseFormState, messages: [{ content: 'Create a forecasting agent', role: 'user' }] },
    modelClient,
    { actorContext, designerModel: 'test-chat-model', ledgerIdentity: null, modelProvider: 'openai', prisma: fakePrisma() },
    {},
  )

  assert.ok(chunks.some((chunk) => chunk.includes('event: error')))
  assert.ok(chunks.some((chunk) => chunk.includes('event: done')))
})

/**
 * The Agent Designer, asked on this page which executors it could assign to an
 * agent, answered that it could only see agents. The sidebar has no read
 * tools, so nothing but the catalogue block could have told it otherwise.
 */
test('the executors this person can reach travel into the on-demand guide', async () => {
  const { systemPromptSent, messagesSent } = await runDesignerChat(
    { messages: [], formState: baseFormState },
    [fakeToolResponse('tool_catalog', { action: 'open', capabilityId: 'available-computers' }, 'guide'),
      fakeDoneResponse()],
    { withExecutors: true },
  )
  const guide = messagesSent.find((message) => message.role === 'tool')?.content ?? ''
  assert.match(guide, new RegExp(EXECUTOR_ID))
  // This face calls no tool, so the rule is stated without telling it to use
  // one. The restricted section still NAMES the tool with its reason, which is
  // the catalogue doing its job, so the assertion is on the rule's own words.
  assert.match(systemPromptSent, /available-computers/)
  assert.doesNotMatch(
    systemPromptSent,
    /executor_agent_grant_prepare prepares ONE change/,
  )
})

test('an executor read that fails says so rather than claiming there are none', async () => {
  // A failed read is distinct from a successful, empty inventory.
  const { messagesSent } = await runDesignerChat({ messages: [], formState: baseFormState }, [
    fakeToolResponse('tool_catalog', { action: 'open', capabilityId: 'available-computers' }, 'guide'),
    fakeDoneResponse(),
  ], { failExecutors: true })
  assert.match(messagesSent.find((message) => message.role === 'tool')?.content ?? '', /could not be read just now/)
})

/**
 * A streamed turn that thinks under OpenRouter's spelling (`delta.reasoning`),
 * then asks for a form update so the loop takes a second round.
 */
const fakeReasoningToolResponse = (reasoning: string): Response => {
  const frames = [
    JSON.stringify({ choices: [{ delta: { reasoning } }] }),
    JSON.stringify({
      choices: [{ delta: { tool_calls: [{
        function: { arguments: JSON.stringify({ name: 'Scout' }), name: 'set_name' }, id: 'call_name', index: 0,
      }] } }],
    }),
  ]
  const encoder = new TextEncoder()
  let sent = false
  const reader = {
    read: async () => {
      if (sent) return { done: true, value: undefined }
      sent = true
      return {
        done: false,
        value: encoder.encode(`${frames.map((frame) => `data: ${frame}\n\n`).join('')}data: [DONE]\n\n`),
      }
    },
    releaseLock: () => {},
  }
  return { body: { getReader: () => reader } } as unknown as Response
}

test('the Designer shows reasoning under either spelling and gives it back on the next round', async () => {
  const bodies: Array<Record<string, unknown>> = []
  const responses = [fakeToolResponse('tool_catalog', { action: 'load',
    operationIds: ['set_name'] }, 'load'),
  fakeReasoningToolResponse('Pick a short, memorable name.'), fakeDoneResponse()]
  const modelClient = {
    chatModel: 'test-chat-model',
    fetchCompletion: async (body: Record<string, unknown>) => {
      bodies.push(body)
      return responses.shift() ?? fakeDoneResponse()
    },
    usage: { record: () => {} },
  } as unknown as ModelClient
  const { chunks, reply } = createFakeReply()

  await streamDesignerChat(
    reply,
    { formState: baseFormState, messages: [{ content: 'name it', role: 'user' }] },
    modelClient,
    { actorContext, designerModel: 'test-chat-model', ledgerIdentity: null, modelProvider: 'openai', prisma: fakePrisma() },
    {},
  )

  assert.ok(
    chunks.some((chunk) => chunk.includes('event: reasoning.delta') && chunk.includes('Pick a short, memorable name.')),
    'the reasoning delta reached the browser',
  )
  assert.equal(bodies.length, 3)
  const replayed = (bodies[2]!.messages as Array<Record<string, unknown>>).find((m) => m.role === 'assistant' && m.tool_calls
    && m.reasoning_content)
  // On the wire under DeepSeek's name; the connector strips it for dialects
  // that have no such field, so the Designer never has to know which it is on.
  assert.equal(replayed?.reasoning_content, 'Pick a short, memorable name.')
})

/**
 * Simple setup's "Suggest a setup". The flag reaches this turn's system prompt
 * and nothing else: the conversation sent to the model is the client's
 * messages as they were, and the same description without the flag changes
 * nothing — a non-English description included, because the flag is the
 * screen's, never a reading of the words.
 */
test('quickSetup adds the Simple setup directive to this turn’s instructions only', async () => {
  const description = 'Agent, který každé ráno shrne nové tikety a pošle přehled týmu'
  const quick = await runDesignerChat({
    formState: baseFormState,
    messages: [{ content: description, role: 'user' }],
    quickSetup: true,
  })
  assert.match(quick.systemPromptSent, /Simple setup, for this turn/)
  assert.match(quick.systemPromptSent, /lowest offered model that can do the work/)
  assert.deepEqual(quick.messagesSent.slice(2),
    [{ content: description, role: 'user' }])

  for (const input of [
    { formState: baseFormState, messages: [{ content: description, role: 'user' as const }] },
    { formState: baseFormState, messages: [{ content: 'Simple setup: quick setup please', role: 'user' as const }] },
    { formState: baseFormState, messages: [{ content: description, role: 'user' as const }], quickSetup: false },
  ]) {
    const plain = await runDesignerChat(input)
    assert.doesNotMatch(plain.systemPromptSent, /Simple setup, for this turn/)
  }
})

test('the chat route accepts a boolean quickSetup and refuses anything else', async () => {
  const app = Fastify({ logger: false })
  registerDesignerRoutes(app, {
    allowedCorsOrigins: [],
    config: { mode: 'local', model: { provider: 'openai' } },
    ledgerIdentity: null,
    prisma: fakePrisma(),
    requireActorContext: () => actorContext,
    // No model client: a body that passes validation stops at this 500, so the
    // status alone says whether the schema accepted it.
    sharedModelClient: null,
    teamHostBaseDomain: null,
  } as unknown as RouteDeps)
  try {
    const post = (payload: Record<string, unknown>) => app.inject({
      method: 'POST',
      payload: { formState: baseFormState, messages: [], ...payload },
      url: '/api/v1/agents/designer/chat',
    })
    for (const quickSetup of [true, false, undefined]) {
      const accepted = await post(quickSetup === undefined ? {} : { quickSetup })
      assert.equal(accepted.statusCode, 500, String(quickSetup))
      assert.equal(accepted.json<{ error: { code: string } }>().error.code, 'MODEL_CLIENT_NOT_CONFIGURED')
    }
    for (const quickSetup of ['true', 1, null, { on: true }]) {
      const refused = await post({ quickSetup })
      assert.equal(refused.statusCode, 400, JSON.stringify(quickSetup))
      assert.equal(refused.json<{ error: { code: string } }>().error.code, 'VALIDATION_ERROR')
    }
  } finally {
    await app.close()
  }
})
