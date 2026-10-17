import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import type { ModelConfig } from '@nessie/config'
import { PrismaClient } from '@prisma/client'
import { createModelClient } from '@nessie/runtime'

import { RateLimiter } from '../src/services/rate-limit.js'
import { translateWebsiteChatWelcome } from '../src/services/comms/website-chat-public/welcome-translation.js'
import { patchWebsiteChat } from '../src/services/comms/website-chat/patch.js'
import { PAGE, websiteChatWorld } from './website-chat-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const modelConfig: ModelConfig = {
  provider: 'openai', baseUrl: 'https://models.example/v1', apiKey: 'test-only',
  maxTokens: 2_048, temperature: 0.2, backends: [],
}
const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const enabledPolicy = async (world: Awaited<ReturnType<typeof websiteChatWorld>>) =>
  world.prisma.commsTranslationPolicy.create({ data: {
    teamId: world.teamId, enabled: true, provider: 'openai', model: 'gpt-6-luna', revision: 1,
  } })

dbTest('simultaneous replicas share one model call and an expired claim can be recovered', async (t) => {
  let calls = 0
  let announceCall!: () => void
  let releaseCall!: () => void
  const callStarted = new Promise<void>((resolve) => { announceCall = resolve })
  const heldProviderCall = new Promise<void>((resolve) => { releaseCall = resolve })
  const createClient = (() => ({
    chatJson: async () => {
      calls += 1
      announceCall()
      await heldProviderCall
      return { sourceLanguage: 'en', translatedText: 'Willkommen!' }
    },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await enabledPolicy(world)

  const first = world.call('GET', '/config?language=de-CH')
  await callStarted
  const replicaPrisma = new PrismaClient()
  t.after(() => replicaPrisma.$disconnect())
  const replica = translateWebsiteChatWelcome(replicaPrisma, {
    ip: '198.51.100.88', key: world.key, locale: 'de-CH', origin: PAGE,
    endpointId: world.endpointId, modelConfig, createClient,
    logger: { warn: () => undefined }, rateLimiter: new RateLimiter(replicaPrisma),
  })
  const claimDeadline = Date.now() + 2_000
  while (Date.now() < claimDeadline && await world.prisma.websiteChatWelcomeTranslationClaim.count({
    where: { endpointId: world.endpointId },
  }) === 0) await delay(10)
  assert.equal(await world.prisma.websiteChatWelcomeTranslationClaim.count({
    where: { endpointId: world.endpointId },
  }), 1, 'the first replica owns the shared claim')
  // This exceeds the former 500 ms wait, which incorrectly exposed source text.
  await delay(650)
  releaseCall()
  const [firstResponse, replicaResponse] = await Promise.all([first, replica])
  assert.equal(firstResponse.json().appearance.welcome, 'Willkommen!')
  assert.equal(replicaResponse?.welcome, 'Willkommen!')
  assert.equal(calls, 1)

  const widget = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: world.endpointId },
  })
  const source = (widget.appearance as { welcome: string }).welcome
  await world.prisma.websiteChatWelcomeTranslationClaim.create({ data: {
    endpointId: world.endpointId, welcomeRevision: widget.welcomeRevision,
    sourceHash: createHash('sha256').update(source).digest('hex'), targetLanguage: 'ja-JP',
    provider: 'openai', model: 'gpt-6-luna', policyRevision: 1,
    claimToken: randomUUID(), expiresAt: new Date(Date.now() - 1_000),
  } })
  const recovered = await world.call('GET', '/config?language=ja-JP')
  assert.equal(recovered.json().appearance.welcome, 'Willkommen!')
  assert.equal(calls, 2, 'the expired claim is taken over and translated once')
})

dbTest('a welcome edit while a model call is held prevents the stale result from publishing', async (t) => {
  let announceCall!: () => void
  let releaseCall!: () => void
  const callStarted = new Promise<void>((resolve) => { announceCall = resolve })
  const heldProviderCall = new Promise<void>((resolve) => { releaseCall = resolve })
  let calls = 0
  const createClient = (() => ({
    chatJson: async () => {
      calls += 1
      announceCall()
      await heldProviderCall
      return { sourceLanguage: 'en', translatedText: 'Stale translation.' }
    },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await enabledPolicy(world)

  const pending = world.call('GET', '/config?language=de')
  await callStarted
  const widget = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: world.endpointId },
  })
  await patchWebsiteChat(world.prisma, {
    organizationId: world.organizationId, endpointId: world.endpointId, actorUserId: world.manager.id,
    patch: { revision: widget.revision, appearance: { welcome: 'A newly edited greeting.' } },
    scriptUrl: 'https://api.nessie.test/api/widget/v1/chat.js', now: new Date(),
  })
  releaseCall()
  const response = await pending
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().appearance.welcome, 'A newly edited greeting.')
  assert.equal(await world.prisma.websiteChatWelcomeTranslation.count({ where: { endpointId: world.endpointId } }), 0)
  assert.equal(calls, 1)
})
