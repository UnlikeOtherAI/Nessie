import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import type { ModelConfig } from '@nessie/config'
import { PrismaClient } from '@prisma/client'
import {
  createLedgerIdentityService,
  createModelClient,
  type LedgerAttribution,
  type LedgerIdentitySettings,
  type UoaDelegatedIdentitySettings,
} from '@nessie/runtime'
import { WebsiteChatAppearanceSchema } from '@nessie/schemas'

import { RateLimiter } from '../src/services/rate-limit.js'
import { translateWebsiteChatWelcome } from '../src/services/comms/website-chat-public/welcome-translation.js'
import { PAGE, websiteChatWorld, withBoundIdentityView } from './website-chat-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const modelConfig: ModelConfig = {
  provider: 'openai', baseUrl: 'https://models.example/v1', apiKey: 'test-only',
  maxTokens: 2_048, temperature: 0.2, backends: [],
}

const policy = async (f: Awaited<ReturnType<typeof websiteChatWorld>>) =>
  f.prisma.commsTranslationPolicy.create({ data: {
    teamId: f.teamId, enabled: true, provider: 'openai', model: 'gpt-6-luna', revision: 1,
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

  await firstWorld.prisma.commsTranslationPolicy.update({
    where: { teamId: firstWorld.teamId }, data: { revision: 2 },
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

  await world.prisma.commsTranslationPolicy.update({ where: { teamId: world.teamId }, data: { enabled: false } })
  assert.equal((await world.call('GET', '/config?language=fr')).json().appearance.welcome, 'Hello there.')
  await world.prisma.commsTranslationPolicy.update({ where: { teamId: world.teamId }, data: { enabled: true } })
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

dbTest('bound publisher signs the authorized widget team even when another team is selected', async (t) => {
  const externalOrgId = `uoa-org-${randomUUID()}`
  const activeTeamExternalId = `uoa-team-active-${randomUUID()}`
  const publisherSubject = `uoa-sub-${randomUUID()}`
  const tokenVersion = 7
  const settings: UoaDelegatedIdentitySettings = {
    authBaseUrl: 'https://uoa.example.test', clientSecret: 'test-client-secret',
    configUrl: 'https://nessie.example.test/uoa/config.jwt', kid: 'website-chat-test',
    privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'pem', type: 'pkcs8',
    }).toString(),
    sourceDomain: 'nessie.example.test',
  }
  let uoaAvailable = true
  let authorityReads = 0
  let targetTeamExternalId = ''
  let activeExternalTeamIds = [activeTeamExternalId]
  const signerView = {
    organizationId: '', externalOrgId,
    teams: new Map<string, string>(),
  }
  const authorityAssertions: Record<string, unknown>[] = []
  const authorityDeps: ResolveLiveEntitlementsDeps = {
    settings,
    fetchImpl: async (url, init) => {
      authorityReads += 1
      assert.equal(url.pathname, '/org/me')
      if (!uoaAvailable) return new Response('unavailable', { status: 503 })
      const assertion = new Headers(init.headers).get('X-UOA-Subject-Assertion')
      assert.ok(assertion)
      const claims = assertion.split('.')[1]
      assert.ok(claims)
      authorityAssertions.push(JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) as Record<string, unknown>)
      return new Response(JSON.stringify({ org: {
        org_id: externalOrgId,
        org_role: 'member',
        teams: activeExternalTeamIds,
        team_roles: {},
      } }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
    resolveHost: async () => ['8.8.8.8'],
  }
  let world: Awaited<ReturnType<typeof websiteChatWorld>>
  const subjectAssertions: Record<string, unknown>[] = []
  let modelCalls = 0
  const ledgerSettings: LedgerIdentitySettings = {
    ...settings, ledgerAudience: 'https://ledger.unlikeotherai.com',
  }
  const signerPrisma = new PrismaClient()
  const ledgerIdentity = createLedgerIdentityService({
    prisma: withBoundIdentityView(signerPrisma, signerView),
    settings: ledgerSettings,
    now: () => 2_000_000_000_000,
    fetchImpl: async (_url, init) => {
      assert.ok(init)
      const body = JSON.parse(String(init.body)) as { subject_token: string }
      const claims = body.subject_token.split('.')[1]
      assert.ok(claims)
      subjectAssertions.push(JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) as Record<string, unknown>)
      const payload = Buffer.from(JSON.stringify({ tv: tokenVersion, exp: 2_000_000_500 })).toString('base64url')
      return new Response(JSON.stringify({ access_token: `eyJhbGciOiJub25lIn0.${payload}.signature`, expires_in: 300 }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    },
  })
  t.after(() => signerPrisma.$disconnect())
  const config: ModelConfig = { ...modelConfig, baseUrl: `${ledgerSettings.ledgerAudience}/v1/openai` }
  const createClient = ((
    _clientConfig: Parameters<typeof createModelClient>[0],
    hooks: NonNullable<Parameters<typeof createModelClient>[1]>,
  ) => ({
    chatJson: async (
      _messages: Array<{ role: string; content: string }>,
      options: { usage?: LedgerAttribution },
    ) => {
      modelCalls += 1
      assert.ok(options.usage)
      const headers = await hooks.requestHeaders?.(options.usage)
      assert.equal(headers?.['X-UOA-Delegation']?.startsWith('eyJ'), true)
      return { sourceLanguage: 'en', translatedText: 'Translated for target team.' }
    },
    close: () => undefined,
  })) as unknown as typeof createModelClient

  world = await websiteChatWorld(t, {
    modelConfig: config,
    ledgerIdentity,
    uoaBound: {
      externalOrgId,
      publisherSubject,
      activeTeamExternalId,
      tokenVersion,
      authorityDeps,
    },
    welcomeTranslation: { createClient },
  })
  signerView.organizationId = world.organizationId
  signerView.teams.set(world.teamId, world.teamExternalId!)
  signerView.teams.set(world.activeTeamId!, activeTeamExternalId)
  targetTeamExternalId = world.teamExternalId ?? ''
  activeExternalTeamIds = [activeTeamExternalId, targetTeamExternalId]
  await policy(world)
  const first = await world.call('GET', '/config?language=fr-CA')
  assert.equal(first.json().appearance.welcome, 'Translated for target team.')
  assert.equal(modelCalls, 1)
  assert.ok(authorityReads >= 1, 'a cold translation checks current publisher authority')

  activeExternalTeamIds = [activeTeamExternalId]
  const removedFromTarget = await world.call('GET', '/config?language=de-DE')
  assert.equal(removedFromTarget.json().appearance.welcome,
    'Hi! Ask us anything. A person or our assistant will answer right here.')
  assert.equal(modelCalls, 1, 'a missing selected-team entitlement blocks a new cold model call')
  activeExternalTeamIds = [activeTeamExternalId, targetTeamExternalId]

  const authorityReadsAfterCold = authorityReads
  const liveReadActive = authorityAssertions[0]?.active as Record<string, unknown> | undefined
  assert.equal(liveReadActive?.teamId, activeTeamExternalId, 'the canonical stored identity remains the authority subject')
  assert.equal(subjectAssertions[0]?.sub, publisherSubject)
  const active = subjectAssertions[0]?.active as Record<string, unknown> | undefined
  assert.equal(active?.teamId, world.teamExternalId)
  assert.notEqual(active?.teamId, activeTeamExternalId)

  uoaAvailable = false
  const otherReplicaPrisma = new PrismaClient()
  t.after(() => otherReplicaPrisma.$disconnect())
  const crossReplica = await translateWebsiteChatWelcome(otherReplicaPrisma, {
    ip: '198.51.100.102',
    key: world.key,
    locale: 'fr-CA',
    origin: PAGE,
    endpointId: world.endpointId,
    logger: { warn: () => undefined },
    rateLimiter: new RateLimiter(otherReplicaPrisma),
  })
  assert.equal(crossReplica?.welcome, 'Translated for target team.')
  assert.equal(authorityReads, authorityReadsAfterCold,
    'a second service instance reuses the public cache without reading the publisher')
  const cached = await world.call('GET', '/config?language=fr-CA')
  assert.equal(cached.json().appearance.welcome, 'Translated for target team.')
  assert.equal(authorityReads, authorityReadsAfterCold,
    'a warm public cache does not read the private publisher directory')
  assert.equal(modelCalls, 1)

  await world.prisma.commsEndpointGrant.deleteMany({
    where: { endpointId: world.endpointId, userId: world.manager.id, role: 'manager' },
  })
  const stillCached = await world.call('GET', '/config?language=fr-CA')
  assert.equal(stillCached.json().appearance.welcome, 'Translated for target team.')
  assert.equal(authorityReads, authorityReadsAfterCold)

  await world.prisma.commsTranslationPolicy.update({ where: { teamId: world.teamId }, data: { enabled: false } })
  const policyDisabled = await world.call('GET', '/config?language=fr-CA')
  assert.equal(policyDisabled.json().appearance.welcome,
    'Hi! Ask us anything. A person or our assistant will answer right here.')
  await world.prisma.commsTranslationPolicy.update({ where: { teamId: world.teamId }, data: { enabled: true } })

  const { patchWebsiteChat } = await import('../src/services/comms/website-chat/patch.js')
  const widget = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: world.endpointId },
  })
  await patchWebsiteChat(world.prisma, {
    organizationId: world.organizationId, endpointId: world.endpointId,
    actorUserId: world.responder.id,
    patch: { revision: widget.revision, appearance: { welcome: 'A new source.' } },
    scriptUrl: 'https://api.nessie.test/api/widget/v1/chat.js', now: new Date(),
  })
  const cold = await world.call('GET', '/config?language=fr-CA')
  assert.equal(cold.json().appearance.welcome, 'A new source.')
  assert.equal(modelCalls, 1, 'an unauthorized publisher cannot authorize a new cold translation')
})

dbTest('a result published between the first lookup and claim acquisition avoids a duplicate model call', async (t) => {
  let calls = 0
  const createClient = (() => ({
    chatJson: async () => { calls += 1; return { sourceLanguage: 'en', translatedText: 'Bonjour.' } },
    close: () => undefined,
  })) as unknown as typeof createModelClient
  const world = await websiteChatWorld(t, { modelConfig, welcomeTranslation: { createClient } })
  await policy(world)

  const lookup = world.prisma.websiteChatWelcomeTranslation.findFirst.bind(world.prisma.websiteChatWelcomeTranslation)
  let publishedAfterMiss = false
  world.prisma.websiteChatWelcomeTranslation.findFirst = (async (args) => {
    assert.ok(args)
    const initial = await lookup(args)
    if (!initial && !publishedAfterMiss) {
      publishedAfterMiss = true
      const widget = await world.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
        where: { endpointId: world.endpointId },
      })
      const policyRow = await world.prisma.commsTranslationPolicy.findUniqueOrThrow({
        where: { teamId: world.teamId },
      })
      const source = WebsiteChatAppearanceSchema.parse(widget.appearance).welcome
      await world.prisma.websiteChatWelcomeTranslation.create({ data: {
        endpointId: world.endpointId,
        welcomeRevision: widget.welcomeRevision,
        sourceHash: createHash('sha256').update(source).digest('hex'),
        targetLanguage: 'fr',
        provider: policyRow.provider,
        model: policyRow.model,
        policyRevision: policyRow.revision,
        translatedText: 'Bonjour.',
      } })
    }
    return initial
  }) as typeof world.prisma.websiteChatWelcomeTranslation.findFirst

  const response = await world.call('GET', '/config?language=fr')
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().appearance.welcome, 'Bonjour.')
  assert.equal(calls, 0)
  assert.equal(await world.prisma.websiteChatWelcomeTranslationClaim.count({
    where: { endpointId: world.endpointId },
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
  assert.equal(await world.prisma.websiteChatWelcomeTranslation.count({ where: { endpointId: world.endpointId } }), 0)
  const second = await world.call('GET', '/config?language=es')
  assert.equal(second.json().appearance.welcome, 'Hola, ¿en qué podemos ayudarte?')
  assert.equal(calls, 2)

  await world.prisma.websiteChatWelcomeTranslation.deleteMany({ where: { endpointId: world.endpointId } })
  await world.prisma.commsWebsiteChatWidget.update({ where: { endpointId: world.endpointId }, data: {
    welcomeRevision: { increment: 1 },
  } })
  revokeDuringCall = true
  const revoked = await world.call('GET', '/config?language=es')
  assert.equal(revoked.json().appearance.welcome, 'Hi! Ask us anything. A person or our assistant will answer right here.')
  assert.equal(await world.prisma.websiteChatWelcomeTranslation.count({ where: { endpointId: world.endpointId } }), 0)
})
