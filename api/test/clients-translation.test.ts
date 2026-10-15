import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createModelClient } from '@nessie/runtime'

import { routeCommsRespondersByLanguage } from '../src/services/comms/language-routing.js'
import { translateCommsMessage } from '../src/services/comms/translation.js'

const prismaFor = (input: {
  handling: 'translation_allowed' | 'shared_language_required'
  translationEnabled: boolean
  preferences: Record<string, unknown>
}) => ({
  commsContactIdentity: {
    findMany: async () => [{ contactId: 'contact-1' }],
  },
  commsContactLanguagePolicy: {
    findUnique: async () => ({ languages: ['vi'], handling: input.handling }),
  },
  commsTranslationPolicy: {
    findUnique: async () => input.translationEnabled
      ? { enabled: true, provider: 'openai', model: 'gpt-6-luna' }
      : { enabled: false, provider: null, model: null },
  },
  user: {
    findMany: async () => Object.entries(input.preferences).map(([id, preferences]) => ({ id, preferences })),
  },
}) as unknown as PrismaClient

const candidates = [
  { id: 'english', displayName: 'English operator' },
  { id: 'vietnamese', displayName: 'Vietnamese operator' },
]
const preferences = {
  english: { clientsSpokenLanguages: ['en'] },
  vietnamese: { clientsSpokenLanguages: ['vi'] },
}

test('shared-language handling excludes an otherwise authorised non-speaker', async () => {
  const routed = await routeCommsRespondersByLanguage(prismaFor({
    handling: 'shared_language_required', translationEnabled: true, preferences,
  }), { identityIds: ['identity-1'], teamId: 'team-1', users: candidates })
  assert.deepEqual(routed, [candidates[1]])
})

test('translation-assisted handling prefers a speaker and retains other responders', async () => {
  const routed = await routeCommsRespondersByLanguage(prismaFor({
    handling: 'translation_allowed', translationEnabled: true, preferences,
  }), { identityIds: ['identity-1'], teamId: 'team-1', users: candidates })
  assert.deepEqual(routed, [candidates[1], candidates[0]])
})

test('translation-assisted handling fails closed to shared-language routing when translation is off', async () => {
  const routed = await routeCommsRespondersByLanguage(prismaFor({
    handling: 'translation_allowed', translationEnabled: false, preferences,
  }), { identityIds: ['identity-1'], teamId: 'team-1', users: candidates })
  assert.deepEqual(routed, [candidates[1]])
})

test('a second exact message translation is served from the durable cache', async () => {
  let calls = 0
  let cached: Record<string, unknown> | null = null
  const prisma = {
    commsTranslationPolicy: { findUnique: async () => ({
      enabled: true, provider: 'openai', model: 'gpt-6-luna', revision: 3,
    }) },
    commsMessage: { findFirst: async () => ({ id: 'message-1', body: 'Xin chào' }) },
    commsMessageTranslation: {
      findUnique: async () => cached,
      upsert: async ({ create }: { create: Record<string, unknown> }) => {
        cached = create
        return create
      },
    },
  } as unknown as PrismaClient
  const createClient = (() => ({
    chatJson: async () => {
      calls += 1
      return { sourceLanguage: 'root', translatedText: 'Hello' }
    },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const actor = {
    actor: { actorId: 'user-1', actorType: 'user', roles: [] },
    tenant: { organizationId: 'org-1', teamId: 'team-1' },
    actionContext: { requestId: 'request-1' },
  } as unknown as AuthorizedActionContext
  const input = {
    actor,
    config: {
      baseUrl: 'https://example.test/v1', provider: 'openai' as const, modelName: 'default',
      apiKey: 'test', maxTokens: 2_048, temperature: 0.2, backends: [],
    },
    conversationId: 'conversation-1',
    createClient,
    ledgerIdentity: null,
    logger: { warn: () => undefined },
    messageId: 'message-1',
    targetLanguage: 'en',
    teamId: 'team-1',
  }
  const first = await translateCommsMessage(prisma, input)
  const second = await translateCommsMessage(prisma, input)
  assert.equal(calls, 1)
  assert.equal(first.cached, false)
  assert.equal(second.cached, true)
  assert.equal(second.body, 'Hello')
  assert.equal(first.sourceLanguage, 'und')
  assert.equal(second.sourceLanguage, 'und')
})
