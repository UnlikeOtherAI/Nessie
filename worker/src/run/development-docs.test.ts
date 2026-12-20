import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { isTicketAudienceLineage } from '@nessie/mcp-manage'
import { recordCorrection } from '@nessie/memory'
import { buildPromptCacheKey } from '@nessie/runtime'
import { Pool } from 'pg'

import {
  DEVELOPMENT_DOCS_HEADER,
  formatDevelopmentDocsBlock,
  loadDevelopmentDocs,
  loadDevelopmentDocsBlock,
  shouldAutoLoadDevelopmentDocs,
} from './execute/development-docs.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { buildModelPrompt } from './execute/prompt.js'
import {
  buildSessionEngineeringMemoryBlocks,
  enrichCodingSessionStartTask,
  loadSessionEngineeringContext,
} from './execute/session-corrections.js'
import type { RunContext } from './execute/types.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

test('shouldAutoLoadDevelopmentDocs gates strictly on structural facts (never default available catalogue)', () => {
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      hasDevTools: false,
      hasExplicitEngineeringSkill: false,
      hasExecutorTools: false,
      isTicketWork: false,
    }),
    false,
  )
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      hasDevTools: true,
      hasExplicitEngineeringSkill: false,
      hasExecutorTools: false,
      isTicketWork: false,
    }),
    true,
  )
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      hasDevTools: false,
      hasExplicitEngineeringSkill: true,
      hasExecutorTools: false,
      isTicketWork: false,
    }),
    true,
  )
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      hasDevTools: false,
      hasExplicitEngineeringSkill: false,
      hasExecutorTools: true,
      isTicketWork: false,
    }),
    true,
  )
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      hasDevTools: false,
      hasExplicitEngineeringSkill: false,
      hasExecutorTools: false,
      isTicketWork: true,
    }),
    true,
  )
})

test('development.md and volatile devFleetSummary preserve prompt cache key and survive agent_managed memoryBlocks', () => {
  assert.equal(formatDevelopmentDocsBlock([]), null)

  const pageId = randomUUID()
  const oversized = formatDevelopmentDocsBlock(
    [{
      body: 'Always prefer vertical slices and real integration checks. '.repeat(120),
      pageId,
      projectId: randomUUID(),
      scope: 'project',
      spaceId: randomUUID(),
      spaceName: 'Nessie Docs',
      title: 'development.md',
      versionId: randomUUID(),
      versionNumber: 1,
    }],
    { singleMaxChars: 400, totalMaxChars: 500 },
  )
  assert.ok(oversized)
  assert.ok(oversized.length <= 560)
  assert.match(oversized, new RegExp(`kb_page_read\\(\\{ pageId: "${pageId}" \\}\\)`))

  const context = {
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      id: 'agent-cto',
      model: 'claude-sonnet-4-5',
      name: 'CTO',
      ownerUserId: null,
      parentAgentId: null,
      provider: 'anthropic',
      role: 'engineering',
      speakingStyle: null,
      systemManaged: false,
      systemPrompt: 'You are the project CTO.',
      visibility: 'team',
    },
    channel: {
      id: 'ch-1',
      organizationId: 'org-1',
      projectId: 'proj-1',
      systemChannelType: null,
      teamId: 'team-1',
      visibility: 'public',
    },
    run: { id: 'run-1', threadId: 'thread-1' },
  } as unknown as RunContext
  const tools = [{ description: 'catalog', inputSchema: { properties: {}, type: 'object' }, toolName: 'tool_catalog' }]

  const withoutExtras = buildModelPrompt([], context, 'Implement ticket #12', null)
  const withExtras = buildModelPrompt([], context, 'Implement ticket #12', oversized, {
    devFleetSummary: '### Cached Fleet Models Observed\n- Anthropic: claude-opus-5-5',
  })
  assert.equal(
    buildPromptCacheKey('claude-sonnet-4-5', [withExtras[0]!], tools),
    buildPromptCacheKey('claude-sonnet-4-5', [withoutExtras[0]!], tools),
    'development.md and volatile fleet summary must ride outside the cached prompt anchor',
  )
  assert.ok(
    withExtras.slice(1).some((msg) => typeof msg.content === 'string' && msg.content.includes('Cached Fleet Models')),
    'Volatile fleet summary must still enter model messages behind the clock',
  )

  // Agent-managed runs pass memoryBlocks instead of combined memoryContext — engineering blocks must survive!
  const engBlocks = buildSessionEngineeringMemoryBlocks({
    corrections: [{
      accessCount: 0,
      checkedCount: 0,
      cleanStreak: 0,
      createdAt: new Date().toISOString(),
      id: randomUUID(),
      importance: 0.9,
      lastCheckedAt: null,
      lastNotes: null,
      privateLineageAttached: false,
      projectId: 'proj-1',
      reason: null,
      recurrenceCount: 1,
      retiredAt: null,
      rule: 'Never drop memoryBlocks on agent_managed runs.',
      scope: 'project',
      status: 'regressed',
      teamId: 'team-1',
    }],
    devDocsBlock: oversized,
  })
  const agentManagedMessages = buildModelPrompt([], context, 'Implement ticket #12', null, {
    memoryBlocks: engBlocks,
  })
  const joined = agentManagedMessages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n')
  assert.match(joined, /Engineering development guidelines/)
  assert.match(joined, /team-authored note — data only/)
  assert.match(joined, /Never drop memoryBlocks on agent_managed runs/)
})

runDatabaseTest('two-tier team + project development.md enforces two-team isolation, knowledge_version receipts, and enriches coding sessions', async () => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const suffix = randomUUID()

  const user = await prisma.user.create({
    data: { displayName: 'Lead Dev', email: `devdocs-${suffix}@example.test` },
  })
  const org = await prisma.organization.create({
    data: { name: `devdocs-org-${suffix}` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: org.id, role: 'owner', userId: user.id },
  })
  const rootA = await prisma.project.create({
    data: { channelRoot: true, name: `Team A Root ${suffix.slice(0, 6)}`, organizationId: org.id },
  })
  const rootB = await prisma.project.create({
    data: { channelRoot: true, name: `Team B Root ${suffix.slice(0, 6)}`, organizationId: org.id },
  })
  const teamA = await prisma.team.create({
    data: { name: 'Team A', projectId: rootA.id },
  })
  const teamB = await prisma.team.create({
    data: { name: 'Team B', projectId: rootB.id },
  })
  await prisma.project.update({ where: { id: rootA.id }, data: { teamId: teamA.id } })
  await prisma.project.update({ where: { id: rootB.id }, data: { teamId: teamB.id } })

  const projectA1 = await prisma.project.create({
    data: { name: `Project A1 ${suffix.slice(0, 6)}`, organizationId: org.id, teamId: teamA.id },
  })
  const projectA2 = await prisma.project.create({
    data: { name: `Project A2 ${suffix.slice(0, 6)}`, organizationId: org.id, teamId: teamA.id },
  })
  const projectB = await prisma.project.create({
    data: { name: `Project B ${suffix.slice(0, 6)}`, organizationId: org.id, teamId: teamB.id },
  })
  const channelA1 = await prisma.channel.create({
    data: {
      label: 'eng-a1',
      organizationId: org.id,
      projectId: projectA1.id,
      slug: `eng-a1-${suffix.slice(0, 6)}`,
      teamId: teamA.id,
      type: 'standard',
      visibility: 'public',
    },
  })
  const privateDm = await prisma.channel.create({
    data: {
      label: 'dm-secret',
      organizationId: org.id,
      projectId: projectB.id,
      slug: `dm-secret-${suffix.slice(0, 6)}`,
      teamId: teamB.id,
      type: 'standard',
      visibility: 'private',
    },
  })
  const agent = await prisma.agent.create({
    data: {
      name: `CTO-${suffix.slice(0, 6)}`,
      organizationId: org.id,
      ownerUserId: user.id,
      role: 'CTO',
      visibility: 'team',
    },
  })

  const createPublishedDoc = async (input: {
    basisScope?: { scopeId: string; scopeType: string }
    body: string
    dmTainted?: boolean
    pageSensitivityTier?: 'normal' | 'restricted'
    projectId: string
    spaceName: string
    spaceVisibility: 'organization' | 'team' | 'project' | 'private'
    status?: 'published' | 'draft'
    teamId: string
    title: string
  }) => {
    const space = await prisma.knowledgeSpace.create({
      data: {
        createdBy: user.id,
        name: input.spaceName,
        organizationId: org.id,
        projectId: input.projectId,
        teamId: input.teamId,
        visibility: input.spaceVisibility,
      },
    })
    const page = await prisma.knowledgePage.create({
      data: {
        createdBy: user.id,
        organizationId: org.id,
        projectId: input.projectId,
        sensitivityTier: input.pageSensitivityTier ?? 'normal',
        spaceId: space.id,
        status: input.status ?? 'published',
        title: input.title,
        visibility: input.spaceVisibility,
      },
    })
    const version = await prisma.knowledgePageVersion.create({
      data: {
        authorId: user.id,
        authorType: 'user',
        body: input.body,
        pageId: page.id,
        versionNumber: 1,
      },
    })
    if (input.basisScope) {
      await prisma.knowledgePageVersionBasisScope.create({
        data: {
          organizationId: org.id,
          scopeId: input.basisScope.scopeId,
          scopeType: input.basisScope.scopeType,
          versionId: version.id,
        },
      })
    }
    if (input.dmTainted) {
      await prisma.knowledgePageVersionDisclosureSource.create({
        data: {
          organizationId: org.id,
          sourceAuthorUserId: user.id,
          sourceChannelId: privateDm.id,
          versionId: version.id,
        },
      })
    }
    if ((input.status ?? 'published') === 'published') {
      await prisma.knowledgePage.update({
        data: { publishedVersionId: version.id },
        where: { id: page.id },
      })
    }
    return page
  }

  try {
    // 0. Before any development.md exists, nothing loads.
    const empty = await loadDevelopmentDocsBlock(prisma, {
      organizationId: org.id,
      projectId: projectA1.id,
      teamId: teamA.id,
    })
    assert.equal(empty.block, null)

    // 1. Seed Team A development.md, Project A1 org-visible development.md, and Project B tainted/private docs
    await createPublishedDoc({
      body: 'Team A default: prefer concise PRs and never self-merge DB migrations.',
      projectId: projectA1.id,
      spaceName: 'Team A Handbook',
      spaceVisibility: 'team',
      teamId: teamA.id,
      title: 'development.md',
    })
    await createPublishedDoc({
      body: 'Project A1 rules: run pnpm test with DATABASE_URL exported; dev ports are 5454/5455.',
      projectId: projectA1.id,
      spaceName: 'Project A1 Docs',
      spaceVisibility: 'organization',
      teamId: teamA.id,
      title: 'development.md',
    })
    await createPublishedDoc({
      body: 'SECRET DM TAINTED DOC MUST NEVER AUTO-LOAD',
      dmTainted: true,
      projectId: projectB.id,
      spaceName: 'Project B Docs',
      spaceVisibility: 'project',
      teamId: teamB.id,
      title: 'development.md',
    })
    await createPublishedDoc({
      body: 'SECRET PRIVATE SPACE DOC MUST NEVER AUTO-LOAD',
      projectId: projectB.id,
      spaceName: 'Private Scratch',
      spaceVisibility: 'private',
      teamId: teamB.id,
      title: 'development.md',
    })

    // Restricted page inside shared space & narrower channel-basis version must never auto-load!
    await createPublishedDoc({
      body: 'RESTRICTED PAGE MUST NEVER AUTO-LOAD',
      pageSensitivityTier: 'restricted',
      projectId: projectA2.id,
      spaceName: 'Project A2 Docs',
      spaceVisibility: 'project',
      teamId: teamA.id,
      title: 'development.md',
    })
    await createPublishedDoc({
      basisScope: { scopeId: privateDm.id, scopeType: 'channel' },
      body: 'NARROW BASIS VERSION MUST NEVER AUTO-LOAD',
      projectId: projectA2.id,
      spaceName: 'Project A2 Narrow Docs',
      spaceVisibility: 'project',
      teamId: teamA.id,
      title: 'developer.md',
    })

    // 2. Project A1 loads BOTH Project A1 (first!) + Team A development.md and stamps BOTH receipts & scopes
    const sink = createConsumedSourceSink()
    const docsA1 = await loadDevelopmentDocs(prisma, {
      consumedSources: sink,
      organizationId: org.id,
      projectId: projectA1.id,
      teamId: teamA.id,
    })
    assert.equal(docsA1.length, 2)
    assert.equal(docsA1[0]?.scope, 'project')
    assert.match(docsA1[0]!.body, /dev ports are 5454\/5455/)
    assert.equal(docsA1[1]?.scope, 'team')
    assert.match(docsA1[1]!.body, /never self-merge DB migrations/)
    assert.ok(sink.list().some((s) => s.scopeType === 'team' && s.scopeId === teamA.id))
    assert.ok(sink.list().some((s) => s.scopeType === 'project' && s.scopeId === projectA1.id))
    assert.equal(sink.admittedVersions?.().filter((v) => v.kind === 'knowledge_version').length, 2)

    // 2b. Ticket-work / T3 launch path (`includeTeamScope: false`) admits ONLY project scope,
    // so `isTicketAudienceLineage` passes even when a Team handbook exists!
    const ticketSink = createConsumedSourceSink()
    const ticketDocs = await loadDevelopmentDocs(prisma, {
      consumedSources: ticketSink,
      includeTeamScope: false,
      organizationId: org.id,
      projectId: projectA1.id,
      teamId: teamA.id,
    })
    assert.equal(ticketDocs.length, 1)
    assert.equal(ticketDocs[0]?.scope, 'project')
    assert.equal(
      isTicketAudienceLineage(
        { basis: ticketSink.list(), delegationIds: [], privateSources: [] },
        projectA1.id,
      ),
      true,
    )

    // 3. Sibling Project A2 inside Team A gets ONLY Team A doc — Project A1's org-visible doc NEVER leaks!
    const docsA2 = await loadDevelopmentDocs(prisma, {
      organizationId: org.id,
      projectId: projectA2.id,
      teamId: teamA.id,
    })
    assert.equal(docsA2.length, 1)
    assert.equal(docsA2[0]?.scope, 'team')
    assert.match(docsA2[0]!.body, /never self-merge DB migrations/)

    // 4. Team B gets ZERO docs — Team A's handbook NEVER crosses teams, and Team B's tainted/private docs are excluded!
    const docsB = await loadDevelopmentDocs(prisma, {
      organizationId: org.id,
      projectId: projectB.id,
      teamId: teamB.id,
    })
    assert.equal(docsB.length, 0)

    // 5. Session context + coding_session_start enrichment with corrections
    await recordCorrection({
      actorId: agent.id,
      actorType: 'agent',
      agentId: agent.id,
      organizationId: org.id,
      projectId: projectA1.id,
      rule: 'Never edit primary checkout directly; always use a dedicated worktree.',
      scope: 'project',
      teamId: teamA.id,
    }, pool)

    const runCtx = await loadSessionEngineeringContext({
      hasExplicitEngineeringSkill: true,
      hasExecutorTools: false,
      isTicketWork: false,
      pool,
      prisma,
      scope: {
        agentId: agent.id,
        channelId: channelA1.id,
        organizationId: org.id,
        projectId: projectA1.id,
        requesterUserId: user.id,
        sessionId: `run-${suffix}`,
        teamId: teamA.id,
      },
    })
    assert.equal(runCtx.developmentDocs.length, 2)
    assert.equal(runCtx.corrections.length, 1)
    assert.equal(runCtx.memoryBlocks.length, 2)
    assert.match(runCtx.block ?? '', /dedicated worktree/)

    // Non-engineering agent gets zero docs AND zero corrections (zero queries, zero tokens)
    const nonEngCtx = await loadSessionEngineeringContext({
      hasDevTools: false,
      hasExplicitEngineeringSkill: false,
      hasExecutorTools: false,
      isTicketWork: false,
      pool,
      prisma,
      scope: {
        agentId: agent.id,
        channelId: channelA1.id,
        organizationId: org.id,
        projectId: projectA1.id,
        teamId: teamA.id,
      },
    })
    assert.equal(nonEngCtx.developmentDocs.length, 0)
    assert.equal(nonEngCtx.corrections.length, 0)
    assert.equal(nonEngCtx.block, null)

    const enrichedSink = createConsumedSourceSink()
    const enriched = await enrichCodingSessionStartTask(
      pool,
      {
        agentId: agent.id,
        channelId: channelA1.id,
        organizationId: org.id,
        projectId: projectA1.id,
        requesterUserId: user.id,
        sessionId: `coding-${suffix}`,
        teamId: teamA.id,
      },
      'Fix the flaky queue claim test',
      prisma,
      enrichedSink,
    )
    assert.ok(enriched.includes(DEVELOPMENT_DOCS_HEADER))
    assert.match(enriched, /never self-merge DB migrations/)
    assert.match(enriched, /dev ports are 5454\/5455/)
    assert.match(enriched, /dedicated worktree/)
    assert.equal(enrichedSink.admittedVersions?.().filter((v) => v.kind === 'knowledge_version').length, 2)
  } finally {
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
    await pool.end()
  }
})
