import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { dispatchPlatformSkillTool } from './platform-skill-tools.js'
import { resolveAgentTools } from './tool-policy.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'

test('ordinary agents receive policy-aware instructional reads without extra management capabilities', () => {
  const enabled = new Set(['skills_list', 'skill_read'])
  const tools = resolveAgentTools(enabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'shared')
  assert.deepEqual([...tools.allowedIds].sort(), ['skill_read', 'skills_list'])
  const restricted = resolveAgentTools(enabled, BUILTIN_TOOL_DEFINITIONS, { skill_read: false }, null, 'shared')
  assert.deepEqual([...restricted.allowedIds], ['skills_list'])
  for (const id of enabled) {
    const definition = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === id)!
    assert.equal(definition.safe, true); assert.equal(definition.personalAssistantOnly, undefined)
  }
})

test('skill dispatch paginates summaries and stamps immutable public sources without a tenant audience restriction', async () => {
  const skillId = randomUUID(), releaseId = randomUUID(), pageId = randomUUID(), versionId = randomUUID()
  const body = '# Guide\nRead [detail](references/detail.md).\n' + 'x'.repeat(30_000)
  const sources = createConsumedSourceSink()
  let catalogueLimit = 0
  const row = { id: skillId, slug: 'example', publishedReleaseId: releaseId }
  const prisma = {
    platformSkill: { findMany: async (input: { take: number }) => { catalogueLimit = input.take; return [row] },
      findUnique: async () => row },
    platformSkillRelease: { findFirst: async () => ({ id: releaseId, skillId, name: 'Example', category: 'Browser',
      description: 'When to use it', documents: { 'SKILL.md': { pageId, versionId } } }) },
    platformSkillPage: { findFirst: async () => ({ id: pageId }) },
    platformSkillVersion: { findFirst: async () => ({ id: versionId, versionNumber: 1, body }) },
    $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(prisma),
  } as unknown as PrismaClient
  const context = { prisma, consumedSources: sources } as BuiltinToolRuntimeContext
  const catalogue = await dispatchPlatformSkillTool('skills_list', {}, context, 'catalogue')!
  assert.equal(catalogueLimit, 11)
  assert.doesNotMatch(catalogue.output, /# Guide|references\/detail/)
  const read = await dispatchPlatformSkillTool('skill_read', { skillId, limit: 100 }, context, 'read')!
  assert.equal(read.success, true)
  const result = JSON.parse(read.output)
  assert.equal(result.body.length, 100); assert.equal(result.nextOffset, 100)
  assert.deepEqual(result.references, ['references/detail.md'])
  assert.deepEqual(sources.list(), [])
  assert.deepEqual(sources.admittedVersions!(), [{ kind: 'platform_skill_version', id: versionId,
    version: releaseId, hash: createHash('sha256').update(body).digest('hex') }])
  const denied = await dispatchPlatformSkillTool('skill_read', { skillId, path: '../tenant.md' }, context, 'read')!
  assert.equal(denied.success, false)
  const tooMany = await dispatchPlatformSkillTool('skills_list', { limit: 50 }, context, 'catalogue')!
  assert.equal(tooMany.success, false)
  assert.equal(dispatchPlatformSkillTool('skill_write', {}, context, 'write'), null)
})
