import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import type { ModelConfig } from '@nessie/config'
import {
  createModelClient,
  type LedgerAttribution, type HumanAuthorityAdmission, type HumanAuthorityReceipt, type HumanAuthorityScope,
} from '@nessie/runtime'
import { WebsiteChatAppearanceSchema } from '@nessie/schemas'

import { websiteChatWorld } from './website-chat-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const modelConfig: ModelConfig = {
  // No saved plan: the team's translation tier runs on this deployment model.
  provider: 'openai', modelName: 'gpt-6-luna', baseUrl: 'https://models.example/v1', apiKey: 'test-only',
  maxTokens: 2_048, temperature: 0.2, backends: [],
}

const policy = async (f: Awaited<ReturnType<typeof websiteChatWorld>>) =>
  f.prisma.team.update({ where: { id: f.teamId }, data: {
    commsTranslationPolicy: { enabled: true, modelTier: 'low', revision: 1 },
  } })

dbTest('welcome translations use the primary locale and persist across requests until welcome changes', async (t) => {
  const calls: Array<{ targetLanguage: string; sourceText: string }> = []
  let teamId = ''
  const createClient = (() => ({
    chatJson: async (
      messages: Array<{ role: string; content: string }>,
      options: { usage: Record<string, unknown> },
    ) => {
      const input = JSON.parse(messages[1]!.content) as { targetLanguage: string; text: string }
      calls.push({ targetLanguage: input.targetLanguage, sourceText: input.text })
      assert.equal(options.usage.teamId, teamId)
      assert.equal(options.usage.systemComponent, 'clients-translation')
      return { sourceLanguage: 'en', translatedText: `(${input.targetLanguage}) ${input.text}` }
    },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  teamId = world.teamId
  await policy(world)

  const path = '/config?language=zh-Hant-TW-u-nu-hanidec'
  const first = await world.call('GET', path)
  assert.equal(first.statusCode, 200)
  assert.equal(first.json().appearance.welcome, '(zh-Hant-TW) Hi! Ask us anything. A person or our assistant will answer right here.')
  assert.deepEqual(calls, [{
    targetLanguage: 'zh-Hant-TW',
    sourceText: 'Hi! Ask us anything. A person or our assistant will answer right here.',
  }])

  const second = await world.call('GET', path)
  assert.equal(second.statusCode, 200)
  assert.equal(second.json().appearance.welcome, first.json().appearance.welcome)
  assert.equal(calls.length, 1)

  const original = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: world.endpointId },
  })
  await world.prisma.commsWebsiteChatWidget.update({ where: { endpointId: world.endpointId }, data: {
    appearance: { ...(original.appearance as Record<string, unknown>), accent: '#123456' },
  } })
  const sameSource = await world.call('GET', path)
  assert.equal(sameSource.json().appearance.welcome, first.json().appearance.welcome)
  assert.equal(calls.length, 1)

  const { patchWebsiteChat } = await import('../src/services/comms/website-chat/patch.js')
  const afterColour = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: world.endpointId },
  })
  await patchWebsiteChat(world.prisma, {
    organizationId: world.organizationId, endpointId: world.endpointId, actorUserId: world.manager.id,
    patch: { revision: afterColour.revision, appearance: { welcome: 'Welcome to our shop.' } },
    scriptUrl: 'https://api.nessie.test/api/widget/v1/chat.js', now: new Date(),
  })
  const changed = await world.call('GET', path)
  assert.equal(changed.json().appearance.welcome, '(zh-Hant-TW) Welcome to our shop.')
  assert.equal(calls.length, 2)

  const afterB = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: world.endpointId },
  })
  await patchWebsiteChat(world.prisma, {
    organizationId: world.organizationId, endpointId: world.endpointId, actorUserId: world.manager.id,
    patch: { revision: afterB.revision, appearance: { welcome: 'Hi! Ask us anything. A person or our assistant will answer right here.' } },
    scriptUrl: 'https://api.nessie.test/api/widget/v1/chat.js', now: new Date(),
  })
  const returnedToA = await world.call('GET', path)
  assert.equal(returnedToA.json().appearance.welcome,
    '(zh-Hant-TW) Hi! Ask us anything. A person or our assistant will answer right here.')
  assert.equal(calls.length, 3, 'A→B→A creates a new source generation instead of reviving A’s earlier translation')
})

dbTest('welcome cache is isolated by widget and policy revision', async (t) => {
  let calls = 0
  const createClient = (() => ({
    chatJson: async () => ({ sourceLanguage: 'en', translatedText: `Translation ${++calls}` }),
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const firstWorld = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  const secondWorld = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await Promise.all([policy(firstWorld), policy(secondWorld)])

  const first = await firstWorld.call('GET', '/config?language=de-CH')
  assert.equal(first.json().appearance.welcome, 'Translation 1')
  const second = await secondWorld.call('GET', '/config?language=de-CH')
  assert.equal(second.json().appearance.welcome, 'Translation 2')
  assert.equal(calls, 2, 'one widget cannot reuse another widget’s translation')
  assert.equal((await firstWorld.call('GET', '/config?language=de-CH')).json().appearance.welcome, 'Translation 1')
  assert.equal(calls, 2)

  await firstWorld.prisma.team.update({
    where: { id: firstWorld.teamId }, data: { commsTranslationPolicy: { enabled: true, modelTier: 'low', revision: 2 } },
  })
  const changedPolicy = await firstWorld.call('GET', '/config?language=de-CH')
  assert.equal(changedPolicy.json().appearance.welcome, 'Translation 3')
  assert.equal(calls, 3, 'a policy revision is part of the cache identity')
})

dbTest('blank, invalid-locale, disabled-policy and refused-origin requests do not call the model', async (t) => {
  let calls = 0
  const createClient = (() => ({
    chatJson: async () => { calls += 1; return { sourceLanguage: 'en', translatedText: 'Bienvenue' } },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await policy(world)

  await world.prisma.commsWebsiteChatWidget.update({ where: { endpointId: world.endpointId }, data: {
    appearance: { welcome: '   ' },
  } })
  assert.equal((await world.call('GET', '/config?language=fr')).json().appearance.welcome, '')
  await world.prisma.commsWebsiteChatWidget.update({ where: { endpointId: world.endpointId }, data: {
    appearance: { welcome: 'Hello there.' },
  } })
  const invalid = await world.call('GET', '/config?language=not_a_locale')
  assert.equal(invalid.statusCode, 200)
  assert.equal(invalid.json().appearance.welcome, 'Hello there.')

  await world.prisma.team.update({ where: { id: world.teamId }, data: { commsTranslationPolicy: { enabled: false, modelTier: 'low', revision: 1 } } })
  assert.equal((await world.call('GET', '/config?language=fr')).json().appearance.welcome, 'Hello there.')
  await world.prisma.team.update({ where: { id: world.teamId }, data: { commsTranslationPolicy: { enabled: true, modelTier: 'low', revision: 1 } } })
  assert.equal((await world.call('GET', '/config?language=fr', { origin: 'https://elsewhere.test' })).statusCode, 403)
  assert.equal(calls, 0)
  assert.equal(world.published.length, 0)
  assert.equal((await world.call('GET', '/config')).statusCode, 200)
})

dbTest('cold misses are bounded across arbitrary valid locales for one client address', async (t) => {
  let calls = 0
  const createClient = (() => ({
    chatJson: async () => { calls += 1; return { sourceLanguage: 'en', translatedText: 'Translated.' } },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await policy(world)
  const locales = ['fr', 'fr-CA', 'de-DE', 'cs-CZ', 'it-IT', 'es-MX']
  const responses = await Promise.all(locales.map((locale) =>
    world.call('GET', `/config?language=${locale}`, { ip: '198.51.100.88' })))
  assert.equal(calls, 5, 'the sixth distinct cold locale does not trigger another paid model call')
  const welcomes = responses.map((response) => response.json().appearance.welcome)
  assert.equal(welcomes.filter((welcome) => welcome === 'Translated.').length, 5)
  assert.equal(welcomes.filter((welcome) =>
    welcome === 'Hi! Ask us anything. A person or our assistant will answer right here.').length, 1,
  'exactly one concurrent locale request is denied at the cold-translation limit')
})

dbTest('cached public welcome survives publisher revocation while new cold translations stay blocked', async (t) => {
  let calls = 0
  const createClient = (() => ({
    chatJson: async () => { calls += 1; return { sourceLanguage: 'en', translatedText: 'Bienvenue.' } },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await policy(world)

  const first = await world.call('GET', '/config?language=fr')
  assert.equal(first.json().appearance.welcome, 'Bienvenue.')
  await world.prisma.commsEndpointGrant.deleteMany({
    where: { endpointId: world.endpointId, userId: world.manager.id, role: 'manager' },
  })

  const cached = await world.call('GET', '/config?language=fr')
  assert.equal(cached.statusCode, 200)
  assert.equal(cached.json().appearance.welcome, 'Bienvenue.')
  assert.equal(calls, 1)

  const { patchWebsiteChat } = await import('../src/services/comms/website-chat/patch.js')
  const widget = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: world.endpointId },
  })
  await patchWebsiteChat(world.prisma, {
    organizationId: world.organizationId, endpointId: world.endpointId,
    actorUserId: world.responder.id,
    patch: { revision: widget.revision, appearance: { welcome: 'A new greeting.' } },
    scriptUrl: 'https://api.nessie.test/api/widget/v1/chat.js', now: new Date(),
  })
  const cold = await world.call('GET', '/config?language=fr')
  assert.equal(cold.json().appearance.welcome, 'A new greeting.')
  assert.equal(calls, 1, 'a revoked publisher cannot authorize a new model spend')
})

dbTest('bound welcome translations keep their captured exact proof and cannot borrow a newer login', async (t) => {
  const proof = { subject: `publisher-${randomUUID()}`, organizationId: `org-${randomUUID()}`,
    teamId: `team-${randomUUID()}`, tokenVersion: 7, assuranceCredentialId: randomUUID() }
  let valid = true
  let modelCalls = 0
  let world: Awaited<ReturnType<typeof websiteChatWorld>>
  const decision = () => valid ? { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
    entitlements: { kind: 'uoa' as const, organizationId: world.organizationId,
      organizationRole: 'member', teamIds: [world.teamId], teamRoles: { [proof.teamId]: 'member' },
      userId: world.manager.id } } : { status: 'denied' as const, interactionRequired: true }
  const receipt = {} as HumanAuthorityReceipt
  const admission = Object.assign(async () => decision(), { prepare: async (scope: HumanAuthorityScope) => {
    assert.deepEqual(scope.uoaIdentity, proof)
    assert.equal(scope.userId, world.manager.id)
    return { decision: decision(), receipt }
  }, consume: async () => decision() }) as HumanAuthorityAdmission
  const createClient = (() => ({ chatJson: async (_messages: unknown, options: { usage: LedgerAttribution }) => {
    modelCalls += 1
    assert.deepEqual(options.usage.uoaIdentity, proof)
    return { sourceLanguage: 'en', translatedText: 'Bonjour.' }
  }, close: () => undefined })) as unknown as typeof createModelClient
  world = await websiteChatWorld(t, { modelConfig, humanAuthority: admission, welcomeTranslation: { createClient } })
  await world.prisma.organization.update({ where: { id: world.organizationId },
    data: { externalOrgId: proof.organizationId, name: null } })
  await world.prisma.team.update({ where: { id: world.teamId },
    data: { externalOrgId: proof.organizationId, externalTeamId: proof.teamId, name: null } })
  await world.prisma.user.update({ where: { id: world.manager.id },
    data: { uoaSub: proof.subject, email: null, displayName: null } })
  await world.prisma.commsWebsiteChatWidget.update({ where: { endpointId: world.endpointId },
    data: { welcomePublisherUoaIdentity: proof } })
  await policy(world)
  assert.equal((await world.call('GET', '/config?language=fr')).json().appearance.welcome, 'Bonjour.')
  assert.equal(modelCalls, 1)
  valid = false
  const cold = await world.call('GET', '/config?language=de')
  assert.equal(cold.json().appearance.welcome,
    'Hi! Ask us anything. A person or our assistant will answer right here.')
  assert.equal(modelCalls, 1)
  assert.equal((await world.call('GET', '/config?language=fr')).json().appearance.welcome, 'Bonjour.')
})

dbTest('a result published between the first lookup and claim acquisition avoids a duplicate model call', async (t) => {
  let calls = 0
  const createClient = (() => ({
    chatJson: async () => { calls += 1; return { sourceLanguage: 'en', translatedText: 'Bonjour.' } },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await policy(world)

  const lookup = world.prisma.commsWebsiteChatWidget.findUnique.bind(world.prisma.commsWebsiteChatWidget)
  let publishedAfterMiss = false
  world.prisma.commsWebsiteChatWidget.findUnique = (async (args) => {
    assert.ok(args)
    const initial = await lookup(args)
    const select = (args as { select?: Record<string, unknown> }).select
    if (select && Object.keys(select).length === 1 && select.welcomeTranslations && !publishedAfterMiss) {
      publishedAfterMiss = true
      const widget = await lookup({
        where: { endpointId: world.endpointId },
      })
      assert.ok(widget)
      const source = WebsiteChatAppearanceSchema.parse(widget.appearance).welcome
      await world.prisma.commsWebsiteChatWidget.update({
        where: { endpointId: world.endpointId },
        data: {
          welcomeTranslations: [{
            welcomeRevision: widget.welcomeRevision,
            sourceHash: createHash('sha256').update(source).digest('hex'),
            targetLanguage: 'fr',
            provider: 'openai',
            model: 'gpt-6-luna',
            policyRevision: 1,
            translatedText: 'Bonjour.',
          }],
        },
      })
    }
    return initial
  }) as typeof world.prisma.commsWebsiteChatWidget.findUnique

  const response = await world.call('GET', '/config?language=fr')
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().appearance.welcome, 'Bonjour.')
  assert.equal(calls, 0)
  assert.equal(await world.prisma.operationReceipt.count({
    where: { scopeKind: 'website_chat_welcome_claim', scopeId: world.endpointId },
  }), 0)
})

dbTest('failed welcome translations are retried and a mid-flight manager revocation publishes no cache', async (t) => {
  let calls = 0
  let revokeDuringCall = false
  let world: Awaited<ReturnType<typeof websiteChatWorld>>
  const createClient = (() => ({
    chatJson: async () => {
      calls += 1
      if (calls === 1) throw new Error('temporary model outage')
      if (revokeDuringCall) {
        revokeDuringCall = false
        await world.prisma.commsEndpointGrant.deleteMany({
          where: { endpointId: world.endpointId, userId: world.manager.id, role: 'manager' },
        })
      }
      return { sourceLanguage: 'en', translatedText: 'Hola, ¿en qué podemos ayudarte?' }
    },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await policy(world)

  const first = await world.call('GET', '/config?language=es')
  assert.equal(first.json().appearance.welcome, 'Hi! Ask us anything. A person or our assistant will answer right here.')
  assert.equal(
    ((await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: world.endpointId } })).welcomeTranslations as unknown[]).length,
    0,
  )
  const second = await world.call('GET', '/config?language=es')
  assert.equal(second.json().appearance.welcome, 'Hola, ¿en qué podemos ayudarte?')
  assert.equal(calls, 2)

  await world.prisma.commsWebsiteChatWidget.update({ where: { endpointId: world.endpointId }, data: {
    welcomeRevision: { increment: 1 },
    welcomeTranslations: [],
  } })
  revokeDuringCall = true
  const revoked = await world.call('GET', '/config?language=es')
  assert.equal(revoked.json().appearance.welcome, 'Hi! Ask us anything. A person or our assistant will answer right here.')
  assert.equal(
    ((await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId: world.endpointId } })).welcomeTranslations as unknown[]).length,
    0,
  )
})
