import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelConfig } from '@nessie/config'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { AgentAccessScope } from '@prisma/client'
import Fastify from 'fastify'

import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { registerCommsContactRoutes } from '../src/routes/comms/contacts.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { registerCommsTranslationRoutes } from '../src/routes/comms/translation.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import { registerCustomerCommsMessageRoutes } from '../src/routes/customer-comms-messages.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createCommsTranslationActions } from '../src/services/comms/translation-actions.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { websiteChatWorld } from './website-chat-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('paired tools translate and send in the selected Clients team', async (t) => {
  const f = await websiteChatWorld(t)
  const { manager, responder, organizationId, teamId, prisma } = f
  const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
  const actor = {
    actor: { actorId: manager.id, actorType: 'user' as const, roles: ['admin'] },
    tenant: { organizationId, projectId, teamId },
    actionContext: { requestId: 'translation-journey' },
  }
  await prisma.organizationMember.updateMany({
    where: { organizationId, userId: manager.id }, data: { role: 'admin' },
  })
  await prisma.projectMember.createMany({ data: [manager, responder].map(({ id }) => ({
    projectId, userId: id, role: 'member' as const,
  })) })
  await prisma.user.update({ where: { id: manager.id }, data: { preferences: { theme: 'dark' } } })

  const visitor = await f.started()
  const conversation = await prisma.commsConversation.update({
    where: { id: visitor.conversationId },
    data: { assignedUserId: manager.id },
  })
  const conversationId = conversation.id
  const inbound = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId, kind: 'inbound' } })
  const streamId = inbound.streamId!
  const { identityId } = await prisma.commsStream.findUniqueOrThrow({ where: { id: streamId } })
  assert.ok(identityId)
  const { contactId } = await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: identityId } })

  const provider = Fastify()
  const providerLanguages: string[] = []
  provider.post('/v1/chat/completions', async (request) => {
    const { messages } = request.body as { messages: { content: string }[] }
    const { targetLanguage } = JSON.parse(messages.at(-1)!.content)
    providerLanguages.push(targetLanguage)
    return {
      id: 'translation-fixture', object: 'chat.completion', model: 'translation-fixture', created: 1,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(
        targetLanguage === 'en'
          ? { sourceLanguage: 'cs', translatedText: 'Hello, are you open on Saturday?' }
          : { sourceLanguage: 'en', translatedText: 'V sobotu máme otevřeno.' },
      ) } }],
      usage: { prompt_tokens: 10, completion_tokens: 8, total_tokens: 18 },
    }
  })
  t.after(() => provider.close())
  const providerOrigin = await provider.listen({ host: '127.0.0.1', port: 0 })
  const model: ModelConfig = {
    provider: 'openai', apiKey: 'model-fixture', baseUrl: `${providerOrigin}/v1`,
    modelName: 'translation-fixture', maxTokens: 8_192, temperature: 0, backends: [],
  }

  const partnerTeam = await prisma.team.create({ data: { projectId, name: 'Other team' } })
  const hiddenContact = await prisma.commsContact.create({ data: { organizationId, teamId: partnerTeam.id } })
  const hiddenConversation = await prisma.commsConversation.create({
    data: { organizationId, topic: 'Other team', state: 'needs_reply',
      streams: { create: { stream: { create: {
        customerAddress: 'other', externalStreamId: 'other',
        endpoint: { create: { organizationId, teamId: partnerTeam.id, provider: 'web',
          label: 'Other site', address: 'other.test', externalAccountId: partnerTeam.id } },
      } } } } },
  })
  const mint = (scopes: AgentAccessScope[], userId = manager.id) =>
    mintAgentAccessCredential(prisma, { label: 'Translation fixture', organizationId, projectId, scopes, teamId, userId })
  const full = await mint(['clients_read', 'clients_write', 'clients_send'])
  const boardOnly = await mint(['boards_read'])
  const member = await mint(['clients_read', 'clients_write'], responder.id)

  const app = Fastify()
  t.after(() => app.close())
  const deps = {
    authSecret: 'fixture-secret',
    config: { api: {}, integrations: {}, model, mode: 'local' },
    encryptionKeyRing: 'fixture-encryption-key',
    ledgerIdentity: null,
    personDisplays: createLivePersonDisplayResolver(),
    prisma,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => actor,
    requireUserActor: () => true,
  } as unknown as RouteDeps
  app.addHook('preHandler', async (request, reply) => {
    if (request.url !== '/mcp') return
    const token = request.headers.authorization?.replace(/^Bearer /, '') ?? ''
    const credential = await verifyAgentAccessCredential(prisma, token)
    if (!credential.ok) return reply.code(401).send({ code: credential.code })
    request.actorContext = credential.actorContext
    request.agentCredential = credential.credential
  })
  const translation = createCommsTranslationActions(deps, app.log)
  registerCommsTranslationRoutes(app, deps, translation)
  registerCommsContactRoutes(app, deps)
  registerCustomerCommsConversationRoutes(app, deps)
  registerCustomerCommsMessageRoutes(app, deps)
  registerMcpEndpointRoutes(app, deps, undefined, createMcpClientsRuntime(deps, {
    translation, meta: null, sms: null, stages: commsStagesReaderFor(deps),
  }))
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const call = async (name: string, args: Record<string, unknown> = {}, token = full.token) => {
    const response = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream', 'content-type': 'application/json',
        authorization: `Bearer ${token}`, 'mcp-protocol-version': '2025-06-18', connection: 'close',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      signal: AbortSignal.timeout(60_000),
    })
    const raw = await response.text()
    assert.equal(response.status, 200, raw)
    const data = raw.split('\n').find((line) => line.startsWith('data: '))
    assert.ok(data, raw)
    const envelope = JSON.parse(data.slice(6))
    assert.ok(envelope.result?.content?.[0]?.text, raw)
    return JSON.parse(envelope.result.content[0].text)
  }
  const read = async (path: string) => {
    const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(60_000) })
    const raw = await response.text()
    assert.equal(response.status, 200, raw)
    return JSON.parse(raw).data
  }

  const settings = await call('nessie_clients_translation_settings_get')
  assert.equal(settings.enabled, false, JSON.stringify(settings))
  assert.equal(settings.canManage, true)
  const teamUpdate = { enabled: true, modelTier: settings.availableTiers[0].tier, expectedRevision: settings.revision }
  assert.equal((await call('nessie_clients_translation_settings_update', teamUpdate, member.token)).code, 'FORBIDDEN')
  const competingUpdates = await Promise.all([
    call('nessie_clients_translation_settings_update', teamUpdate),
    call('nessie_clients_translation_settings_update', teamUpdate),
  ])
  assert.equal(competingUpdates.filter((item) => item.enabled === true).length, 1)
  assert.equal(competingUpdates.filter((item) => item.code === 'TRANSLATION_SETTINGS_CHANGED').length, 1)
  const updatedSettings = await read('/api/comms/translation/settings')
  assert.equal(updatedSettings.enabled, true)
  assert.equal(updatedSettings.revision, settings.revision + 1)

  const personal = {
    clientsSpokenLanguages: ['en'], clientsTranslationLanguage: 'en', clientsTranslationMode: 'automatic',
  }
  assert.deepEqual(await call('nessie_clients_language_preferences_update', personal), personal)
  assert.deepEqual(await call('nessie_clients_language_preferences_get'), personal)
  assert.deepEqual((await prisma.user.findUniqueOrThrow({ where: { id: manager.id } })).preferences,
    { ...personal, theme: 'dark' })

  const translationChoice = { conversationId, mode: 'translate', targetLanguage: 'en' }
  const choice = await call('nessie_clients_conversation_translation_set', translationChoice)
  assert.equal(choice.active, true)
  assert.deepEqual((await read(`/api/comms/conversations/${conversationId}`)).conversation.translation, choice)
  assert.equal((await call('nessie_clients_conversation_translation_set',
    { ...translationChoice, conversationId: hiddenConversation.id })).code, 'NOT_FOUND')

  const messageArgs = { conversationId, messageId: inbound.id, targetLanguage: 'en' }
  const message = await call('nessie_clients_message_translate', messageArgs)
  assert.equal(message.body, 'Hello, are you open on Saturday?', JSON.stringify(message))
  assert.equal(message.cached, false)
  assert.equal((await call('nessie_clients_message_translate', messageArgs)).cached, true)
  assert.equal((await call('nessie_clients_message_translate',
    { ...messageArgs, conversationId: hiddenConversation.id })).code, 'NOT_FOUND')

  const replyArgs = { conversationId, body: 'We are open on Saturday.', targetLanguage: 'cs' }
  assert.equal((await call('nessie_clients_reply_translate', replyArgs, member.token)).code, 'NOT_FOUND')
  const translated = await call('nessie_clients_reply_translate', replyArgs)
  assert.equal(translated.body, 'V sobotu máme otevřeno.', JSON.stringify(translated))
  assert.deepEqual(providerLanguages, ['en', 'cs'])
  const translationSource = {
    body: replyArgs.body, sourceLanguage: translated.sourceLanguage, targetLanguage: translated.targetLanguage,
  }
  const sendArgs = {
    conversationId, streamId, inReplyToMessageId: inbound.id, body: translated.body, translationSource,
    expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
  }
  assert.equal((await call('nessie_clients_reply_send', sendArgs, member.token)).scope, 'clients_send')
  const sent = await call('nessie_clients_reply_send', sendArgs)
  assert.equal(sent.deliveryState, 'sent', JSON.stringify(sent))
  const page = await read(`/api/comms/conversations/${conversationId}/messages`)
  const outgoing = page.messages.find((message: { id: string }) => message.id === sent.messageId)
  assert.equal(outgoing?.body, translated.body)
  assert.deepEqual(outgoing?.translationSource, translationSource)
  const transcript = await f.call('GET', `/conversations/${conversationId}`, { token: visitor.visitorToken })
  assert.equal(transcript.statusCode, 200, transcript.body)
  assert.ok(transcript.json().messages.some((message: { text: string }) => message.text === translated.body))

  const policy = await call('nessie_clients_contact_language_policy_get', { contactId })
  assert.equal(policy.revision, 1, JSON.stringify(policy))
  assert.equal((await call('nessie_clients_contact_language_policy_get',
    { contactId: hiddenContact.id })).code, 'NOT_FOUND')
  const contactUpdate = {
    contactId, revision: policy.revision, languages: ['cs'], preferredLanguage: 'cs', handling: 'translation_allowed',
  }
  const forbidden = await call('nessie_clients_contact_language_policy_set', contactUpdate, member.token)
  assert.equal(forbidden.code, 'CONTACT_FORBIDDEN')
  assert.deepEqual(forbidden.details.endpoints.map(({ id }: { id: string }) => id), [f.endpointId])
  const savedPolicy = await call('nessie_clients_contact_language_policy_set', contactUpdate)
  assert.equal(savedPolicy.revision, policy.revision + 1)
  assert.equal((await call('nessie_clients_contact_language_policy_set', contactUpdate)).code,
    'CONTACT_LANGUAGE_POLICY_CHANGED')
  assert.deepEqual((await read(`/api/comms/contacts/${contactId}`)).contact.languagePolicy, savedPolicy)

  for (const [suffix, args, scope] of [
    ['translation_settings_get', {}, 'clients_read'],
    ['translation_settings_update', teamUpdate, 'clients_write'],
    ['language_preferences_get', {}, 'clients_read'],
    ['language_preferences_update', personal, 'clients_write'],
    ['conversation_translation_set', translationChoice, 'clients_write'],
    ['message_translate', messageArgs, 'clients_write'],
    ['reply_translate', replyArgs, 'clients_write'],
    ['contact_language_policy_get', { contactId }, 'clients_read'],
    ['contact_language_policy_set', contactUpdate, 'clients_write'],
    ['reply_send', sendArgs, 'clients_send'],
  ] as const) assert.equal((await call(`nessie_clients_${suffix}`, args, boardOnly.token)).scope, scope, suffix)
})
