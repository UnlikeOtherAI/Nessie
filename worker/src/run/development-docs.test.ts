import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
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
  enrichCodingSessionStartTask,
  loadSessionEngineeringContext,
} from './execute/session-corrections.js'
import type { RunContext } from './execute/types.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

test('shouldAutoLoadDevelopmentDocs gates strictly on structural facts and skips non-engineering agents', () => {
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      enabledSkillSlugs: [],
      hasExecutorTools: false,
      isTicketWork: false,
    }),
    false,
    'Non-engineering agent with no coding tools or ticket work spends zero tokens',
  )
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      enabledSkillSlugs: ['writing-for-agents'],
      hasExecutorTools: false,
      isTicketWork: false,
    }),
    false,
  )
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      enabledSkillSlugs: ['cto-onboarding'],
      hasExecutorTools: false,
      isTicketWork: false,
    }),
    true,
  )
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      enabledSkillSlugs: [],
      hasExecutorTools: true,
      isTicketWork: false,
    }),
    true,
  )
  assert.equal(
    shouldAutoLoadDevelopmentDocs({
      enabledSkillSlugs: [],
      hasExecutorTools: false,
      isTicketWork: true,
    }),
    true,
  )
})

test('formatDevelopmentDocsBlock returns null when empty, enforces compact budget, and preserves prompt cache key', () => {
  assert.equal(formatDevelopmentDocsBlock([]), null)

  const pageId = randomUUID()
  const oversized = formatDevelopmentDocsBlock(
    [{
      body: 'Always prefer vertical slices and real integration checks. '.repeat(120),
      pageId,
      projectId: randomUUID(),
      scope: 'project',
      spaceName: 'Nessie Docs',
      title: 'development.md',
    }],
    { singleMaxChars: 400, totalMaxChars: 500 },
  )
  assert.ok(oversized)
  assert.ok(oversized.length <= 560)
  assert.match(oversized, new RegExp(`kb_page_read\\(\\{ pageId: "${pageId}" \\}\\)`))

  // Loading team + project development.md into memoryContext keeps buildPromptCacheKey identical!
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

  const withoutDocs = buildModelPrompt([], context, 'Implement ticket #12', null)
  const withDocs = buildModelPrompt([], context, 'Implement ticket #12', oversized)
  assert.equal(
    buildPromptCacheKey('claude-sonnet-4-5', [withDocs[0]!], tools),
    buildPromptCacheKey('claude-sonnet-4-5', [withoutDocs[0]!], tools),
    'development.md context must ride outside the cached prompt anchor',
  )
})

runDatabaseTest('two-tier team + project development.md auto-loads with strict project/DM isolation and enriches coding sessions', async () => {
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
  const projectA = await prisma.project.create({
    data: { name: `Project A ${suffix.slice(0, 6)}`, organizationId: org.id },
  })
  const projectB = await prisma.project.create({
    data: { name: `Project B ${suffix.slice(0, 6)}`, organizationId: org.id },
  })
  const teamA = await prisma.team.create({
    data: { name: 'Team A', projectId: projectA.id },
  })
  const teamB = await prisma.team.create({
    data: { name: 'Team B', projectId: projectB.id },
  })
  const channelA = await prisma.channel.create({
    data: {
      label: 'eng-a',
      organizationId: org.id,
      projectId: projectA.id,
      slug: `eng-a-${suffix.slice(0, 6)}`,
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
    body: string
    dmTainted?: boolean
    projectId: string
    spaceName: string
    spaceVisibility: 'organization' | 'project' | 'private'
    status?: 'published' | 'draft'
    title: string
  }) => {
    const space = await prisma.knowledgeSpace.create({
      data: {
        createdBy: user.id,
        name: input.spaceName,
        organizationId: org.id,
        projectId: input.projectId,
        visibility: input.spaceVisibility,
      },
    })
    const page = await prisma.knowledgePage.create({
      data: {
        createdBy: user.id,
        organizationId: org.id,
        projectId: input.projectId,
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
    // 0. Before any development.md exists, nothing loads (0 tokens).
    const empty = await loadDevelopmentDocsBlock(prisma, {
      organizationId: org.id,
      projectId: projectA.id,
      teamId: teamA.id,
    })
    assert.equal(empty.block, null)
    assert.equal(empty.docs.length, 0)

    // 1. Create Team (org-wide) development.md + Project A development.md + Project B tainted/private docs
    await createPublishedDoc({
      body: 'Team default: prefer concise PRs, real integration tests, and never self-merge DB migrations.',
      projectId: projectA.id,
      spaceName: 'Engineering Handbook',
      spaceVisibility: 'organization',
      title: 'development.md',
    })
    await createPublishedDoc({
      body: 'Project A rules: run pnpm test with DATABASE_URL exported; dev ports are 5454/5455.',
      projectId: projectA.id,
      spaceName: 'Project A Docs',
      spaceVisibility: 'project',
      title: 'development.md',
    })
    // Project B has a DM-tainted development.md AND a private-space development.md -> BOTH must be ignored!
    await createPublishedDoc({
      body: 'SECRET DM TAINTED DOC MUST NEVER AUTO-LOAD',
      dmTainted: true,
      projectId: projectB.id,
      spaceName: 'Project B Docs',
      spaceVisibility: 'project',
      title: 'development.md',
    })
    await createPublishedDoc({
      body: 'SECRET PRIVATE SPACE DOC MUST NEVER AUTO-LOAD',
      projectId: projectB.id,
      spaceName: 'Private Scratch',
      spaceVisibility: 'private',
      title: 'development.md',
    })

    // 2. Project A loads BOTH Team + Project A development.md and records project disclosure basis
    const sink = createConsumedSourceSink()
    const docsA = await loadDevelopmentDocs(prisma, {
      consumedSources: sink,
      organizationId: org.id,
      projectId: projectA.id,
      teamId: teamA.id,
    })
    assert.equal(docsA.length, 2)
    assert.equal(docsA[0]?.scope, 'team')
    assert.match(docsA[0]!.body, /never self-merge DB migrations/)
    assert.equal(docsA[1]?.scope, 'project')
    assert.match(docsA[1]!.body, /dev ports are 5454\/5455/)
    assert.ok(
      sink.list().some((s) => s.scopeType === 'project' && s.scopeId === projectA.id),
      'Loading project development.md must feed consumedSources',
    )

    // 3. Project B sees ONLY Team development.md (never Project A's doc, never tainted/private docs!)
    const docsB = await loadDevelopmentDocs(prisma, {
      organizationId: org.id,
      projectId: projectB.id,
      teamId: teamB.id,
    })
    assert.equal(docsB.length, 1)
    assert.equal(docsB[0]?.scope, 'team')
    assert.match(docsB[0]!.body, /never self-merge DB migrations/)

    // 4. Record a project correction and verify BOTH loadSessionEngineeringContext AND enrichCodingSessionStartTask
    //    inject Team development.md + Project A development.md + remembered correction together!
    await recordCorrection({
      actorId: agent.id,
      actorType: 'agent',
      agentId: agent.id,
      organizationId: org.id,
      projectId: projectA.id,
      rule: 'Never edit primary checkout directly; always use a dedicated worktree.',
      scope: 'project',
    }, pool)

    const runCtx = await loadSessionEngineeringContext({
      enabledSkillSlugs: ['cto-onboarding'],
      hasExecutorTools: false,
      isTicketWork: false,
      pool,
      prisma,
      query: 'implement ticket',
      scope: {
        agentId: agent.id,
        channelId: channelA.id,
        organizationId: org.id,
        projectId: projectA.id,
        requesterUserId: user.id,
        sessionId: `run-${suffix}`,
        teamId: teamA.id,
      },
    })
    assert.equal(runCtx.developmentDocs.length, 2)
    assert.equal(runCtx.corrections.length, 1)
    assert.ok(runCtx.block)
    assert.match(runCtx.block, /## Team development\.md/)
    assert.match(runCtx.block, /## Project development\.md/)
    assert.match(runCtx.block, /dedicated worktree/)

    // Non-engineering agent gets zero developmentDocs (zero bloat)
    const nonEngCtx = await loadSessionEngineeringContext({
      enabledSkillSlugs: [],
      hasExecutorTools: false,
      isTicketWork: false,
      pool: undefined,
      prisma,
      scope: {
        agentId: agent.id,
        channelId: channelA.id,
        organizationId: org.id,
        projectId: projectA.id,
        teamId: teamA.id,
      },
    })
    assert.equal(nonEngCtx.developmentDocs.length, 0)
    assert.equal(nonEngCtx.block, null)

    // coding_session_start automatically receives Team + Project development.md + corrections, idempotently
    const enriched = await enrichCodingSessionStartTask(
      pool,
      {
        agentId: agent.id,
        channelId: channelA.id,
        organizationId: org.id,
        projectId: projectA.id,
        requesterUserId: user.id,
        sessionId: `coding-${suffix}`,
        teamId: teamA.id,
      },
      'Fix the flaky queue claim test',
      prisma,
    )
    assert.match(enriched, /Fix the flaky queue claim test/)
    assert.ok(enriched.includes(DEVELOPMENT_DOCS_HEADER))
    assert.match(enriched, /never self-merge DB migrations/)
    assert.match(enriched, /dev ports are 5454\/5455/)
    assert.match(enriched, /dedicated worktree/)

    const enrichedAgain = await enrichCodingSessionStartTask(
      pool,
      {
        agentId: agent.id,
        channelId: channelA.id,
        organizationId: org.id,
        projectId: projectA.id,
        teamId: teamA.id,
      },
      enriched,
      prisma,
    )
    assert.equal(enrichedAgain, enriched, 'Enrichment must be idempotent')
  } finally {
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
    await pool.end()
  }
})
