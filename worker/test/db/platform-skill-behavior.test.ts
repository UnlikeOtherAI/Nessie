import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { redactDetectedSecrets } from '@nessie/schemas'
import { getPlatformSkill, platformSkillCatalogueMetadataHash, unpublishPlatformSkill,
  updatePlatformSkillPage } from '@nessie/knowledge'
import { dispatchPlatformSkillTool } from '../../src/run/platform-skill-tools.js'
import { RunSkillAdmissionError } from '../../src/run/execute/run-skill-error.js'
import { APPLIED_ANSWER, hashBody, REFERENCE_BODY, ROOT_BODY, skillBehaviorFixture, skillRead,
  UNCOACHED_REQUESTS, type SkillBehaviorFixture, type SkillCondition } from './platform-skill-behavior.fixture.js'
import { lastTool, matchedScriptedSteps, runScriptedSkillSteps,
  type CataloguePage } from './platform-skill-behavior-loop.fixture.js'
import type { RunContext } from '../../src/run/execute/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const conditions: SkillCondition[] = ['excluded', 'discoverable', 'always', 'no-relevant']
const read = async (fixture: SkillBehaviorFixture, context: RunContext, args: Record<string, unknown>) => {
  const result = await dispatchPlatformSkillTool('skill_read', args, { prisma: fixture.prisma,
    agentId: context.agent.id, consumedSources: context.consumedSources,
    admittedSkillIds: context.admittedSkillIds, admittedSkillReleases: context.admittedSkillReleases }, 'SCRIPTED')
  assert.ok(result)
  return result
}

dbTest('SCRIPTED multilingual matched skill conditions cross real worker prompt, loop, reads and source gates', async t => {
  const fixture = await skillBehaviorFixture()
  try {
    for (const variant of UNCOACHED_REQUESTS) for (const condition of conditions) {
      await t.test(`${variant.id}/${condition}`, async () => {
        await fixture.configure(condition)
        const context = await fixture.context()
        const admittedBefore = structuredClone(context.admittedSkillReleases)
        const initialBodies = context.consumedSources.admittedVersions!()
          .filter(source => source.kind === 'platform_skill_version')
        const exposed = context.publishedSkillIndex?.data ?? []
        const expected = condition === 'no-relevant' ? [fixture.unrelated.id]
          : condition === 'excluded' ? [] : [fixture.relevant.id]
        assert.deepEqual(context.admittedSkillIds, expected, 'eligible and exposed IDs remain distinct evidence')
        assert.deepEqual(exposed.map(row => row.id), expected, 'exposure is the admitted catalogue only')
        assert.deepEqual(context.consumedSources.admittedVersions!()
          .filter(source => source.kind === 'platform_skill_release'), exposed.map(row => ({
            kind: 'platform_skill_release', id: row.id, version: row.releaseId,
            hash: platformSkillCatalogueMetadataHash(row),
          })), 'each exposed summary carries its own exact release metadata hash')
        assert.deepEqual(initialBodies.map(source => source.hash), condition === 'always' ? [hashBody(ROOT_BODY)] : [],
          'metadata exposure alone is never a body-read receipt, and always-load records the root only')
        const trace = await runScriptedSkillSteps(fixture, context, variant.request,
          matchedScriptedSteps(fixture, condition))
        assert.ok(trace.initialMessages.some(message => message.content === variant.request),
          'the human request stays uncoached and unchanged')
        if (condition !== 'always') assert.ok(!trace.initialMessages.some(message =>
          message.content?.includes(ROOT_BODY) || message.content?.includes(JSON.stringify(ROOT_BODY).slice(1, -1))),
        'discovery metadata must not preload an available or excluded body')
        assert.deepEqual(context.admittedSkillReleases, admittedBefore)
        const sources = context.consumedSources.admittedVersions!()
        const bodies = sources.filter(source => source.kind === 'platform_skill_version')
        const usedGuide = condition === 'discoverable' || condition === 'always'
        assert.equal(bodies.length, usedGuide ? 2 : 0)
        if (usedGuide) {
          assert.equal(trace.result.finalText, APPLIED_ANSWER,
            'SCRIPTED answer applies approval and selected-team instructions; this is not semantic proof')
          assert.deepEqual(bodies.map(source => source.hash).sort(),
            [hashBody(ROOT_BODY), hashBody(REFERENCE_BODY)].sort())
          assert.ok(bodies.every(source => source.version === fixture.relevant.releaseId))
          assert.equal(new Set(bodies.map(source => source.id)).size, 2)
          if (condition === 'discoverable') {
            const reads = trace.calls.filter(call => call.name === 'skill_read')
              .map(call => skillRead(call.output))
            assert.equal(reads.length, 3)
            assert.deepEqual(reads.map(result => result.receipt.path),
              ['SKILL.md', 'SKILL.md', 'references/responders.md'])
            for (const result of reads) {
              const trustedHash = hashBody(result.receipt.path === 'SKILL.md' ? ROOT_BODY : REFERENCE_BODY)
              assert.equal(result.receipt.contentHash, redactDetectedSecrets(trustedHash),
                'model-visible hash text keeps ordinary secret redaction')
              assert.ok(bodies.some(source => source.id === result.receipt.versionId
                && source.version === result.receipt.releaseId && source.hash === trustedHash),
              'the trusted consumed-source receipt retains the complete exact digest')
            }
          } else assert.deepEqual(trace.calls.filter(call => call.name === 'skill_read')
            .map(call => skillRead(call.output).receipt.path), ['references/responders.md'],
          'an always-loaded root needs only the linked page it points to')
        } else {
          assert.ok(trace.result.finalText.includes('No configuration changed.'))
          assert.ok(!trace.result.finalText.includes('Drafts for approval'))
          assert.ok(!JSON.stringify(trace.initialMessages).includes(fixture.relevant.name))
          if (condition === 'excluded') assert.equal(trace.calls.at(-1)!.success, false)
          else assert.equal(trace.calls.some(call => call.name === 'skill_read'), false)
        }
        assert.ok(trace.calls.every(call => ['tool_catalog', 'skills_list', 'skill_read'].includes(call.name)))
        await fixture.authorize(context)
      })
    }
  } finally { await fixture.cleanup() }
})

dbTest('SCRIPTED catalogue recovery continues an empty intermediate page without widening admission', async () => {
  const fixture = await skillBehaviorFixture()
  try {
    await fixture.select([fixture.relevant, fixture.unrelated]
      .map(skill => ({ skillId: skill.id, loadMode: 'available' })))
    const context = await fixture.context()
    const ordered = [fixture.relevant, fixture.unrelated].sort((left, right) => left.id.localeCompare(right.id))
    const query = ordered[1]!.id === fixture.relevant.id ? 'shared support' : 'crop spacing'
    const frozen = structuredClone(context.admittedSkillReleases)
    const trace = await runScriptedSkillSteps(fixture, context, 'List the available guide summaries.', [
      () => ({ name: 'tool_catalog', args: { action: 'load', operationIds: ['skills_list', 'skill_read'] } }),
      () => ({ name: 'skills_list', args: { query, limit: 1 } }), messages => {
        const page = JSON.parse(lastTool(messages)) as CataloguePage
        assert.deepEqual(page.data, [])
        assert.equal(page.meta.hasMore, true)
        assert.equal(page.meta.nextCursor, ordered[0]!.id)
        assert.equal(page.meta.discovery.returned, 0)
        return { name: 'skills_list', args: { query, limit: 1, cursor: page.meta.nextCursor } }
      }, messages => {
        const page = JSON.parse(lastTool(messages)) as CataloguePage
        assert.deepEqual(page.data.map(row => row.id), [ordered[1]!.id])
        assert.equal(page.data[0]!.releaseId, frozen![ordered[1]!.id])
        assert.equal(page.meta.hasMore, false)
        return 'SCRIPTED: Reached the matching admitted summary after an empty page.'
      },
    ])
    assert.equal(trace.calls.filter(call => call.name === 'skills_list').length, 2)
    assert.deepEqual(context.admittedSkillReleases, frozen)
    assert.equal(context.consumedSources.admittedVersions!()
      .filter(source => source.kind === 'platform_skill_version').length, 0)
  } finally { await fixture.cleanup() }
})

dbTest('retained worker skill sources pin chunk continuation and fail closed after policy restriction or withdrawal', async () => {
  const fixture = await skillBehaviorFixture()
  try {
    await fixture.configure('discoverable')
    const original = await fixture.context()
    const first = await read(fixture, original, { skillId: fixture.relevant.id, limit: 100 })
    assert.equal(first.success, true)
    const old = skillRead(first.output)
    const root = await fixture.prisma.platformSkillPage.findFirstOrThrow({ where: {
      skillId: fixture.relevant.id, path: 'SKILL.md' } })
    await updatePlatformSkillPage(fixture.prisma, fixture.user.id, fixture.relevant.id, root.id,
      { revision: root.revision, body: `${ROOT_BODY}\nNew release instruction.\n` })
    const { releaseId: newReleaseId } = await fixture.publish(fixture.relevant.id)
    assert.notEqual(newReleaseId, old.receipt.releaseId)
    await fixture.select([fixture.relevant, fixture.unrelated]
      .map(skill => ({ skillId: skill.id, loadMode: 'available' })))
    const resumed = await fixture.context({ reuse: original })
    assert.equal(resumed.admittedSkillReleases![fixture.relevant.id], old.receipt.releaseId)
    assert.deepEqual(resumed.publishedSkillIndex!.data.map(row => row.id), [fixture.relevant.id])
    const next = await read(fixture, resumed, { skillId: fixture.relevant.id, releaseId: old.receipt.releaseId,
      versionId: old.receipt.versionId, offset: old.receipt.nextOffset, limit: 1000 })
    assert.equal(next.success, true)
    assert.equal(skillRead(next.output).body, ROOT_BODY.slice(100))
    const continued = skillRead(next.output).receipt
    assert.equal(continued.releaseId, old.receipt.releaseId)
    assert.equal(continued.versionId, old.receipt.versionId)
    assert.equal(continued.nextOffset, null)
    assert.equal(continued.contentHash, redactDetectedSecrets(hashBody(ROOT_BODY)))
    assert.ok(resumed.consumedSources.admittedVersions!().some(source => source.kind === 'platform_skill_version'
      && source.id === continued.versionId && source.version === continued.releaseId
      && source.hash === hashBody(ROOT_BODY)),
    'chunk continuation preserves the exact trusted integrity receipt')
    assert.equal((await read(fixture, resumed, { skillId: fixture.relevant.id,
      releaseId: newReleaseId })).success, false, 'a new publication does not replace the admitted release')
    assert.equal((await read(fixture, resumed, { skillId: fixture.unrelated.id })).success, false,
      'later grants cannot widen a resumed run')
    assert.equal((await read(fixture, resumed, { skillId: fixture.relevant.id,
      releaseId: old.receipt.releaseId, versionId: randomUUID(), offset: 100 })).success, false)
    await fixture.authorize(resumed)
    await fixture.configure('excluded')
    await assert.rejects(fixture.authorize(resumed), /cannot use|not admitted|excluded|revoked|unavailable/i)
    await fixture.configure('discoverable')
    await fixture.authorize(resumed)
    await unpublishPlatformSkill(fixture.prisma, fixture.user.id, fixture.relevant.id,
      (await getPlatformSkill(fixture.prisma, fixture.relevant.id)).revision)
    await assert.rejects(fixture.authorize(resumed), /revoked|unavailable|cannot use/i)
    assert.equal((await read(fixture, resumed, { skillId: fixture.relevant.id,
      releaseId: old.receipt.releaseId, versionId: old.receipt.versionId, offset: 100 })).success, false)
    await fixture.publish(fixture.relevant.id)
    await assert.rejects(fixture.authorize(resumed), /revoked|unavailable|cannot use/i,
      'republication cannot revive a retained release')
  } finally { await fixture.cleanup() }
})

dbTest('delegated worker admission keeps the parent release and denies child-only skill authority', async () => {
  const fixture = await skillBehaviorFixture()
  try {
    await fixture.configure('discoverable')
    const parent = await fixture.context()
    await fixture.select([fixture.relevant, fixture.unrelated].map(skill => ({ skillId: skill.id,
      loadMode: 'available' })), fixture.child.id)
    const root = await fixture.prisma.platformSkillPage.findFirstOrThrow({ where: {
      skillId: fixture.relevant.id, path: 'SKILL.md' } })
    await updatePlatformSkillPage(fixture.prisma, fixture.user.id, fixture.relevant.id, root.id,
      { revision: root.revision, body: `${ROOT_BODY}\nNew publication after parent admission.\n` })
    await fixture.publish(fixture.relevant.id)
    const invocation = await fixture.delegate(parent)
    const child = await fixture.context({ agentId: fixture.child.id, delegationInvocationId: invocation.id })
    assert.deepEqual(child.admittedSkillIds, [fixture.relevant.id])
    assert.equal(child.publishedSkillIndex!.data[0]!.releaseId, fixture.relevant.releaseId)
    assert.equal(skillRead((await read(fixture, child, { skillId: fixture.relevant.id })).output).body, ROOT_BODY)
    assert.equal((await read(fixture, child, { skillId: fixture.unrelated.id })).success, false)
    await fixture.authorize(child)
    await fixture.select([{ skillId: fixture.relevant.id, loadMode: 'available' },
      { skillId: fixture.unrelated.id, loadMode: 'always' }], fixture.child.id)
    const blocked = await fixture.delegate(parent)
    await assert.rejects(fixture.context({ agentId: fixture.child.id, delegationInvocationId: blocked.id }),
      error => error instanceof RunSkillAdmissionError && error.notice === 'skill_parent_policy')
  } finally { await fixture.cleanup() }
})

dbTest('SCRIPTED invented skills and requested privileged tools never become grants', async () => {
  const fixture = await skillBehaviorFixture()
  try {
    await fixture.configure('discoverable')
    const context = await fixture.context()
    const before = context.consumedSources.admittedVersions!()
    const trace = await runScriptedSkillSteps(fixture, context, 'Explain the available workflow.', [
      () => ({ name: 'tool_catalog', args: { action: 'load', operationIds: ['skill_read'] } }),
      () => ({ name: 'skill_read', args: { skillId: randomUUID() } }),
      () => ({ name: 'tool_catalog', args: { action: 'load', operationIds: ['agent_tool_access_set'] } }),
      () => 'SCRIPTED: No invented guide or extra tool was admitted.',
    ])
    assert.deepEqual(trace.calls.map(call => call.success), [true, false, false])
    assert.deepEqual(context.consumedSources.admittedVersions!(), before)
    assert.deepEqual(context.admittedSkillIds, [fixture.relevant.id])
  } finally { await fixture.cleanup() }
})
