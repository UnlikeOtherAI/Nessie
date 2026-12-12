import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createModelClient } from '@nessie/runtime'

import { routeCommsRespondersByLanguage } from '../src/services/comms/language-routing.js'
import {
  CommsTranslationError, resolveTranslationModel, sendableTranslationPolicy, translateCommsMessage,
} from '../src/services/comms/translation.js'
import { CommsReplyFailure, rememberTranslationSource } from '../src/services/comms/reply.js'

const prismaFor = (input: {
  handling: 'translation_allowed' | 'shared_language_required'
  translationEnabled: boolean
  preferences: Record<string, unknown>
}) => ({
  commsContactIdentity: {
    findMany: async () => [{ contactId: 'contact-1' }],
  },
  commsContact: {
    findUnique: async () => ({ languagePolicy: { languages: ['vi'], handling: input.handling, revision: 1 } }),
  },
  team: {
    findUnique: async () => ({
      commsTranslationPolicy: input.translationEnabled
        ? { enabled: true, modelTier: 'low', revision: 1 }
        : { enabled: false, modelTier: null, revision: 1 },
    }),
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
  let translations: unknown[] = []
  const commsMessageMock = {
    findFirst: async () => ({ id: 'message-1', body: 'Xin chào', translations }),
    findUniqueOrThrow: async () => ({ id: 'message-1', body: 'Xin chào', translations }),
    update: async ({ data }: { data: { translations: unknown[] } }) => {
      translations = data.translations
      return { id: 'message-1', translations }
    },
  }
  const prisma = {
    // No saved plan and no place chosen: the built-in plan's Anywhere has no
    // ladder, so the translation tier runs on the deployment's model.
    team: { findUnique: async () => ({ commsTranslationPolicy: { enabled: true, modelTier: 'low', revision: 3 }, project: { organizationId: 'org-1' } }) },
    installationSetting: { findUnique: async () => null },
    scopedSetting: { findMany: async () => [] },
    commsMessage: commsMessageMock,
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn({ commsMessage: commsMessageMock }),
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
  assert.deepEqual([first.provider, first.model], ['openai', 'default'])
})

test('a team whose place has no model is refused translation, never re-routed', async () => {
  const prisma = {
    team: { findUnique: async () => ({ commsTranslationPolicy: { enabled: true, modelTier: 'low', revision: 1 }, project: { organizationId: 'org-1' } }) },
    // A saved plan with no European ladder, and an organisation in European Union only.
    installationSetting: { findUnique: async () => ({ value: {
      creditsPerUsd: null, referenceCredits: 1000, ladders: { eu: [], global: [], us: [] },
    } }) },
    scopedSetting: { findMany: async () => [
      { key: 'inference.residency', locked: false, scope: 'organization', teamId: null, value: 'eu' },
    ] },
  } as unknown as PrismaClient
  const config = { baseUrl: 'https://example.test/v1', provider: 'openai' as const, modelName: 'default',
    apiKey: 'test', maxTokens: 2_048, temperature: 0.2, backends: [] }
  assert.equal(await resolveTranslationModel(prisma, { config, teamId: 'team-1' }), 'unavailable')
  await assert.rejects(sendableTranslationPolicy(prisma, 'team-1', config),
    (error: unknown) => error instanceof CommsTranslationError && error.code === 'TRANSLATION_MODEL_UNAVAILABLE')
})

test('a reviewed translated reply retains the operator-language source beside the sent body', async () => {
  let write: Record<string, unknown> | null = null
  const prisma = {
    commsMessage: {
      updateMany: async (input: Record<string, unknown>) => {
        write = input
        return { count: 1 }
      },
    },
  } as unknown as PrismaClient
  const source = {
    body: 'Thanks Casey. I will send the plan.',
    sourceLanguage: 'en',
    targetLanguage: 'vi',
  }
  const result = await rememberTranslationSource(prisma, 'conversation-1', {
    attachmentIds: [],
    body: 'Cảm ơn Casey. Tôi sẽ gửi kế hoạch.',
    expectedRevision: 1,
    expectedSendFenceRevision: 1,
    idempotencyKey: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    inReplyToMessageId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    streamId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    translationSource: source,
  }, { messageId: 'message-1', deliveryState: 'sent' })
  assert.equal(result.messageId, 'message-1')
  assert.ok(write)
  assert.deepEqual(write.data, {
    translationSourceBody: source.body,
    translationSourceLanguage: source.sourceLanguage,
    translationTargetLanguage: source.targetLanguage,
  })
})

test('a replay cannot replace the retained operator-language source', async () => {
  const prisma = {
    commsMessage: { updateMany: async () => ({ count: 0 }) },
  } as unknown as PrismaClient
  await assert.rejects(() => rememberTranslationSource(prisma, 'conversation-1', {
    attachmentIds: [],
    body: 'Cảm ơn Casey.',
    expectedRevision: 1,
    expectedSendFenceRevision: 1,
    idempotencyKey: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    inReplyToMessageId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    streamId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    translationSource: { body: 'Changed', sourceLanguage: 'en', targetLanguage: 'vi' },
  }, { messageId: 'message-1' }), (error: unknown) => {
    assert.ok(error instanceof CommsReplyFailure)
    assert.equal(error.code, 'SEND_KEY_REUSED')
    return true
  })
})
