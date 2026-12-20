import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { isTicketAudienceLineage } from '@nessie/mcp-manage'
import { buildPromptCacheKey, type DisclosureViewer } from '@nessie/runtime'

import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import {
  FINANCE_DOCS_HEADER,
  FINANCE_SKILL_SLUGS,
  formatFinanceDocsBlock,
  hasExplicitFinanceSkillAssignment,
  hasFinanceSkill,
  hasFinanceToolIds,
  loadFinanceDocs,
  loadRunFinanceDocsContext,
  loadSessionFinanceDocsContext,
  shouldAutoLoadFinanceDocs,
} from './execute/finance-docs.js'
import { buildModelPrompt } from './execute/prompt.js'
import type { RunContext } from './execute/types.js'

type MockRow = {
  id: string
  project: { channelRoot: boolean }
  projectId: string
  publishedVersion: {
    basisScopes: Array<{ scopeId: string; scopeType: string }>
    body: string | null
    disclosureSources: Array<{ sourceAuthorUserId: string | null; sourceChannelId: string }>
    id: string
    sourceContentHash: string | null
    versionNumber: number
  } | null
  space: { id: string; name: string; projectId: string; teamId: string | null; visibility: string }
  title: string
  updatedAt: Date
  visibility: string
}

const makeRow = (overrides: Partial<MockRow> & {
  basisScopes?: Array<{ scopeId: string; scopeType: string }>
  body?: string | null
  disclosureSources?: Array<{ sourceAuthorUserId: string | null; sourceChannelId: string }>
  sourceContentHash?: string | null
  spaceName?: string
  spaceVisibility?: string
  teamId?: string | null
  versionId?: string
  versionNumber?: number
}): MockRow => {
  const projectId = overrides.projectId ?? randomUUID()
  const versionId = overrides.versionId ?? randomUUID()
  return {
    id: overrides.id ?? randomUUID(),
    project: overrides.project ?? { channelRoot: false },
    projectId,
    publishedVersion: overrides.publishedVersion === null ? null : (overrides.publishedVersion ?? {
      basisScopes: overrides.basisScopes ?? [],
      body: overrides.body === undefined ? 'Default finance policy.' : overrides.body,
      disclosureSources: overrides.disclosureSources ?? [],
      id: versionId,
      sourceContentHash: overrides.sourceContentHash ?? null,
      versionNumber: overrides.versionNumber ?? 1,
    }),
    space: overrides.space ?? {
      id: randomUUID(),
      name: overrides.spaceName ?? 'Finance Space',
      projectId,
      teamId: overrides.teamId === undefined ? 'team-a' : overrides.teamId,
      visibility: overrides.spaceVisibility ?? 'project',
    },
    title: overrides.title ?? 'finance.md',
    updatedAt: overrides.updatedAt ?? new Date('2026-12-01T10:00:00Z'),
    visibility: overrides.visibility ?? (overrides.spaceVisibility ?? 'project'),
  }
}

const makeMockPrisma = (input: {
  findFirstSkill?: unknown
  projectRows?: MockRow[]
  teamRows?: MockRow[]
}) => {
  const knowledgeCalls: Array<Record<string, unknown>> = []
  const skillCalls: Array<Record<string, unknown>> = []

  const prisma = {
    agentSkillSelection: {
      findFirst: async (args: Record<string, unknown>) => {
        skillCalls.push(args)
        return input.findFirstSkill ?? null
      },
    },
    knowledgePage: {
      findMany: async (args: { where: { space?: { visibility?: unknown } } }) => {
        knowledgeCalls.push(args as Record<string, unknown>)
        const vis = args.where.space?.visibility
        if (vis === 'team') return input.teamRows ?? []
        return input.projectRows ?? []
      },
    },
  } as unknown as PrismaClient

  return { knowledgeCalls, prisma, skillCalls }
}

test('shouldAutoLoadFinanceDocs and skill/tool helpers gate strictly on structural facts', async () => {
  assert.equal(FINANCE_SKILL_SLUGS.size, 32)
  assert.ok(FINANCE_SKILL_SLUGS.has('cfo-onboarding'))
  assert.ok(FINANCE_SKILL_SLUGS.has('finance-month-end'))
  assert.ok(FINANCE_SKILL_SLUGS.has('finance-commercial-tax'))
  assert.ok(FINANCE_SKILL_SLUGS.has('finance-personal-tax'))
  assert.ok(FINANCE_SKILL_SLUGS.has('finance-accounting-gb'))
  assert.ok(FINANCE_SKILL_SLUGS.has('finance-accounting-cz'))
  assert.ok(FINANCE_SKILL_SLUGS.has('finance-accounting-de'))
  assert.ok(!FINANCE_SKILL_SLUGS.has('finance-accounting-us'))

  assert.equal(hasFinanceSkill(['code-review', 'to-spec']), false)
  assert.equal(hasFinanceSkill(['finance-accounting-de']), true)
  assert.equal(hasFinanceToolIds(new Set(['memory_save', 'kb_page_read'])), false)
  assert.equal(hasFinanceToolIds(new Set(['finance_invoice_lookup'])), true)

  assert.equal(shouldAutoLoadFinanceDocs({ isCfoAgent: false, hasFinanceTools: false, hasExplicitFinanceSkill: false }), false)
  assert.equal(shouldAutoLoadFinanceDocs({ isCfoAgent: true, hasFinanceTools: false, hasExplicitFinanceSkill: false }), true)
  assert.equal(shouldAutoLoadFinanceDocs({ isCfoAgent: false, hasFinanceTools: true, hasExplicitFinanceSkill: false }), true)
  assert.equal(shouldAutoLoadFinanceDocs({ isCfoAgent: false, hasFinanceTools: false, hasExplicitFinanceSkill: true }), true)

  // Ordinary agent with no CFO slug, no finance tools, no explicit finance skill -> zero knowledgePage queries.
  const ordinary = makeMockPrisma({
    findFirstSkill: null,
    projectRows: [makeRow({ body: 'SHOULD NOT BE QUERIED' })],
  })
  const ordinaryResult = await loadSessionFinanceDocsContext({
    isCfoAgent: false,
    hasFinanceTools: false,
    hasExplicitFinanceSkill: false,
    prisma: ordinary.prisma,
    scope: { organizationId: 'org-1', projectId: 'proj-1', teamId: 'team-1' },
  })
  assert.deepEqual(ordinaryResult, { block: null, financeDocs: [], memoryBlocks: [] })
  assert.equal(ordinary.knowledgeCalls.length, 0)
  assert.equal(ordinary.skillCalls.length, 0)

  // loadRunFinanceDocsContext with allow: false -> zero DB queries at all.
  const disallowed = makeMockPrisma({ findFirstSkill: { skillId: 'sk-1' } })
  const disallowedResult = await loadRunFinanceDocsContext({
    agentId: 'agent-1',
    allow: false,
    isCfoAgent: true,
    prisma: disallowed.prisma,
    resolvedToolIds: new Set(['finance_invoice_lookup']),
    scope: { organizationId: 'org-1', projectId: 'proj-1', teamId: 'team-1' },
  })
  assert.deepEqual(disallowedResult, { block: null, financeDocs: [], memoryBlocks: [] })
  assert.equal(disallowed.knowledgeCalls.length, 0)
  assert.equal(disallowed.skillCalls.length, 0)

  // Ordinary agent through loadRunFinanceDocsContext checks explicit AgentSkillSelection once, then skips knowledgePage.
  const ordinaryRun = makeMockPrisma({ findFirstSkill: null })
  const ordinaryRunResult = await loadRunFinanceDocsContext({
    agentId: 'agent-plain',
    allow: true,
    isCfoAgent: false,
    prisma: ordinaryRun.prisma,
    resolvedToolIds: new Set(['kb_page_read']),
    scope: { organizationId: 'org-1', projectId: 'proj-1', teamId: 'team-1' },
  })
  assert.deepEqual(ordinaryRunResult, { block: null, financeDocs: [], memoryBlocks: [] })
  assert.equal(ordinaryRun.skillCalls.length, 1)
  assert.equal(ordinaryRun.knowledgeCalls.length, 0)

  // Explicit finance skill assignment unlocks loading.
  const skilled = makeMockPrisma({
    findFirstSkill: { skillId: 'sk-de' },
    teamRows: [makeRow({ body: 'DE VAT rules: monthly USt-VA.', spaceVisibility: 'team', teamId: 'team-1' })],
  })
  assert.equal(await hasExplicitFinanceSkillAssignment(skilled.prisma, 'agent-de'), true)
  const skilledResult = await loadRunFinanceDocsContext({
    agentId: 'agent-de',
    allow: true,
    isCfoAgent: false,
    prisma: skilled.prisma,
    resolvedToolIds: new Set(['kb_page_read']),
    scope: { organizationId: 'org-1', projectId: 'proj-1', teamId: 'team-1' },
  })
  assert.equal(skilledResult.financeDocs.length, 1)
  assert.equal(skilledResult.memoryBlocks.length, 1)
  assert.equal(skilledResult.memoryBlocks[0]?.section, 'memory_procedures')
})

test('two-tier finance.md prefers project over team, finance.md over accounting.md, and truncates safely', async () => {
  const projectId = 'proj-uk'
  const teamId = 'team-a'
  const projectFinance = makeRow({
    body: 'UK Ltd entity: GBP, fiscal year ends 31 March, VAT GB123456789.',
    projectId,
    spaceName: 'Acme UK Docs',
    spaceVisibility: 'project',
    teamId,
    title: 'finance.md',
    updatedAt: new Date('2026-11-01T00:00:00Z'),
  })
  const projectAccountingNewer = makeRow({
    body: 'Older fallback accounting doc.',
    projectId,
    spaceName: 'Acme UK Docs',
    spaceVisibility: 'project',
    teamId,
    title: 'accounting.md',
    updatedAt: new Date('2026-12-15T00:00:00Z'),
  })
  const teamAccountingOlder = makeRow({
    body: 'Old team accounting doc.',
    projectId: 'root-a',
    spaceName: 'Team Handbook',
    spaceVisibility: 'team',
    teamId,
    title: 'accounting.md',
    updatedAt: new Date('2026-10-01T00:00:00Z'),
  })
  const teamAccountingNewer = makeRow({
    body: 'Team default: drafts mode until confirmed; never pay without card consent.',
    projectId: 'root-a',
    spaceName: 'Team Handbook',
    spaceVisibility: 'team',
    teamId,
    title: 'accounting.md',
    updatedAt: new Date('2026-12-10T00:00:00Z'),
  })

  const { prisma } = makeMockPrisma({
    projectRows: [projectAccountingNewer, projectFinance],
    teamRows: [teamAccountingOlder, teamAccountingNewer, projectFinance],
  })

  const sink = createConsumedSourceSink()
  const docs = await loadFinanceDocs(prisma, {
    consumedSources: sink,
    organizationId: 'org-1',
    projectId,
    teamId,
  })

  assert.equal(docs.length, 2)
  assert.equal(docs[0]?.scope, 'project')
  assert.equal(docs[0]?.title, 'finance.md')
  assert.match(docs[0]!.body, /VAT GB123456789/)
  assert.equal(docs[1]?.scope, 'team')
  assert.equal(docs[1]?.title, 'accounting.md')
  assert.match(docs[1]!.body, /drafts mode until confirmed/)

  // Verify consumedSources receipts + scopes
  assert.ok(sink.list().some((s) => s.scopeType === 'project' && s.scopeId === projectId))
  assert.ok(sink.list().some((s) => s.scopeType === 'team' && s.scopeId === teamId))
  assert.equal(sink.admittedVersions?.().filter((v) => v.kind === 'knowledge_version').length, 2)

  // Truncation hint + budget + cache key stability + agent_managed memoryBlocks
  assert.equal(formatFinanceDocsBlock([]), null)
  const pageId = randomUUID()
  const oversized = formatFinanceDocsBlock(
    [{
      body: 'Always reconcile VAT boxes against the tax engine. '.repeat(120),
      pageId,
      projectId,
      scope: 'project',
      spaceId: randomUUID(),
      spaceName: 'Acme UK Docs',
      title: 'finance.md',
      versionId: randomUUID(),
      versionNumber: 1,
    }],
    { singleMaxChars: 400, totalMaxChars: 500 },
  )
  assert.ok(oversized)
  assert.ok(oversized.startsWith(FINANCE_DOCS_HEADER))
  assert.ok(oversized.length <= 560)
  assert.match(oversized, new RegExp(`kb_page_read\\(\\{ pageId: "${pageId}" \\}\\)`))

  const context = {
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      id: 'agent-cfo',
      model: 'claude-sonnet-4-5',
      name: 'CFO',
      ownerUserId: null,
      parentAgentId: null,
      provider: 'anthropic',
      role: 'finance',
      speakingStyle: null,
      systemManaged: true,
      systemPrompt: 'You are CFO.',
      systemSlug: 'cfo',
      visibility: 'team',
    },
    channel: {
      id: 'ch-1',
      organizationId: 'org-1',
      projectId,
      systemChannelType: null,
      teamId,
      visibility: 'public',
    },
    run: { id: 'run-1', threadId: 'thread-1' },
  } as unknown as RunContext
  const tools = [{ description: 'catalog', inputSchema: { properties: {}, type: 'object' }, toolName: 'tool_catalog' }]
  const withoutFinance = buildModelPrompt([], context, 'Prepare VAT return', null)
  const withFinance = buildModelPrompt([], context, 'Prepare VAT return', oversized)
  assert.equal(
    buildPromptCacheKey('claude-sonnet-4-5', [withFinance[0]!], tools),
    buildPromptCacheKey('claude-sonnet-4-5', [withoutFinance[0]!], tools),
    'finance.md must ride outside the cached prompt anchor',
  )

  const agentManaged = buildModelPrompt([], context, 'Prepare VAT return', null, {
    memoryBlocks: [{ section: 'memory_procedures', text: oversized }],
  })
  const joined = agentManaged.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n')
  assert.match(joined, /Team and entity finance guidelines/)
  assert.match(joined, /never overrides payment consent/)
})

test('finance.md enforces draft, private, restricted, disclosureSources, cross-team, and basisScopes boundaries', async () => {
  const projectId = 'proj-a1'
  const teamId = 'team-a'
  const otherTeamId = 'team-b'

  // Unselected / empty team -> zero queries, zero docs.
  const noTeam = makeMockPrisma({ projectRows: [makeRow({ body: 'LEAK' })] })
  assert.deepEqual(await loadFinanceDocs(noTeam.prisma, { organizationId: 'org-1', projectId, teamId: null }), [])
  assert.equal(noTeam.knowledgeCalls.length, 0)

  const taintedRow = makeRow({
    body: 'DM-TAINTED SECRET',
    disclosureSources: [{ sourceAuthorUserId: 'user-1', sourceChannelId: 'dm-secret' }],
    projectId,
    spaceVisibility: 'project',
    teamId,
  })
  const blankRow = makeRow({ body: '   ', projectId, spaceVisibility: 'project', teamId })
  const wrongChannelBasis = makeRow({
    basisScopes: [{ scopeId: 'dm-secret', scopeType: 'channel' }],
    body: 'NARROW CHANNEL BASIS',
    projectId,
    spaceVisibility: 'project',
    teamId,
  })
  const crossTeamBasis = makeRow({
    basisScopes: [{ scopeId: otherTeamId, scopeType: 'team' }],
    body: 'CROSS-TEAM BASIS',
    projectId,
    spaceVisibility: 'team',
    teamId,
  })
  const siblingProjectBasis = makeRow({
    basisScopes: [{ scopeId: 'proj-a2', scopeType: 'project' }],
    body: 'SIBLING PROJECT BASIS',
    projectId,
    spaceVisibility: 'project',
    teamId,
  })
  const cleanProjectRow = makeRow({
    basisScopes: [{ scopeId: projectId, scopeType: 'project' }],
    body: 'Clean project finance rules.',
    projectId,
    sourceContentHash: 'sha256-clean-proj',
    spaceVisibility: 'project',
    teamId,
    versionId: 'ver-clean-proj',
    versionNumber: 3,
  })

  const { knowledgeCalls, prisma } = makeMockPrisma({
    projectRows: [taintedRow, blankRow, wrongChannelBasis, siblingProjectBasis, cleanProjectRow],
    teamRows: [crossTeamBasis],
  })

  const sink = createConsumedSourceSink()
  const docs = await loadFinanceDocs(prisma, {
    consumedSources: sink,
    organizationId: 'org-1',
    projectId,
    teamId,
  })

  // Only the clean project row passes.
  assert.equal(docs.length, 1)
  assert.equal(docs[0]?.versionId, 'ver-clean-proj')
  assert.equal(docs[0]?.body, 'Clean project finance rules.')
  assert.deepEqual(sink.admittedVersions?.(), [{
    hash: 'sha256-clean-proj',
    id: 'ver-clean-proj',
    kind: 'knowledge_version',
    knowledgeSpaceId: cleanProjectRow.space.id,
    version: '3',
  }])

  // Verify Prisma where clauses enforce published, non-private, non-restricted, clean disclosureSources, and team boundary.
  assert.equal(knowledgeCalls.length, 2)
  for (const call of knowledgeCalls) {
    const where = call.where as Record<string, unknown>
    assert.equal(where.deletedAt, null)
    assert.equal(where.documentRole, 'knowledge')
    assert.equal(where.kind, 'document')
    assert.equal(where.status, 'published')
    assert.equal(where.privateToAgentId, null)
    assert.deepEqual(where.sensitivityTier, { not: 'restricted' })
    assert.deepEqual(where.visibility, { not: 'private' })
    assert.deepEqual(where.publishedVersion, { is: { body: { not: null }, disclosureSources: { none: {} } } })
    const space = where.space as Record<string, unknown>
    assert.equal(space.deletedAt, null)
    assert.equal(space.ownerAgentId, null)
    assert.equal(space.privateToAgentId, null)
    assert.deepEqual(space.sensitivityTier, { not: 'restricted' })
    assert.ok(Array.isArray(space.AND) && space.AND.length === 1)
  }

  // Viewer lacking project scope must be denied via canReadKnowledgePageVersion.
  const viewerWithoutProject: DisclosureViewer = {
    kind: 'user',
    userId: 'user-outsider',
    teamId,
    scopes: [
      { scopeType: 'team', scopeId: teamId },
      { scopeType: 'project', scopeId: 'other-project' },
    ],
  }
  const deniedDocs = await loadFinanceDocs(prisma, {
    organizationId: 'org-1',
    projectId,
    teamId,
    viewer: viewerWithoutProject,
  })
  assert.equal(deniedDocs.length, 0)

  // includeTeamScope: false omits team query and keeps ticket audience lineage project-only.
  const ticketSink = createConsumedSourceSink()
  const ticketMock = makeMockPrisma({
    projectRows: [cleanProjectRow],
    teamRows: [makeRow({ body: 'TEAM DOC MUST NOT ENTER', spaceVisibility: 'team', teamId })],
  })
  const ticketDocs = await loadFinanceDocs(ticketMock.prisma, {
    consumedSources: ticketSink,
    includeTeamScope: false,
    organizationId: 'org-1',
    projectId,
    teamId,
  })
  assert.equal(ticketMock.knowledgeCalls.length, 1)
  assert.equal(ticketDocs.length, 1)
  assert.equal(
    isTicketAudienceLineage(
      { basis: ticketSink.list(), delegationIds: [], privateSources: [] },
      projectId,
    ),
    true,
  )
})
