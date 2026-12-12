import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { parseAgentListingFindingDecisions } from '@nessie/db'
import { QueueRetryAfterError } from '@nessie/runtime'
import { parseStoredFindings, preparedTextDigest } from '@nessie/team-admin'

import { executeAgentStorePrepareJob } from '../src/control/agent-store-prepare.js'
import {
  dbTest,
  job,
  judgeAnswer,
  payloadOf,
  removeSeed,
  rewriteAnswer,
  scriptedModel,
  seedVersion,
  type Seed,
} from './agent-store-prepare-fixture.js'

/**
 * The prepare job when other writers move under it
 * (docs/plans/2026-10-05-agent-store/03-architecture.md → "The prepare job",
 * invariant 12): every write is a compare-and-set on what was read, under the
 * version's row, so a publisher's edit, a submission, or a second run of the
 * same job never leaves a finding about text the item no longer holds.
 */

const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

const itemsOf = (versionId: string) => prisma.agentListingItem.findMany({ where: { versionId }, orderBy: { position: 'asc' } })

const edit = (itemId: string, text: string) => prisma.agentListingItem.update({
  where: { id: itemId },
  data: { findings: [], preparedDigest: preparedTextDigest(text), preparedText: text, state: 'checking' },
})

dbTest('the compare-and-set: text edited while it was being checked keeps the edit, not findings about the old text', async () => {
  const seed = await seedVersion(prisma, {
    items: [{ kind: 'working_rules', preparedText: 'Escalate to ops@acme.example.', state: 'checking', title: 'rules' }],
    status: 'draft',
  })
  try {
    const rules = seed.items.find((item) => item.title === 'rules')!
    const model = scriptedModel(async (call) => {
      if (call.items.some((item) => item.kind === 'working_rules')) await edit(rules.id, 'Escalate to the team lead.')
      return judgeAnswer(call.items)
    })
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    const after = await prisma.agentListingItem.findUniqueOrThrow({ where: { id: rules.id } })
    assert.equal(after.preparedText, 'Escalate to the team lead.')
    assert.equal(after.state, 'checking', 'the edit\'s own job checks it')
    assert.deepEqual(parseStoredFindings(after.findings), [], 'no finding about the text it no longer holds')
    assert.equal((await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })).status, 'draft')
  } finally {
    await removeSeed(prisma, seed)
  }
})

const twinItems = [
  { kind: 'identity' as const, sourceText: '# Desk\nYou help Acme customers.', state: 'pending' as const, title: 'identity' },
  { kind: 'memory' as const, sourceText: 'Write to ops@acme.example after a refund.', state: 'pending' as const, title: 'memory' },
  { kind: 'checklist' as const, sourceText: '# Close\n\n## Export\nExport it.', state: 'pending' as const, title: 'checklist' },
]

const deterministic = (call: Parameters<Parameters<typeof scriptedModel>[0]>[0]) => (call.phase === 'rewrite'
  ? rewriteAnswer(call.items, (item) => item.text.replaceAll('Acme', 'the company'), 1)
  : judgeAnswer(call.items, (item) => (item.kind === 'identity'
    ? [{ confidence: 0.9, detector: 'private.described', quote: 'the company customers', rationale: 'Still the company.' }]
    : [])))

const rowsOf = async (seed: Seed) => {
  const version = await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })
  const items = await itemsOf(seed.versionId)
  return {
    items: items.map((item) => ({
      findings: parseStoredFindings(item.findings).map(({ id: _id, ...finding }) => finding),
      kind: item.kind,
      preparedText: item.preparedText,
      removed: item.removed,
      state: item.state,
    })),
    status: version.status,
  }
}

dbTest('two runs of the job over one version at once end in the rows one run leaves', async () => {
  const once = await seedVersion(prisma, { items: twinItems })
  const twice = await seedVersion(prisma, { items: twinItems })
  try {
    await executeAgentStorePrepareJob(scriptedModel(deterministic).deps(prisma), job(payloadOf(once)))

    const arrived = new Set<string>()
    let open: () => void = () => undefined
    const bothAtTheModel = new Promise<void>((resolve) => { open = resolve })
    const runner = (name: string) => scriptedModel(async (call) => {
      arrived.add(name)
      if (arrived.size === 2) open()
      await bothAtTheModel
      return deterministic(call)
    })
    const first = runner('first')
    const second = runner('second')
    await Promise.all([
      executeAgentStorePrepareJob(first.deps(prisma), job(payloadOf(twice))),
      executeAgentStorePrepareJob(second.deps(prisma), job(payloadOf(twice))),
    ])
    assert.equal(arrived.size, 2, 'both runs reached the model before either was answered')
    assert.deepEqual(await rowsOf(twice), await rowsOf(once))
    assert.equal((await rowsOf(once)).status, 'draft')
  } finally {
    await removeSeed(prisma, once)
    await removeSeed(prisma, twice)
  }
})

dbTest('a version in review, published or failed is not the job\'s: nothing is asked and nothing written', async () => {
  for (const status of ['in_review', 'published', 'failed', 'discarded'] as const) {
    const seed = await seedVersion(prisma, { items: [{ kind: 'memory', sourceText: 'x', state: 'pending' }], status })
    try {
      const model = scriptedModel((call) => judgeAnswer(call.items))
      await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
      assert.equal(model.calls.length, 0, status)
      assert.deepEqual((await itemsOf(seed.versionId)).map((item) => item.state), ['checking', 'pending'], status)
      assert.equal((await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })).reviewModel, null)
    } finally {
      await removeSeed(prisma, seed)
    }
  }
})

dbTest('an item of a version submitted mid-check is left as it was', async () => {
  const seed = await seedVersion(prisma, {
    items: [{ kind: 'memory', preparedText: 'Left out, still checking.', state: 'checking', title: 'excluded' }],
    status: 'draft',
  })
  try {
    const excluded = seed.items.find((item) => item.title === 'excluded')!
    await prisma.agentListingItem.update({ where: { id: excluded.id }, data: { included: false } })
    const model = scriptedModel(async (call) => {
      await prisma.agentListingVersion.update({ where: { id: seed.versionId }, data: { status: 'in_review' } })
      return judgeAnswer(call.items)
    })
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    assert.deepEqual((await itemsOf(seed.versionId)).map((item) => item.state), ['checking', 'checking'])
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('a draft is re-checked without changing its status, and decisions about older text go', async () => {
  const text = 'Thank the customer by name.'
  const seed = await seedVersion(prisma, { items: [{ kind: 'memory', preparedText: text, state: 'checking', title: 'm' }], status: 'draft' })
  try {
    const item = seed.items.find((row) => row.title === 'm')!
    await prisma.agentListingVersion.update({
      where: { id: seed.versionId },
      data: {
        findingDecisions: [
          { id: 'dec-stale', decidedByUserId: seed.userId, findingId: 'stale', itemDigest: preparedTextDigest('Thank Jana by name.'), itemId: item.id, decision: 'accepted', decidedAt: new Date().toISOString() },
          { id: 'dec-current', decidedByUserId: seed.userId, findingId: 'current', itemDigest: preparedTextDigest(text), itemId: item.id, decision: 'accepted', decidedAt: new Date().toISOString() },
        ],
      },
    })
    await executeAgentStorePrepareJob(scriptedModel((call) => judgeAnswer(call.items)).deps(prisma), job(payloadOf(seed)))
    const updatedVersion = await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })
    assert.equal(updatedVersion.status, 'draft')
    assert.deepEqual((await itemsOf(seed.versionId)).map((row) => row.state), ['checked', 'checked'])
    const decisions = parseAgentListingFindingDecisions(updatedVersion.findingDecisions).filter((d) => d.itemId === item.id)
    assert.deepEqual(decisions.map((decision) => decision.findingId), ['current'])
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('the last attempt of a failing job leaves what it held unprepared and fails a preparing version as internal', async () => {
  const seed = await seedVersion(prisma, { items: [] })
  try {
    const failing = scriptedModel((call) => judgeAnswer(call.items))
    const deps = failing.deps(prisma, { readOrganizationHostLabel: async () => { throw new Error('UOA unreachable') } })
    await assert.rejects(executeAgentStorePrepareJob(deps, job(payloadOf(seed), 1, 3)), /UOA unreachable/)
    assert.deepEqual((await itemsOf(seed.versionId)).map((item) => item.state), ['checking'], 'an attempt with more to come decides nothing')
    await assert.rejects(executeAgentStorePrepareJob(deps, job(payloadOf(seed), 3, 3)), /UOA unreachable/)
    assert.deepEqual((await itemsOf(seed.versionId)).map((item) => item.state), ['unprepared'])
    const version = await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })
    assert.deepEqual([version.status, version.failure], ['failed', 'internal'])
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('a drain stops the run without deciding anything and hands the job back', async () => {
  const seed = await seedVersion(prisma, { items: [{ kind: 'memory', sourceText: 'Lesson.', state: 'pending' }] })
  try {
    const controller = new AbortController()
    const model = scriptedModel((call) => {
      controller.abort()
      return rewriteAnswer(call.items, (item) => item.text)
    })
    await assert.rejects(
      executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)), { signal: controller.signal }),
      QueueRetryAfterError,
    )
    assert.deepEqual((await itemsOf(seed.versionId)).map((item) => item.state), ['checking', 'pending'])
    assert.equal((await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: seed.versionId } })).status, 'preparing')
  } finally {
    await removeSeed(prisma, seed)
  }
})

dbTest('rows the other side wrote wrongly are not prepared and are reported, never passed', async () => {
  const seed = await seedVersion(prisma, {
    items: [
      { kind: 'memory', sourceText: null, state: 'pending', title: 'no-original' },
      { kind: 'memory', preparedText: 'Checked text.', state: 'checking', title: 'bad-digest' },
    ],
  })
  try {
    const bad = seed.items.find((item) => item.title === 'bad-digest')!
    await prisma.agentListingItem.update({ where: { id: bad.id }, data: { preparedDigest: preparedTextDigest('Other text.') } })
    const model = scriptedModel((call) => judgeAnswer(call.items))
    await executeAgentStorePrepareJob(model.deps(prisma), job(payloadOf(seed)))
    const items = await itemsOf(seed.versionId)
    assert.deepEqual(items.map((item) => [item.title, item.state]).slice(1), [['no-original', 'unprepared'], ['bad-digest', 'unprepared']])
    assert.deepEqual(model.logged.map((event) => event.event).sort(), [
      'agent_store.prepare.digest_mismatch', 'agent_store.prepare.unrewritable_item',
    ])
  } finally {
    await removeSeed(prisma, seed)
  }
})
