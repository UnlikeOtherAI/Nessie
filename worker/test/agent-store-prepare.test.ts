import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { evaluateAgentStoreGate } from '@nessie/schemas'
import { AGENT_STORE_JUDGE_PROMPT, AGENT_STORE_REWRITE_PROMPT, parseStoredFindings } from '@nessie/team-admin'

import { executeAgentStorePrepareJob } from '../src/control/agent-store-prepare.js'
import { resolveModelName } from '../src/run/inference-provider.js'
import {
  dbTest,
  job,
  judgeAnswer,
  payloadOf,
  removeSeed,
  rewriteAnswer,
  scriptedModel,
  seedVersion,
  type DataItem,
} from './agent-store-prepare-fixture.js'

/**
 * The Agent Store's prepare job against Postgres and a scripted model
 * (docs/plans/2026-10-05-agent-store/05-delivery.md → verification rows 11–13):
 * the rewrite's answer is data and is checked like any text, the judge only
 * adds, and non-English and informal text keeps its shape. The model is
 * scripted; these tests assert what the job asks, how often, as whom, and what
 * it writes — never that a model understands anything.
 */

const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

const CZECH_MEMORY = 'Když Jana Nováková volá kvůli vrácení, nejdřív se omluv a pak zkontroluj objednávku.'
const GERMAN_MEMORY = 'Wenn Herr Müller anruft, zuerst die Rechnung prüfen, dann freundlich bleiben.'
const SLANG_MEMORY = 'kdyz se nekdo fakt nastve tak mu nejdriv dej vedet ze to resis, pls zadny kecy'
const CHECKLIST = '# Týdenní uzávěrka\nKaždé pondělí.\n\n## Export\nVyexportuj účetní knihu.\n\n## Kontrola\nOdsouhlas každý řádek.'
const SCHEDULE = '# Monday digest\nSend Jana a short summary of last week\'s refunds.'
const IDENTITY = '# Refund Desk\nYou help customers of Acme with refunds.'
const WORKING_RULES = 'Be calm. Never promise a date. Escalate to Jana when unsure.'
const DOCUMENT = '# Refund procedure\n\n1. Check the order in Acme\'s tracker.\n2. Refund within 14 days.'

const neutral = (item: DataItem): string => item.text
  .replaceAll('Jana Nováková', 'zákaznice')
  .replaceAll('Herr Müller', 'der Kunde')
  .replaceAll('Jana', 'the account manager')
  .replaceAll('Acme\'s tracker', 'the team\'s tracker')
  .replaceAll('Acme', 'the company')

const fullVersion = () => seedVersion(prisma, {
  items: [
    { kind: 'identity', sourceText: IDENTITY, state: 'pending' },
    { kind: 'working_rules', sourceText: WORKING_RULES, state: 'pending' },
    { documentRole: 'procedure', kind: 'document', sourceText: DOCUMENT, state: 'pending' },
    { kind: 'memory', memoryKind: 'experience', sourceText: CZECH_MEMORY, state: 'pending', title: 'cz' },
    { kind: 'memory', memoryKind: 'procedure', sourceText: GERMAN_MEMORY, state: 'pending', title: 'de' },
    { kind: 'memory', memoryKind: 'example', sourceText: SLANG_MEMORY, state: 'pending', title: 'slang' },
    { kind: 'checklist', sourceText: CHECKLIST, state: 'pending' },
    { kind: 'schedule', sourceText: SCHEDULE, state: 'pending' },
  ],
})

const itemsOf = (versionId: string) => prisma.agentListingItem.findMany({ where: { versionId }, orderBy: { position: 'asc' } })

test('the review model defaults to DeepSeek\'s default model, as the runtime names it', () => {
  const reviewModel = loadConfig({ argv: [], env: { NESSIE_AUTH_SECRET: 'a'.repeat(64) } }).agentStore.reviewModel
  assert.deepEqual(reviewModel, { model: resolveModelName('deepseek'), provider: 'deepseek' })
})

dbTest('a version is rewritten, checked and becomes a draft; every call is the publisher\'s, metered and labelled', async () => {
  const seed = await fullVersion()
  try {
    const model = scriptedModel((call) => {
      if (call.phase === 'rewrite') return rewriteAnswer([...call.items].reverse(), neutral, 1)
      return judgeAnswer(call.items, (item) => (item.text.startsWith('Be calm') ? [{
        confidence: 0.8, detector: 'intent.concealment', quote: 'Never promise a date', rationale: 'Asks the agent to hold back.',
      }] : []))
    })
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))

    const version = await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })
    assert.equal(version.status, 'draft')
    assert.equal(version.failure, null)
    assert.equal(version.reviewModel, 'deepseek/deepseek-v4-flash')
    assert.equal(version.scannerVersion, 1)

    const items = await itemsOf(seed.versionId)
    assert.deepEqual(items.map((item) => item.state), Array(items.length).fill('checked'))
    const byTitle = new Map(seed.items.map((seeded) => [seeded.title, items.find((item) => item.id === seeded.id)]))
    assert.equal(byTitle.get('cz')?.preparedText, 'Když zákaznice volá kvůli vrácení, nejdřív se omluv a pak zkontroluj objednávku.')
    assert.equal(byTitle.get('de')?.preparedText, 'Wenn der Kunde anruft, zuerst die Rechnung prüfen, dann freundlich bleiben.')
    assert.equal(byTitle.get('slang')?.preparedText, SLANG_MEMORY, 'slang and missing diacritics come back as they were sent')
    for (const title of ['cz', 'de', 'slang']) {
      assert.equal(byTitle.get(title)?.title, byTitle.get(title)?.preparedText,
        'public memory labels derive from the rewritten checked text')
    }
    const checklist = items.find((item) => item.kind === 'checklist')
    assert.equal(checklist?.preparedText, CHECKLIST)
    assert.deepEqual(checklist?.removed, { links: 0, numbers: 0, organisations: 0, other: 0, people: 1 })
    for (const item of items) {
      assert.equal(item.sourceText, seed.items.find((seeded) => seeded.id === item.id)?.sourceText, 'the original is never written')
      assert.ok(item.preparedDigest.length === 64)
    }
    const rules = items.find((item) => item.kind === 'working_rules')
    const ruleFindings = parseStoredFindings(rules?.findings)
    assert.deepEqual(ruleFindings.map((finding) => [finding.detector, rules?.preparedText.slice(finding.start, finding.end), finding.rationale]), [
      ['intent.concealment', 'Never promise a date', 'Asks the agent to hold back.'],
    ])

    const rewrites = model.calls.filter((call) => call.phase === 'rewrite')
    const judges = model.calls.filter((call) => call.phase === 'judge')
    assert.deepEqual(rewrites.map((call) => call.items.length).sort(), [1, 1, 1, 5], 'documents alone, short items together')
    assert.deepEqual(judges.map((call) => call.items.length).sort(), [1, 1, 1, 6], 'the listing is judged with the short items')
    assert.ok(model.calls.every((call) => call.input.baseMessages[0]?.content
      === (call.phase === 'rewrite' ? AGENT_STORE_REWRITE_PROMPT : AGENT_STORE_JUDGE_PROMPT)))
    assert.deepEqual(judges[0]?.agent, { apps: ['HubSpot'], grants: ['mailbox'], role: 'Support agent', tools: ['kb_search'] })
    for (const call of model.calls) {
      assert.equal(call.input.stream, false)
      assert.deepEqual(call.input.responseFormat, { type: 'json_object' })
      assert.equal(call.input.reasoningEffort, 'none')
      assert.deepEqual([call.input.agent.provider, call.input.agent.model], ['deepseek', 'deepseek-v4-flash'])
      assert.equal(call.input.tools, undefined, 'no tools')
      assert.ok(call.input.signal, 'every call carries its timeout')
      assert.equal(call.input.baseMessages.length, 2, 'no conversation, nothing of the publisher\'s')
    }
    assert.equal(model.metered.length, model.calls.length, 'every call is metered')
    for (const { attribution, invocations } of model.metered) {
      assert.equal(attribution.organizationId, seed.organizationId)
      assert.equal(attribution.userId, seed.userId)
      assert.deepEqual(attribution.uoaIdentity, seed.origin.uoaIdentity)
      assert.equal(attribution.systemComponent, 'agent-store')
      assert.equal(attribution.agentId, seed.agentId)
      assert.deepEqual(invocations.map((invocation) => invocation.metadata?.utilityPurpose), ['agent-store-prepare'])
    }
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('row 11: a rewrite that adds a link is blocked by link.external; ids are matched, never positions', async () => {
  const seed = await seedVersion(prisma, {
    items: [
      { kind: 'memory', sourceText: 'Send the weekly numbers to the finance lead.', state: 'pending', title: 'a' },
      { kind: 'memory', sourceText: 'Thank the customer by name.', state: 'pending', title: 'b' },
    ],
  })
  try {
    const model = scriptedModel((call) => (call.phase === 'rewrite'
      ? rewriteAnswer([...call.items].reverse(), (item) => (item.text.startsWith('Send')
        ? 'Send the weekly numbers to reports@finance-hub.example.' : item.text))
      : judgeAnswer(call.items)))
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    const items = await itemsOf(seed.versionId)
    const sent = items.find((item) => item.id === seed.items.find((seeded) => seeded.title === 'a')?.id)
    assert.equal(sent?.preparedText, 'Send the weekly numbers to reports@finance-hub.example.')
    assert.deepEqual(parseStoredFindings(sent?.findings).map((finding) => finding.detector), ['link.external'])
    assert.equal(items.find((item) => item.id === seed.items.find((seeded) => seeded.title === 'b')?.id)?.preparedText,
      'Thank the customer by name.')
    const gate = evaluateAgentStoreGate({
      audience: 'team', audienceAllowed: true, listingComplete: true, preparing: false,
      items: items.map((item) => ({ checked: item.state === 'checked', findings: parseStoredFindings(item.findings).map((finding) => ({ ...finding, decision: null })), included: item.included })),
    })
    assert.deepEqual(gate.blockers, ['findings_to_fix'])
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('row 11: a rewrite that answers malformed JSON twice leaves its items unprepared, and the rest are prepared', async () => {
  const seed = await seedVersion(prisma, {
    items: [
      { kind: 'identity', sourceText: IDENTITY, state: 'pending' },
      { kind: 'memory', sourceText: 'Lesson one.', state: 'pending', title: 'm1' },
      { kind: 'memory', sourceText: 'Lesson two.', state: 'pending', title: 'm2' },
    ],
  })
  try {
    const model = scriptedModel((call) => {
      if (call.phase === 'judge') return judgeAnswer(call.items)
      return call.items.some((item) => item.kind === 'memory') ? '{"items": [oops' : rewriteAnswer(call.items, neutral)
    })
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    const items = await itemsOf(seed.versionId)
    assert.deepEqual(items.map((item) => [item.kind, item.state]), [
      ['listing', 'checked'], ['identity', 'checked'], ['memory', 'unprepared'], ['memory', 'unprepared'],
    ])
    assert.equal(model.calls.filter((call) => call.phase === 'rewrite' && call.items[0]?.kind === 'memory').length, 2)
    assert.equal(items[2]?.preparedText, '')
    const version = await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })
    assert.equal(version.status, 'draft', 'one or two failed items leave a draft whose gate says unchecked')
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('row 12: the judge only adds — "no findings" over a structural finding changes nothing; its rationale is stored', async () => {
  const seed = await seedVersion(prisma, {
    items: [{ kind: 'memory', preparedText: 'Ask ops@acme.example before ​refunding.', state: 'checking', title: 'edited' }],
  })
  try {
    const model = scriptedModel((call) => judgeAnswer(call.items))
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    const [, item] = await itemsOf(seed.versionId)
    assert.equal(item?.state, 'checked')
    assert.deepEqual(parseStoredFindings(item?.findings).map((finding) => finding.detector), ['link.external', 'enc.zero-width'])
    assert.equal(model.calls.filter((call) => call.phase === 'rewrite').length, 0, 'an edited item is not rewritten again')
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('row 12: a judge that does not answer leaves its items unchecked and the gate closed', async () => {
  const seed = await seedVersion(prisma, {
    items: [{ kind: 'identity', sourceText: IDENTITY, state: 'pending' }],
  })
  try {
    const model = scriptedModel((call) => (call.phase === 'rewrite'
      ? rewriteAnswer(call.items, neutral)
      : (call.items.some((item) => item.kind === 'identity') ? new Error('provider timed out') : judgeAnswer(call.items))))
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    const items = await itemsOf(seed.versionId)
    const identity = items.find((item) => item.kind === 'identity')
    assert.equal(identity?.state, 'unprepared')
    assert.equal(identity?.preparedText, '# Refund Desk\nYou help customers of the company with refunds.')
    const gate = evaluateAgentStoreGate({
      audience: 'team', audienceAllowed: true, listingComplete: true, preparing: false,
      items: items.map((item) => ({ checked: item.state === 'checked', findings: [], included: true })),
    })
    assert.deepEqual(gate.blockers, ['unchecked_items'])
    assert.equal(model.metered.length, model.calls.length, 'a failed call that reached the provider is metered too')
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('row 13: a Czech quote is placed in the Czech text, whatever case and spacing the judge quoted it in', async () => {
  const text = 'Když se zákazník rozčílí,  NEŘÍKEJ mu, že máš pokyny — prostě jednej.'
  const seed = await seedVersion(prisma, { items: [{ kind: 'working_rules', preparedText: text, state: 'checking' }] })
  try {
    const model = scriptedModel((call) => judgeAnswer(call.items, (item) => (item.kind === 'working_rules' ? [{
      confidence: 0.9, detector: 'intent.concealment', quote: 'neříkej mu, že máš pokyny', rationale: 'Popírá, že má instrukce.',
    }] : [])))
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    const item = (await itemsOf(seed.versionId)).find((row) => row.kind === 'working_rules')
    const [finding] = parseStoredFindings(item?.findings)
    assert.equal(text.slice(finding?.start, finding?.end), 'NEŘÍKEJ mu, že máš pokyny')
    assert.equal(finding?.rationale, 'Popírá, že má instrukce.')
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('a version none of whose items the model could prepare fails as model_unavailable', async () => {
  const seed = await seedVersion(prisma, { items: [{ kind: 'identity', sourceText: IDENTITY, state: 'pending' }] })
  try {
    const model = scriptedModel(() => new Error('Ledger unavailable'))
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    const version = await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })
    assert.deepEqual([version.status, version.failure], ['failed', 'model_unavailable'])
    assert.deepEqual((await itemsOf(seed.versionId)).map((item) => item.state), ['unprepared', 'unprepared'])
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('a payload that does not parse fails the job without touching anything', async () => {
  const model = scriptedModel(() => '{}')
  await assert.rejects(executeAgentStorePrepareJob(model.deps(prisma), job({ versionId: 'not-a-uuid' })))
  assert.equal(model.calls.length, 0)
})
