import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import type { ModelConfig } from '@nessie/config'
import { OPERATION_RECEIPT_SCOPE, websiteChatWelcomeClaimOperationKey } from '@nessie/db'
import { PrismaClient, type Prisma } from '@prisma/client'
import { createModelClient } from '@nessie/runtime'

import { RateLimiter } from '../src/services/rate-limit.js'
import { translateWebsiteChatWelcome } from '../src/services/comms/website-chat-public/welcome-translation.js'
import { patchWebsiteChat } from '../src/services/comms/website-chat/patch.js'
import { PAGE, websiteChatWorld } from './website-chat-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const modelConfig: ModelConfig = {
  // No saved plan: the team's translation tier runs on this deployment model.
  provider: 'openai', modelName: 'gpt-6-luna', baseUrl: 'https://models.example/v1', apiKey: 'test-only',
  maxTokens: 2_048, temperature: 0.2, backends: [],
}
const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const enabledPolicy = async (world: Awaited<ReturnType<typeof websiteChatWorld>>) =>
  world.prisma.team.update({ where: { id: world.teamId }, data: {
    commsTranslationPolicy: { enabled: true, modelTier: 'low', revision: 1 },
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
  while (Date.now() < claimDeadline && await world.prisma.operationReceipt.count({
    where: { scopeKind: OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM, scopeId: world.endpointId },
  }) === 0) await delay(10)
  assert.equal(await world.prisma.operationReceipt.count({
    where: { scopeKind: OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM, scopeId: world.endpointId },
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
  const expiredClaimKey = {
    welcomeRevision: widget.welcomeRevision,
    sourceHash: createHash('sha256').update(source).digest('hex'),
    targetLanguage: 'ja-JP',
    provider: 'openai',
    model: 'gpt-6-luna',
    policyRevision: 1,
  }
  await world.prisma.operationReceipt.create({ data: {
    scopeKind: OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM,
    scopeId: world.endpointId,
    operationKey: websiteChatWelcomeClaimOperationKey(expiredClaimKey),
    inputHash: randomUUID(),
    payload: expiredClaimKey,
    expiresAt: new Date(Date.now() - 1_000),
  } })
  const recovered = await world.call('GET', '/config?language=ja-JP')
  assert.equal(recovered.json().appearance.welcome, 'Willkommen!')
  assert.equal(calls, 2, 'the expired claim is taken over and translated once')
})

dbTest('a stale translation owner cannot publish after a claim-token takeover', async (t) => {
  let calls = 0
  const createClient = (() => ({
    chatJson: async () => {
      calls += 1
      return { sourceLanguage: 'en', translatedText: 'Stale owner result.' }
    },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await enabledPolicy(world)

  const replicaPrisma = new PrismaClient()
  t.after(() => replicaPrisma.$disconnect())
  let replacementToken: string | null = null
  function wrap(client: PrismaClient): PrismaClient
  function wrap(client: Prisma.TransactionClient): Prisma.TransactionClient
  function wrap(client: PrismaClient | Prisma.TransactionClient): PrismaClient | Prisma.TransactionClient {
    return new Proxy(client, {
      get(target, property, receiver) {
        if (property === '$transaction' && '$transaction' in target) return (
          operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options?: { maxWait?: number; timeout?: number; isolationLevel?: Prisma.TransactionIsolationLevel },
        ) => target.$transaction((tx) => operation(wrap(tx)), options)
        if (property !== 'operationReceipt') {
          return Reflect.get(target, property, receiver)
        }
        const delegate = target.operationReceipt
        return new Proxy(delegate, {
          get(delegateTarget, delegateProperty, delegateReceiver) {
            if (delegateProperty !== 'findFirst') {
              return Reflect.get(delegateTarget, delegateProperty, delegateReceiver)
            }
            return async (args: Prisma.OperationReceiptFindFirstArgs) => {
              const claim = await delegateTarget.findFirst(args)
              const where = args.where
              const token = where && typeof where.inputHash === 'string' ? where.inputHash : undefined
              if (claim && where && where.scopeKind === OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM
                && token && replacementToken === null) {
                replacementToken = randomUUID()
                const expiredAt = new Date(Date.now() - 1)
                const expired = await world.prisma.operationReceipt.updateMany({
                  where: { ...where, inputHash: token },
                  data: { expiresAt: expiredAt },
                })
                assert.equal(expired.count, 1, 'the old lease expires after its owner read')
                const replaced = await world.prisma.operationReceipt.updateMany({
                  where: { ...where, inputHash: token, expiresAt: { lte: new Date() } },
                  data: { inputHash: replacementToken, expiresAt: new Date(Date.now() + 60_000) },
                })
                assert.equal(replaced.count, 1, 'the expired lease is taken over after the owner read')
              }
              return claim
            }
          },
        })
      },
    })
  }
  const racingPrisma = wrap(replicaPrisma)
  const result = await translateWebsiteChatWelcome(racingPrisma, {
    endpointId: world.endpointId, key: world.key, locale: 'de-DE', origin: PAGE,
    ip: '198.51.100.109', modelConfig, createClient,
    logger: { warn: () => undefined }, rateLimiter: new RateLimiter(replicaPrisma),
  })

  assert.equal(calls, 1)
  assert.equal(result, null, 'the stale owner cannot return a success it did not publish')
  assert.ok(replacementToken)
  const w1 = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: world.endpointId } })
  assert.equal(Array.isArray(w1.welcomeTranslations) ? w1.welcomeTranslations.length : 0, 0)
  assert.equal(await world.prisma.operationReceipt.count({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.WEBSITE_CHAT_WELCOME_CLAIM,
      scopeId: world.endpointId,
      inputHash: replacementToken,
    },
  }), 1, 'a newer owner claim survives stale-owner cleanup')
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
  const w1 = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: world.endpointId } })
  assert.equal(Array.isArray(w1.welcomeTranslations) ? w1.welcomeTranslations.length : 0, 0)
  assert.equal(calls, 1)
})
