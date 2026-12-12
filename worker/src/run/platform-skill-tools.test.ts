import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS, BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { platformSkillCatalogueMetadataHash } from '@nessie/knowledge'
import { dispatchPlatformSkillTool } from './platform-skill-tools.js'
import { resolveAgentTools } from './tool-policy.js'
import { createRunToolCatalog } from './tool-catalog-adapter.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'

test('ordinary agents receive policy-aware instructional reads without extra management capabilities', () => {
  const scheduling = [...ALWAYS_AVAILABLE_SCHEDULING_TOOL_IDS].sort()
  const enabled = new Set(['skills_list', 'skill_read'])
  const tools = resolveAgentTools(enabled, BUILTIN_TOOL_DEFINITIONS, null, null, 'shared')
  assert.deepEqual([...tools.allowedIds].sort(),
    [...scheduling, 'skill_read', 'skills_list', 'system_tool_feedback'].sort())
  const restricted = resolveAgentTools(enabled, BUILTIN_TOOL_DEFINITIONS, { skill_read: false }, null, 'shared')
  assert.deepEqual([...restricted.allowedIds].sort(), [...scheduling, 'skills_list', 'system_tool_feedback'].sort())
  const catalogueFor = (allowed: Set<string>) => createRunToolCatalog({
    builtins: BUILTIN_TOOL_DEFINITIONS.filter((tool) => allowed.has(tool.id)),
    mcpToolset: { entries: [] } as never, executorDescriptors: [], capabilityIds: new Set(['knowledge']),
  })
  const catalogue = catalogueFor(tools.allowedIds)
  assert.deepEqual(catalogue.snapshot().descriptors.map((tool) => tool.toolName), ['tool_catalog'])
  const page = JSON.parse(catalogue.execute({ action: 'open', capabilityId: 'knowledge' }).output)
  for (const id of enabled) assert.ok(page.operations.some((operation: { id: string }) => operation.id === id))
  assert.equal(catalogue.execute({ action: 'load', operationIds: [...enabled] }).success, true)
  assert.deepEqual(catalogue.snapshot().activeIds, ['skill_read', 'skills_list'])
  const deniedCatalogue = catalogueFor(restricted.allowedIds)
  assert.equal(deniedCatalogue.hasOperation('skill_read'), false)
  assert.equal(deniedCatalogue.execute({ action: 'load', operationIds: ['skill_read'] }).success, false)
  for (const id of enabled) {
    const definition = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === id)!
    assert.equal(definition.safe, true); assert.equal(definition.personalAssistantOnly, undefined)
  }
})

test('skill dispatch paginates summaries and stamps immutable public sources without a tenant audience restriction', async () => {
  const skillId = randomUUID(), releaseId = randomUUID(), pageId = randomUUID(), versionId = randomUUID()
  const body = '# Guide\nRead [detail](references/detail.md).\n' + '\\"\n'.repeat(10_000)
  const sources = createConsumedSourceSink()
  let catalogueLimit = 0
  const row = { id: skillId, slug: 'example', publishedReleaseId: releaseId, categoryId: randomUUID(), defaultLoadMode: null }
  const prisma = {
    platformSkill: { findMany: async (input: { take: number; where: unknown }) => {
      if ('defaultLoadMode' in (input.where as object)) return []
      assert.equal((input.where as { publishedReleaseId: { not: null } }).publishedReleaseId.not, null)
      catalogueLimit = input.take; return [row]
    }, findUnique: async (input: { where: unknown }) => {
      assert.deepEqual(input.where, { id: skillId }); return row
    } },
    platformSkillRelease: { findFirst: async (input: { where: unknown }) => {
      assert.deepEqual(input.where, { id: releaseId, skillId, revokedAt: null })
      return { id: releaseId, skillId, name: 'Example', category: 'Browser',
        description: 'When to use it', source: { repository: 'https://github.com/UnlikeOtherAI/nessie-skills',
          commit: 'a'.repeat(40), paths: ['SKILL.md'], authors: ['Nessie'], license: 'MIT', notices: [], changes: '' },
        documents: { 'SKILL.md': { pageId, versionId } } }
    } },
    platformSkillPage: { findFirst: async (input: { where: unknown }) => {
      assert.deepEqual(input.where, { id: pageId, skillId, kind: 'document', status: { not: 'archived' } })
      return { id: pageId }
    } },
    platformSkillVersion: { findFirst: async (input: { where: unknown }) => {
      assert.deepEqual(input.where, { id: versionId, pageId }); return { id: versionId, versionNumber: 1, body }
    } },
    agent: { findUnique: async () => ({ skillPolicy: null }) },
    agentSkillSelection: { findMany: async () => [], findUnique: async () => null },
    $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(prisma),
  } as unknown as PrismaClient
  const context = { prisma, agentId: randomUUID(), consumedSources: sources,
    admittedSkillIds: [skillId] }
  const catalogue = await dispatchPlatformSkillTool('skills_list', {}, context, 'catalogue')!
  const metadata = JSON.parse(catalogue.output).data[0]
  assert.equal(catalogueLimit, 11)
  assert.doesNotMatch(catalogue.output, /# Guide|references\/detail/)
  assert.doesNotMatch(catalogue.output, /repository|authors|notices/)
  const read = await dispatchPlatformSkillTool('skill_read', { skillId, limit: 100 }, context, 'read')!
  assert.equal(read.success, true)
  const headerEnd = read.output.indexOf('\n\n')
  const result = JSON.parse(read.output.slice(0, headerEnd))
  assert.equal(read.output.slice(headerEnd + 2).length, 100); assert.equal(result.nextOffset, 100)
  assert.deepEqual(result.references, ['references/detail.md'])
  assert.equal('source' in result, false)
  assert.deepEqual(sources.list(), [])
  assert.deepEqual(sources.admittedVersions!(), [{ kind: 'platform_skill_release', id: skillId,
    version: releaseId, hash: platformSkillCatalogueMetadataHash(metadata) },
  { kind: 'platform_skill_version', id: versionId,
    version: releaseId, hash: createHash('sha256').update(body).digest('hex') }])
  const fullWindow = await dispatchPlatformSkillTool('skill_read', { skillId, limit: 20_000 }, context, 'read')!
  assert.equal(fullWindow.success, true); assert.ok(fullWindow.output.length < 32_000)
  const fullHeaderEnd = fullWindow.output.indexOf('\n\n')
  assert.equal(JSON.parse(fullWindow.output.slice(0, fullHeaderEnd)).nextOffset, 20_000)
  assert.equal(fullWindow.output.slice(fullHeaderEnd + 2), body.slice(0, 20_000))
  const denied = await dispatchPlatformSkillTool('skill_read', { skillId, path: '../tenant.md' }, context, 'read')!
  assert.equal(denied.success, false)
  const tooMany = await dispatchPlatformSkillTool('skills_list', { limit: 50 }, context, 'catalogue')!
  assert.equal(tooMany.success, false)
  assert.equal(dispatchPlatformSkillTool('skill_write', {}, context, 'write'), null)
})

test('catalogue byte budget resumes after the last returned skill without skipping fetched rows', async () => {
  const rows = Array.from({ length: 21 }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, slug: `skill-${index}`,
    publishedReleaseId: randomUUID(),
  }))
  const prisma = {
    agent: { findUnique: async () => ({ skillPolicy: null }) },
    agentSkillSelection: { findMany: async () => [] },
    platformSkill: { findMany: async (input: { take: number;
      where: { id?: { gt: string }; defaultLoadMode?: unknown } }) => input.where.defaultLoadMode ? []
      : rows.filter((row) => !input.where.id || row.id > input.where.id.gt).slice(0, input.take) },
    platformSkillRelease: { findFirst: async (input: { where: { id: string; skillId: string; revokedAt: null } }) => {
      const row = rows.find((candidate) => candidate.id === input.where.skillId
        && candidate.publishedReleaseId === input.where.id)
      assert.equal(input.where.revokedAt, null)
      return row && { id: row.publishedReleaseId, name: row.slug, category: 'Browser', description: '\u0000'.repeat(600) }
    } },
  } as unknown as PrismaClient
  const context = { prisma, agentId: randomUUID() }
  const seen: string[] = []
  let cursor: string | undefined
  do {
    const result = await dispatchPlatformSkillTool('skills_list', { limit: 20, cursor }, context, 'catalogue')!
    assert.equal(result.success, true); assert.ok(result.output.length <= 28_000)
    const page = JSON.parse(result.output) as { data: { id: string }[]; meta: { hasMore: boolean; nextCursor: string } }
    seen.push(...page.data.map((row) => row.id))
    if (page.meta.hasMore) assert.equal(page.meta.nextCursor, page.data.at(-1)!.id)
    cursor = page.meta.hasMore ? page.meta.nextCursor : undefined
  } while (cursor)
  assert.deepEqual(seen, rows.map((row) => row.id))
})
