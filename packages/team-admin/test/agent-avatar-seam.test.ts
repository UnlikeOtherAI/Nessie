import assert from 'node:assert/strict'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'

import { generateAgentAvatar, generateAvatarForNewAgent } from '../src/agent-avatar-generation.js'

/**
 * The one generate-then-attach seam both creation paths run — the create route
 * and the assistant's `agent_create` tool. Before it existed only the route
 * generated a face, so an agent made in chat was the only faceless one.
 *
 * The rule it encodes: a picture is never worth failing a creation for.
 */

const actorContext: AuthorizedActionContext = {
  actionContext: { requestId: 'request-avatar-seam' },
  actor: { actorId: '00000000-0000-4000-8000-0000000000a1', actorType: 'user' },
  tenant: {
    organizationId: '00000000-0000-4000-8000-0000000000a2',
    projectId: '00000000-0000-4000-8000-0000000000a3',
    teamId: '00000000-0000-4000-8000-0000000000a4',
  },
}

const config = {
  apiKey: 'lk_nessie_test',
  baseUrl: 'https://ledger.unlikeotherai.com/v1/openai',
}

const agent = { name: 'Release Shepherd', role: 'deployment coordinator' }

const fileService = {
  store: async () => ({ attachment: { id: '00000000-0000-4000-8000-0000000000a5' } }),
} as never

const modelClient = { chatResult: async () => ({ text: 'a portrait prompt' }) }

const imageRequest = async () =>
  new Response(
    JSON.stringify({
      data: [{ b64_json: Buffer.from('generated-image-bytes').toString('base64') }],
    }),
    { status: 200 },
  )

test('a missing paying team is refused before either billed model call', async () => {
  let billed = false
  await assert.rejects(generateAgentAvatar({
    actorContext: { ...actorContext, tenant: { ...actorContext.tenant, teamId: undefined } },
    agent,
    config,
    fileService,
    imageRequest: async () => { billed = true; return imageRequest() },
    ledgerIdentity: null,
    modelClient: { chatResult: async () => { billed = true; return { text: 'unused' } } },
  }), /team_id attribution/)
  assert.equal(billed, false)
})

test('generates and returns an avatar for a new agent', async () => {
  const generated = await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService,
    imageRequest,
    ledgerIdentity: null,
    modelClient,
  })
  assert.equal(generated?.avatarAttachmentId, '00000000-0000-4000-8000-0000000000a5')
  assert.match(generated?.avatarBackgroundColor ?? '', /^#/)
})

test('an avatar the person already chose is left alone', async () => {
  let called = false
  const generated = await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    existingAvatarAttachmentId: '00000000-0000-4000-8000-0000000000a6',
    fileService,
    imageRequest: async () => {
      called = true
      return new Response('{}', { status: 200 })
    },
    ledgerIdentity: null,
    modelClient,
  })
  assert.equal(generated, undefined)
  assert.equal(called, false, 'no billed generation for an agent that has a picture')
})

test('a failed picture never fails the creation', async () => {
  const failures: unknown[] = []
  const generated = await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService,
    imageRequest: async () => new Response('nope', { status: 502 }),
    ledgerIdentity: null,
    modelClient,
    onFailure: (error) => failures.push(error),
  })
  assert.equal(generated, undefined)
  assert.equal(failures.length, 1)
})

test('an unconfigured deployment reports rather than throws', async () => {
  const failures: unknown[] = []
  const generated = await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService: null,
    ledgerIdentity: null,
    modelClient: null,
    onFailure: (error) => failures.push(error),
  })
  assert.equal(generated, undefined)
  assert.match(
    failures[0] instanceof Error ? failures[0].message : '',
    /model service is not configured/,
  )
})

test('a team’s Custom style reaches the prompt writer as descriptive data', async () => {
  const seen: unknown[] = []
  await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService,
    imageRequest,
    ledgerIdentity: null,
    modelClient: {
      chatResult: async (messages) => {
        seen.push(messages)
        return { text: 'a portrait prompt' }
      },
    },
    style: { custom: 'photorealistic, natural light', preset: 'custom' },
  })

  const messages = seen[0] as { role: string; content: string }[]
  const system = messages.find((message) => message.role === 'system')?.content ?? ''
  const user = messages.find((message) => message.role === 'user')?.content ?? ''
  // The person's own words describe the picture; they never become rules for
  // the writer, which is why they travel in the user message alone.
  assert.equal(system.includes('photorealistic'), false)
  assert.equal(
    JSON.parse(user).avatarStyle,
    'photorealistic, natural light',
    'the style is a field of the descriptive JSON',
  )
  assert.match(system, /avatarStyle/)
})

test('with no style the writer draws the default house style', async () => {
  const seen: unknown[] = []
  await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService,
    imageRequest,
    ledgerIdentity: null,
    modelClient: {
      chatResult: async (messages) => {
        seen.push(messages)
        return { text: 'a portrait prompt' }
      },
    },
  })

  const messages = seen[0] as { role: string; content: string }[]
  const user = messages.find((message) => message.role === 'user')?.content ?? ''
  assert.equal('avatarStyle' in JSON.parse(user), false)
  assert.match(
    messages.find((message) => message.role === 'system')?.content ?? '',
    /STYLE: An original fictional adult human colleague/,
  )
})

test('the create seam waits less for the picture than a standalone request does', async () => {
  const failures: unknown[] = []
  const generated = await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService,
    imageRequest: async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    },
    ledgerIdentity: null,
    modelClient,
    onFailure: (error) => failures.push(error),
  })

  assert.equal(generated, undefined)
  // The seam draws inside a budget somebody else is holding — the worker kills
  // a tool call at 75s — so it gives up first, with a reason, rather than
  // being killed mid-creation while still waiting for a picture.
  assert.match(
    failures[0] instanceof Error ? failures[0].message : '',
    /timed out after 45s on the Ledger OpenAI service image route/,
  )
})

// F8: a reasoning model given 500 tokens spent them all thinking, answered
// nothing, and the person was told only that the prompt "could not be
// generated". The writer now has room to finish at low effort, and an empty
// answer says why the model stopped.
test('the prompt writer gets room to finish, at low effort', async () => {
  const seen: unknown[] = []
  await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService,
    imageRequest,
    ledgerIdentity: null,
    modelClient: {
      chatResult: async (_messages, options) => {
        seen.push(options)
        return { finishReason: 'stop', text: 'a portrait prompt' }
      },
    },
  })

  const options = seen[0] as { maxTokens?: number; reasoningEffort?: string }
  assert.equal(options.maxTokens, 2_000)
  assert.equal(options.reasoningEffort, 'low')
})

test('an empty prompt says why the model stopped', async () => {
  const failures: unknown[] = []
  let imageCalled = false
  const generated = await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService,
    imageRequest: async (...args) => {
      imageCalled = true
      return imageRequest(...args)
    },
    ledgerIdentity: null,
    modelClient: { chatResult: async () => ({ finishReason: 'length', text: '  ' }) },
    onFailure: (error) => failures.push(error),
  })

  assert.equal(generated, undefined)
  assert.equal(imageCalled, false, 'no billed render for a prompt that was never written')
  assert.match(
    failures[0] instanceof Error ? failures[0].message : '',
    /avatar prompt could not be generated: the model returned no text \(finish reason: length\)/,
  )
})

test('a provider that gives no reason is named as not reporting one', async () => {
  const failures: unknown[] = []
  await generateAvatarForNewAgent({
    actorContext,
    agent,
    config,
    fileService,
    imageRequest,
    ledgerIdentity: null,
    modelClient: { chatResult: async () => ({ text: '' }) },
    onFailure: (error) => failures.push(error),
  })

  assert.match(
    failures[0] instanceof Error ? failures[0].message : '',
    /\(finish reason: not reported\)/,
  )
})
