import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import type { ModelConfig } from '@nessie/config'
import { createMockRunInference, parseScenario, type MockScenario } from '@nessie/mock-llm'
import type { LedgerAttribution, ModelClient, ProviderMessage, recordInferenceUsage } from '@nessie/runtime'
import {
  COMMS_CONTACT_JUDGE_TOPIC,
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  CommsContactJudgeJobPayloadSchema,
  CommsContactNameEmbedJobPayloadSchema,
  EMBEDDING_DIMENSIONS,
  type AuthorizedActionContext,
  type CommsContactJobOrigin,
} from '@nessie/schemas'
import {
  evaluateLocalContactEvidence,
  mergeSuggestionPairKey,
  resolveContactIdentity,
  upsertContactSuggestion,
  type SenderFacts,
} from '@nessie/team-admin'

import { CONTACT_JUDGE_PROMPT, executeCommsContactJudgeJob } from '../src/control/comms-contact-judge.js'
import { executeCommsContactNameEmbedJob } from '../src/control/comms-contact-name-embed.js'
import type { runInferenceGraph } from '../src/run/inference.js'

/**
 * The model-judged name match against Postgres and the mock LLM
 * (docs/plans/2026-09-28-comms/contact-identities/delivery.md §4, cases
 * 21 and 23-28). The mock scripts each fixture pair's verdict; these tests
 * assert the plumbing around it — what is asked, how often, as whom, and what
 * is written — never that a model understands names. Every pair lives in a
 * team of its own, so a job's shortlist is exactly its pair.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

type FixturePair = {
  a: string; b: string; aIsKey?: boolean
  path: 'exact' | 'judge' | 'none'
  expected: string; verdict?: 'same' | 'not_same' | 'unsure'; reason?: string
}
const fixture = JSON.parse(readFileSync(
  new URL('./fixtures/contact-judge-names.json', import.meta.url), 'utf8',
)) as { pairs: FixturePair[]; unrelated: string[] }

const MODEL = 'test-contact-names'
const BODY_SENTINEL = 'BODY-SENTINEL: the customer wrote about invoice 4471'
const MODEL_CONFIG = {
  provider: 'openai', modelName: 'mock-judge', apiKey: 'test', baseUrl: 'https://provider.example/v1',
  maxTokens: 2048, temperature: 0.2, backends: [],
} as unknown as ModelConfig
const UOA = { subject: 'uoa-subject', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 }

// Names that belong together sit close in the stub embedding space; every
// other name is orthogonal to them. Calibration is not this test's business:
// it is recorded, with the fixture, in docs/standards/comms-contacts.md.
const CLUSTERS = [
  ['jana nováková', 'jana novakova', 'jana novotná'],
  ['straße müller', 'strasse müller'],
  ['žofie kučerová', 'zofie kucerova'],
  ['ondřej rafaj', 'ondrej rafaj'],
  ['юлия петрова', 'yulia petrova'],
  ['kateřina procházková', 'katherina prohaskova'],
  ['honza novák', 'jan novák'],
  ['peťa', 'petr svoboda'],
  ['pepa z účtárny', 'josef dvořák'],
  ['kilomayo support', 'kilo mayo support'],
]
const vectorFor = (text: string): number[] => {
  const folded = text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase()
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  const cluster = CLUSTERS.findIndex((names) => names.includes(folded))
  if (cluster >= 0) {
    vector[cluster * 2] = 1
    vector[cluster * 2 + 1] = 0.1 * CLUSTERS[cluster]!.indexOf(folded)
    return vector
  }
  let hash = 0
  for (const character of folded) hash = (hash * 31 + character.codePointAt(0)!) % 400
  vector[600 + hash] = 1
  return vector
}

const embedCalls: Array<{ texts: string[]; usage: LedgerAttribution | undefined }> = []
const modelClient = {
  embeddingModel: MODEL,
  embedMany: async (texts: string[], options?: { usage?: LedgerAttribution }) => {
    embedCalls.push({ texts, usage: options?.usage })
    return texts.map(vectorFor)
  },
} as unknown as Pick<ModelClient, 'embedMany' | 'embeddingModel'>

type JudgeCall = { teamId: string; messages: ProviderMessage[]; context: AuthorizedActionContext }

/** The judge's inference seam, answering each team from its own mock scenario. */
const judgeHarness = (scenarioFor: (teamId: string) => MockScenario) => {
  const calls: JudgeCall[] = []
  const metered: Array<{ attribution: LedgerAttribution; invocations: unknown[] }> = []
  const runInference = (async (_prisma, input) => {
    const teamId = String(input.actorContext.tenant.teamId)
    calls.push({ teamId, messages: input.baseMessages, context: input.actorContext })
    const answer = await createMockRunInference(scenarioFor(teamId))(input.baseMessages)
    return {
      requestId: answer.requestId, status: 'completed', finalAnswer: answer.outputText,
      toolCalls: [], toolExecutionOwner: null, invocations: answer.invocations,
    }
  }) as typeof runInferenceGraph
  const recordUsage = (async (_prisma, input) => {
    metered.push(input as { attribution: LedgerAttribution; invocations: unknown[] })
  }) as typeof recordInferenceUsage
  return {
    calls,
    metered,
    deps: (extra: { ledgerSigningConfigured?: boolean } = {}) => ({
      prisma, runInference, recordUsage, modelConfig: MODEL_CONFIG,
      resolveUtility: async () => ({ effort: 'low' as const, model: 'mock-judge', provider: 'openai' }), ...extra,
    }),
  }
}

const verdictScenario = (pair: Pick<FixturePair, 'verdict' | 'reason'>): MockScenario => parseScenario({
  name: `contact-judge-${pair.verdict}`,
  defaults: { model: 'mock-judge' },
  turns: [{ text: JSON.stringify({ verdict: pair.verdict, reason: pair.reason }) }],
})

type Seed = Awaited<ReturnType<typeof seedOrganization>>
type Team = Awaited<ReturnType<Seed['addTeam']>>

const seedOrganization = async () => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { email: `contact-judge-${suffix}@example.test`, displayName: 'Judge viewer' },
  })
  const organization = await prisma.organization.create({ data: { name: `Contact judge ${suffix}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Clients' } })
  const addTeam = async () => {
    const tag = randomUUID().slice(0, 8)
    const team = await prisma.team.create({ data: { projectId: project.id, name: `Clients ${tag}` } })
    const endpoint = (provider: 'email' | 'whatsapp' | 'instagram', label: string) =>
      prisma.commsEndpoint.create({ data: {
        organizationId: organization.id, teamId: team.id, provider, label,
        externalAccountId: `${provider}-${tag}`, address: `${provider}-${tag}@example.test`,
      } })
    return {
      id: team.id,
      email: await endpoint('email', 'Support mailbox'),
      whatsapp: await endpoint('whatsapp', 'Support WhatsApp'),
      instagram: await endpoint('instagram', 'KiloMayo Instagram'),
    }
  }
  return {
    organizationId: organization.id,
    user,
    addTeam,
    cleanup: async () => {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs WHERE payload->>'organizationId' = ${organization.id}
      `)
      // A relationship's evidence triggers update it while the organisation's cascade is
      // already removing its contact, which the contact foreign key refuses.
      await prisma.salesRelationship.deleteMany({ where: { team: { project: { organizationId: organization.id } } } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: user.id } })
    },
  }
}

/** One identity heard through an endpoint, with the stream and message that reached it. */
const hear = async (
  seed: Seed,
  team: Team,
  facts: SenderFacts,
  origin?: CommsContactJobOrigin,
) => {
  const endpoint = facts.provider === 'email' ? team.email
    : facts.provider === 'whatsapp' ? team.whatsapp : team.instagram
  const identity = await prisma.$transaction((tx) => resolveContactIdentity(tx, {
    id: endpoint.id, organizationId: seed.organizationId, teamId: team.id,
    externalAccountId: endpoint.externalAccountId,
  }, facts, new Date(), { embeddingModel: MODEL, origin }))
  assert.ok(identity, 'the facts carry a key')
  const conversation = await prisma.commsConversation.create({
    data: { organizationId: seed.organizationId, topic: 'Question' },
  })
  await prisma.commsStream.create({ data: {
    endpointId: endpoint.id, externalStreamId: randomUUID(), customerAddress: 'customer',
    identityId: identity.id, conversations: { create: { conversationId: conversation.id } },
  } })
  await prisma.commsMessage.create({ data: {
    conversationId: conversation.id, kind: 'inbound', body: BODY_SENTINEL, occurredAt: new Date(),
  } })
  return identity
}

let whatsappNumber = 420_700_000_000
const email = (label: string, address = `${randomUUID().slice(0, 8)}@example.test`): SenderFacts =>
  ({ provider: 'email', from: `"${label}" <${address}>` })
const whatsapp = (label: string): SenderFacts =>
  ({ provider: 'whatsapp', waId: String((whatsappNumber += 1)), profileName: label })

/** Run the organisation's due jobs of a topic until none remain, as the worker would. */
const drain = async (seed: Seed, topic: string, run: (payload: unknown) => Promise<void>) => {
  for (let round = 0; round < 10; round += 1) {
    const jobs = await prisma.$queryRaw<Array<{ id: string; payload: unknown }>>(Prisma.sql`
      UPDATE queue_jobs SET status = 'completed', completed_at = now()
      WHERE id IN (
        SELECT id FROM queue_jobs
        WHERE topic = ${topic} AND status = 'pending' AND enqueued_at <= now()
          AND payload->>'organizationId' = ${seed.organizationId}
      )
      RETURNING id, payload
    `)
    if (jobs.length === 0) return
    for (const job of jobs) await run(job.payload)
  }
}

const embedAll = (seed: Seed, extra: { ledgerSigningConfigured?: boolean } = {}) =>
  drain(seed, COMMS_CONTACT_NAME_EMBED_TOPIC, (payload) => executeCommsContactNameEmbedJob(
    { modelClient, prisma, ...extra }, CommsContactNameEmbedJobPayloadSchema.parse(payload)))

const judgeAll = (seed: Seed, deps: Parameters<typeof executeCommsContactJudgeJob>[0]) =>
  drain(seed, COMMS_CONTACT_JUDGE_TOPIC, (payload) =>
    executeCommsContactJudgeJob(deps, CommsContactJudgeJobPayloadSchema.parse(payload)))

const suggestionsIn = (teamId: string) => prisma.commsContactSuggestion.findMany({ where: { teamId } })

dbTest('exact names are structural evidence and never reach the model; near names do', async () => {
  const seed = await seedOrganization()
  const noCall = judgeHarness(() => { throw new Error('the model must not be asked') })
  try {
    for (const pair of fixture.pairs.filter((row) => row.path === 'exact')) {
      const team = await seed.addTeam()
      await hear(seed, team, email(pair.a))
      const b = await hear(seed, team, whatsapp(pair.b))
      await evaluateLocalContactEvidence(prisma, b.id)
      const rows = await suggestionsIn(team.id)
      assert.equal(rows.length, 1, `${pair.a} / ${pair.b} is one exact claim`)
      assert.deepEqual((rows[0]!.evidence as Array<{ kind: string }>).map((entry) => entry.kind), ['exact_name'])
      await embedAll(seed)
      await judgeAll(seed, noCall.deps())
    }
    assert.equal(noCall.calls.length, 0, 'the mock LLM recorded no call for any exact pair')

    // Diacritics are kept by the fold, so this pair is the model's, not equality's.
    const near = fixture.pairs.find((row) => row.a === 'Žofie Kučerová')!
    const team = await seed.addTeam()
    await hear(seed, team, email(near.a))
    const b = await hear(seed, team, whatsapp(near.b))
    assert.equal(await evaluateLocalContactEvidence(prisma, b.id), 0)
    assert.deepEqual(await suggestionsIn(team.id), [])

    // A label that is its own address names nobody: no key, nothing to embed.
    const ownKey = fixture.pairs.find((row) => row.aIsKey)!
    const keyTeam = await seed.addTeam()
    const identity = await hear(seed, keyTeam, email(ownKey.a, ownKey.a))
    const row = await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: identity.id } })
    assert.equal(row.nameKey, null)
    assert.equal(await prisma.commsContactNameEmbedding.count({ where: { identityId: identity.id } }), 0)
  } finally {
    await seed.cleanup()
  }
})

dbTest('the sender-name projection is claimed with its hash, rechecked, and claimed again on a new name', async () => {
  const seed = await seedOrganization()
  try {
    const team = await seed.addTeam()
    const identity = await hear(seed, team, email('Jana Nováková', 'jana@example.cz'))
    const claim = await prisma.commsContactNameEmbedding.findUniqueOrThrow({ where: { identityId: identity.id } })
    assert.equal(claim.status, 'pending')
    assert.equal(claim.embeddingModel, MODEL)
    const [job] = await prisma.$queryRaw<Array<{ payload: unknown }>>(Prisma.sql`
      SELECT payload FROM queue_jobs
      WHERE topic = ${COMMS_CONTACT_NAME_EMBED_TOPIC} AND payload->>'identityId' = ${identity.id}
    `)
    const payload = CommsContactNameEmbedJobPayloadSchema.parse(job!.payload)
    assert.equal(payload.contentHash, claim.contentHash)

    // A job whose hash no longer matches the label writes nothing.
    await executeCommsContactNameEmbedJob({ modelClient, prisma }, { ...payload, contentHash: 'f'.repeat(64) })
    assert.equal((await prisma.commsContactNameEmbedding.findUniqueOrThrow({
      where: { identityId: identity.id },
    })).status, 'pending')

    await embedAll(seed)
    const indexed = await prisma.commsContactNameEmbedding.findUniqueOrThrow({ where: { identityId: identity.id } })
    assert.equal(indexed.status, 'indexed')
    assert.equal(indexed.dims, EMBEDDING_DIMENSIONS)

    // A new name from the channel forms a new claim, with a new hash and vector.
    await prisma.$transaction((tx) => resolveContactIdentity(tx, {
      id: team.email.id, organizationId: seed.organizationId, teamId: team.id,
      externalAccountId: team.email.externalAccountId,
    }, email('Jana Dvořáková', 'jana@example.cz'), new Date(Date.now() + 1000), { embeddingModel: MODEL }))
    const renamed = await prisma.commsContactNameEmbedding.findUniqueOrThrow({ where: { identityId: identity.id } })
    assert.equal(renamed.status, 'pending')
    assert.notEqual(renamed.contentHash, indexed.contentHash)
    embedCalls.length = 0
    await embedAll(seed)
    assert.deepEqual(embedCalls.map((call) => call.texts), [['Jana Dvořáková']])
    assert.equal((await prisma.commsContactNameEmbedding.findUniqueOrThrow({
      where: { identityId: identity.id },
    })).status, 'indexed')
  } finally {
    await seed.cleanup()
  }
})

dbTest('the judge walks each fixture pair once: same makes a claim, not_same and unsure only a verdict', async () => {
  const seed = await seedOrganization()
  const pairs = fixture.pairs.filter((row) => row.path === 'judge')
  const scenarios = new Map<string, MockScenario>()
  const harness = judgeHarness((teamId) => scenarios.get(teamId)!)
  try {
    const seeded: Array<{ pair: FixturePair; team: Team; a: string; b: string }> = []
    for (const pair of pairs) {
      const team = await seed.addTeam()
      scenarios.set(team.id, verdictScenario(pair))
      const a = await hear(seed, team, email(pair.a))
      const b = await hear(seed, team, whatsapp(pair.b))
      seeded.push({ pair, team, a: a.id, b: b.id })
    }
    await embedAll(seed)
    await judgeAll(seed, harness.deps())
    assert.equal(harness.calls.length, pairs.length, 'each pair is asked exactly once across both identities')
    for (const { pair, team, a, b } of seeded) {
      const judgements = await prisma.operationReceipt.findMany({
        where: {
          scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CONTACT_JUDGEMENT,
          scopeId: { startsWith: `merge:${team.id}:` },
        },
      })
      assert.equal(judgements.length, 1, `${pair.a} / ${pair.b} has one verdict`)
      assert.equal(judgements[0]!.status, pair.verdict)
      const rows = await suggestionsIn(team.id)
      if (pair.verdict === 'same') {
        assert.equal(rows.length, 1)
        assert.deepEqual(rows[0]!.evidence, [{
          kind: 'model_judgement', judgementId: judgements[0]!.id, model: 'mock-judge', reason: pair.reason,
        }])
      } else {
        assert.deepEqual(rows, [], `${pair.verdict} writes no claim`)
      }
      for (const id of [a, b]) {
        const identity = await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id } })
        assert.ok(identity.judgedAt, 'the shortlist was walked')
      }
    }

    // A second job for either identity asks nothing.
    const first = seeded.find(({ pair }) => pair.verdict === 'not_same')!
    await prisma.commsContactIdentity.update({ where: { id: first.a }, data: { judgedAt: null } })
    await executeCommsContactJudgeJob(harness.deps(), {
      organizationId: seed.organizationId, teamId: first.team.id, identityId: first.a,
    })
    assert.equal(harness.calls.length, pairs.length, 'an answered pair is not asked again')

    // A changed name is a changed question.
    const b = await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: first.b } })
    await prisma.$transaction((tx) => resolveContactIdentity(tx, {
      id: first.team.whatsapp.id, organizationId: seed.organizationId, teamId: first.team.id,
      externalAccountId: first.team.whatsapp.externalAccountId,
    }, { provider: 'whatsapp', waId: b.senderKey, profileName: 'Jana Novakova' },
    new Date(Date.now() + 1000), { embeddingModel: MODEL }))
    await embedAll(seed)
    await judgeAll(seed, harness.deps())
    assert.equal(harness.calls.length, pairs.length + 1, 'the new input hash is asked once')
    assert.equal(await prisma.operationReceipt.count({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CONTACT_JUDGEMENT,
        scopeId: { startsWith: `merge:${first.team.id}:` },
      },
    }), 2)
  } finally {
    await seed.cleanup()
  }
})

dbTest('a pair with a suggestion row in any status is never sent to the judge', async () => {
  const seed = await seedOrganization()
  const same = fixture.pairs.find((row) => row.a === 'Honza Novák')!
  const harness = judgeHarness(() => verdictScenario(same))
  try {
    const team = await seed.addTeam()
    const a = await hear(seed, team, email(same.a))
    const b = await hear(seed, team, whatsapp(same.b))
    // The person already answered this pair: dismissed.
    const claim = await upsertContactSuggestion(prisma, {
      kind: 'merge', organizationId: seed.organizationId, teamId: team.id,
      contactId: a.contactId, otherContactId: b.contactId,
      evidence: [{ kind: 'crm_phone', identityId: b.id, authorityId: randomUUID(), providerRecordId: 'r-1' }],
    })
    await prisma.commsContactSuggestion.update({ where: { id: claim!.id }, data: { status: 'dismissed' } })
    await embedAll(seed)
    await judgeAll(seed, harness.deps())
    assert.equal(harness.calls.length, 0, 'the dismissed pair was not asked')
    assert.equal(await prisma.operationReceipt.count({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CONTACT_JUDGEMENT,
        scopeId: { startsWith: `merge:${team.id}:` },
      },
    }), 0)
    assert.equal((await prisma.commsContactSuggestion.findUniqueOrThrow({
      where: { pairKey: mergeSuggestionPairKey(team.id, a.contactId, b.contactId) },
    })).status, 'dismissed')
  } finally {
    await seed.cleanup()
  }
})

dbTest('the case-4 names: no structural row, one question for the pair, none once CRM evidence exists', async () => {
  const seed = await seedOrganization()
  const harness = judgeHarness(() => verdictScenario({ verdict: 'same', reason: 'Diacritics only.' }))
  try {
    const team = await seed.addTeam()
    await hear(seed, team, email('Jana Nováková', 'jana@example.cz'))
    const b = await hear(seed, team, whatsapp('Jana Novakova'))
    assert.equal(await evaluateLocalContactEvidence(prisma, b.id), 0)
    assert.deepEqual(await suggestionsIn(team.id), [], 'no structural row')
    await embedAll(seed)
    const judgeJobs = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
      SELECT count(*) AS count FROM queue_jobs
      WHERE topic = ${COMMS_CONTACT_JUDGE_TOPIC} AND payload->>'teamId' = ${team.id}
    `)
    assert.equal(Number(judgeJobs[0]!.count), 2, 'each identity walks its own shortlist')
    await judgeAll(seed, harness.deps())
    assert.equal(harness.calls.length, 1, 'the pair is asked once')

    const linked = await seed.addTeam()
    const la = await hear(seed, linked, email('Jana Nováková', 'jana@example.cz'))
    const lb = await hear(seed, linked, whatsapp('Jana Novakova'))
    await upsertContactSuggestion(prisma, {
      kind: 'merge', organizationId: seed.organizationId, teamId: linked.id,
      contactId: lb.contactId, otherContactId: la.contactId,
      evidence: [{ kind: 'crm_phone', identityId: lb.id, authorityId: randomUUID(), providerRecordId: 'hs-1' }],
    })
    await embedAll(seed)
    await judgeAll(seed, harness.deps())
    assert.equal(harness.calls.length, 1, 'no judge call for a pair that has a suggestion row')
  } finally {
    await seed.cleanup()
  }
})

dbTest('a team that judged many names this hour is asked at once, like any other', async () => {
  const seed = await seedOrganization()
  const same = fixture.pairs.find((row) => row.a === 'Ondřej Rafaj')!
  const harness = judgeHarness(() => verdictScenario(same))
  try {
    const busy = await seed.addTeam()
    const quiet = await seed.addTeam()
    // More judgements in the last hour than the former hourly team limit allowed.
    await prisma.operationReceipt.createMany({
      data: Array.from({ length: 250 }, (_, index) => {
        const judgedAt = new Date(Date.now() - 30 * 60 * 1000)
        return {
          scopeKind: OPERATION_RECEIPT_SCOPE.COMMS_CONTACT_JUDGEMENT,
          scopeId: `merge:${busy.id}:${index}`,
          operationKey: String(index),
          id: randomUUID(),
          organizationId: seed.organizationId,
          status: 'not_same',
          createdAt: judgedAt,
          payload: {
            teamId: busy.id,
            contactId: randomUUID(),
            otherContactId: randomUUID(),
            reason: 'seeded',
            model: 'seed',
            promptVersion: 'seed',
            judgedAt: judgedAt.toISOString(),
          },
        }
      }),
    })
    const a = await hear(seed, busy, email(same.a))
    await hear(seed, busy, whatsapp(same.b))
    await hear(seed, quiet, email(same.a))
    await hear(seed, quiet, whatsapp(same.b))
    await embedAll(seed)
    await judgeAll(seed, harness.deps())
    assert.deepEqual(new Set(harness.calls.map((call) => call.teamId)), new Set([busy.id, quiet.id]),
      'both teams were asked')
    const delayed = await prisma.$queryRaw<Array<{ key: string }>>(Prisma.sql`
      SELECT idempotency_key AS key FROM queue_jobs
      WHERE topic = ${COMMS_CONTACT_JUDGE_TOPIC} AND status = 'pending' AND payload->>'teamId' = ${busy.id}
    `)
    assert.deepEqual(delayed, [], 'nothing waits for the hour to pass')
    const busyIdentity = await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: a.id } })
    assert.ok(busyIdentity.judgedAt, 'the busy team\'s shortlist was walked')
  } finally {
    await seed.cleanup()
  }
})

dbTest('signing: no origin asks nothing; a viewer origin is carried, attributed and metered', async () => {
  const seed = await seedOrganization()
  const same = fixture.pairs.find((row) => row.a === 'KiloMayo Support')!
  const harness = judgeHarness(() => verdictScenario(same))
  try {
    const team = await seed.addTeam()
    const a = await hear(seed, team, email(same.a))
    await hear(seed, team, whatsapp(same.b))
    await embedAll(seed)
    await judgeAll(seed, harness.deps({ ledgerSigningConfigured: true }))
    assert.equal(harness.calls.length, 0, 'a signing deployment asks nothing without an origin')
    assert.equal((await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: a.id } })).judgedAt, null)

    const origin = { userId: seed.user.id, uoaIdentity: UOA }
    await executeCommsContactJudgeJob(harness.deps({ ledgerSigningConfigured: true }), {
      organizationId: seed.organizationId, teamId: team.id, identityId: a.id, origin,
    })
    assert.equal(harness.calls.length, 1)
    const [call] = harness.calls
    assert.equal(call!.context.actor.actorType, 'user')
    assert.equal(call!.context.actor.actorId, seed.user.id)
    assert.deepEqual(call!.context.actionContext.uoaIdentity, UOA)
    const [meter] = harness.metered
    assert.equal(meter!.attribution.systemComponent, 'comms-contact-judge')
    assert.equal(meter!.attribution.userId, seed.user.id)
    assert.deepEqual(meter!.attribution.uoaIdentity, UOA)
    assert.equal(meter!.attribution.actorType, 'user')
    assert.match(String(meter!.attribution.requestId), /^comms-contact-judge:[0-9a-f-]{36}$/)
    assert.equal(meter!.invocations.length, 1, 'the call is metered')

    const plain = await seed.addTeam()
    const pa = await hear(seed, plain, email(same.a))
    await hear(seed, plain, whatsapp(same.b))
    await embedAll(seed)
    await executeCommsContactJudgeJob(harness.deps(), {
      organizationId: seed.organizationId, teamId: plain.id, identityId: pa.id,
    })
    assert.equal(harness.metered.at(-1)!.attribution.actorType, 'system', 'a deployment that does not sign runs as system')
  } finally {
    await seed.cleanup()
  }
})

dbTest('the judge sees names, usernames, channel kinds and endpoint labels, never a body or a secret', async () => {
  const seed = await seedOrganization()
  const harness = judgeHarness(() => verdictScenario({ verdict: 'unsure', reason: 'Too little to tell.' }))
  try {
    for (const pair of fixture.pairs.filter((row) => row.path === 'judge')) {
      const team = await seed.addTeam()
      await hear(seed, team, email(pair.a))
      await hear(seed, team, whatsapp(pair.b))
    }
    // A label carrying a detected secret, on one side of a judged pair: the
    // whole identity is left out of that side.
    const secretTeam = await seed.addTeam()
    const named = await hear(seed, secretTeam, email('Jana Nováková'))
    await hear(seed, secretTeam, whatsapp('Jana Novotná'))
    const secret = await hear(seed, secretTeam, {
      provider: 'instagram', igsid: '17841400000000001', username: 'kilofan',
      profileName: 'Jana AKIAIOSFODNN7EXAMPLE',
    })
    await prisma.commsContactIdentity.update({ where: { id: secret.id }, data: { contactId: named.contactId } })
    await embedAll(seed)
    await judgeAll(seed, harness.deps())
    assert.ok(harness.calls.length > 0)
    for (const call of harness.calls) {
      assert.equal(call.messages.length, 2)
      assert.deepEqual(call.messages[0], { role: 'system', content: CONTACT_JUDGE_PROMPT })
      const content = String(call.messages[1]!.content)
      assert.ok(!content.includes('BODY-SENTINEL'), 'no message body reaches the judge')
      assert.ok(!content.includes('AKIAIOSFODNN7EXAMPLE'), 'a label with a detected secret is left out')
      const input = JSON.parse(content) as Record<string, Record<string, unknown>>
      assert.deepEqual(Object.keys(input), ['a', 'b'])
      for (const side of [input.a!, input.b!]) {
        assert.deepEqual(Object.keys(side), ['names', 'handles', 'providers', 'endpoints'])
      }
    }
    const secretCall = harness.calls.find((call) => call.teamId === secretTeam.id)
    assert.ok(secretCall, 'the pair with the secret-labelled identity was asked')
    const secretInput = JSON.parse(String(secretCall.messages[1]!.content)) as Record<string, { handles: string[] }>
    assert.deepEqual([...secretInput.a!.handles, ...secretInput.b!.handles], [],
      'its username and channel went with it')
  } finally {
    await seed.cleanup()
  }
})
