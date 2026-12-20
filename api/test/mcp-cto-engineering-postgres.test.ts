import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import { McpScopeError } from '../src/mcp/scopes.js'
import type { McpToolContext, McpToolDefinition } from '../src/mcp/tool-context.js'
import { projectCorrectionTools } from '../src/mcp/tools/project-corrections.js'
import { projectQualityReadinessTools } from '../src/mcp/tools/project-quality-readiness.js'
import { retroTraceTools } from '../src/mcp/tools/retro-traces.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const actorOf = (input: {
  isAdmin?: boolean
  organizationId: string
  projectId?: string
  teamId: string
  userId: string
}): AuthorizedActionContext => {
  const organizationId = parseOrganizationId(input.organizationId)
  const teamId = parseTeamId(input.teamId)
  const role = input.isAdmin ? 'admin' : 'member'
  return {
    actor: {
      actorId: input.userId,
      actorType: 'user',
      roles: [role],
    },
    actionContext: { requestId: randomUUID() },
    tenant: { organizationId, projectId: input.projectId, teamId },
  }
}

const contextOf = (
  prisma: PrismaClient,
  pool: Pool,
  actorContext: AuthorizedActionContext,
  scopes: McpToolContext['scopes'],
): McpToolContext => ({
  actorContext,
  checkPolicy: async () => ({ allowed: true, reasonCode: 'test' }),
  encryptionKeyRing: { currentKeyId: 'test', keys: { test: Buffer.alloc(32, 1) } },
  getTask: async () => null,
  isProjectAccessibleToActor: async () => true,
  knowledge: null,
  memoryPool: pool,
  prisma,
  scopes,
  spreadsheet: null,
})

const findTool = (tools: readonly McpToolDefinition[], name: string): McpToolDefinition => {
  const found = tools.find((item) => item.name === name)
  assert.ok(found, `Expected MCP tool ${name}`)
  return found
}

databaseTest('MCP quality readiness, corrections, and retro traces enforce scopes, team isolation, and full CRUD', async () => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const org = await prisma.organization.create({ data: { name: 'MCP CTO Test Org' } })
  const adminUser = await prisma.user.create({ data: {} })
  const memberUser = await prisma.user.create({ data: {} })
  const anchorA = await prisma.project.create({ data: { organizationId: org.id, name: 'Anchor A', channelRoot: true } })
  const anchorB = await prisma.project.create({ data: { organizationId: org.id, name: 'Anchor B', channelRoot: true } })
  const teamA = await prisma.team.create({ data: { projectId: anchorA.id, name: 'Team A' } })
  const teamB = await prisma.team.create({ data: { projectId: anchorB.id, name: 'Team B' } })
  await prisma.project.update({ where: { id: anchorA.id }, data: { teamId: teamA.id } })
  await prisma.project.update({ where: { id: anchorB.id }, data: { teamId: teamB.id } })

  try {
    await prisma.organizationMember.createMany({
      data: [
        { organizationId: org.id, userId: adminUser.id, role: 'admin' },
        { organizationId: org.id, userId: memberUser.id, role: 'member' },
      ],
    })
    await prisma.teamMember.createMany({
      data: [
        { teamId: teamA.id, userId: adminUser.id, role: 'admin' },
        { teamId: teamA.id, userId: memberUser.id, role: 'member' },
        { teamId: teamB.id, userId: adminUser.id, role: 'admin' },
      ],
    })
    const projectA = await prisma.project.create({
      data: {
        organizationId: org.id,
        teamId: teamA.id,
        name: 'App Alpha',
        visibility: 'public',
        members: { create: { userId: memberUser.id, role: 'member' } },
      },
    })
    await prisma.project.create({
      data: {
        organizationId: org.id,
        teamId: teamB.id,
        name: 'App Beta',
        visibility: 'public',
      },
    })
    const agent = await prisma.agent.create({
      data: {
        organizationId: org.id,
        teamId: teamA.id,
        visibility: 'team',
        name: 'CTO Agent',
        role: 'engineering',
        ownerUserId: adminUser.id,
      },
    })
    const publicChannel = await prisma.channel.create({
      data: {
        organizationId: org.id,
        projectId: projectA.id,
        teamId: teamA.id,
        label: 'Engineering',
        slug: 'engineering',
        type: 'standard',
        visibility: 'public',
      },
    })
    const dmChannel = await prisma.channel.create({
      data: {
        organizationId: org.id,
        projectId: projectA.id,
        teamId: teamA.id,
        label: 'Private DM',
        type: 'dm',
        dmKey: `dm:${adminUser.id}:${agent.id}`,
        visibility: 'private',
      },
    })
    const publicThread = await prisma.thread.create({ data: { channelId: publicChannel.id } })
    const dmThread = await prisma.thread.create({ data: { channelId: dmChannel.id } })

    const adminTeamA = actorOf({ organizationId: org.id, teamId: teamA.id, userId: adminUser.id, isAdmin: true })
    const memberTeamA = actorOf({ organizationId: org.id, teamId: teamA.id, userId: memberUser.id, isAdmin: false })
    const adminTeamB = actorOf({ organizationId: org.id, teamId: teamB.id, userId: adminUser.id, isAdmin: true })

    const qualityTools = projectQualityReadinessTools()
    const corrTools = projectCorrectionTools()
    const traceTools = retroTraceTools()

    const getReadiness = findTool(qualityTools, 'nessie_project_quality_readiness_get')
    const updateReadiness = findTool(qualityTools, 'nessie_project_quality_readiness_update')
    const resolveCorr = findTool(qualityTools, 'nessie_project_correction_resolve')
    const listCorr = findTool(corrTools, 'nessie_corrections_list')
    const recordCorr = findTool(corrTools, 'nessie_correction_record')
    const verifyCorr = findTool(corrTools, 'nessie_correction_verify')
    const retireCorr = findTool(corrTools, 'nessie_correction_retire')
    const retroTraces = findTool(traceTools, 'nessie_retro_run_traces')

    // 1. Scope enforcement
    await assert.rejects(
      () => getReadiness.run(contextOf(prisma, pool, adminTeamA, []), { projectId: projectA.id }),
      McpScopeError,
    )
    await assert.rejects(
      () => retroTraces.run(
        contextOf(prisma, pool, adminTeamA, ['boards_read']),
        { projectId: projectA.id, agentId: agent.id },
      ),
      McpScopeError,
    )

    // 2. Project quality readiness update & read + cross-team isolation
    const adminCtx = contextOf(prisma, pool, adminTeamA, ['boards_read', 'boards_write', 'coding_sessions_read'])
    const teamBCtx = contextOf(prisma, pool, adminTeamB, ['boards_read', 'boards_write', 'coding_sessions_read'])
    const memberCtx = contextOf(prisma, pool, memberTeamA, ['boards_read', 'boards_write', 'coding_sessions_read'])

    const updated = await updateReadiness.run(adminCtx, {
      projectId: projectA.id,
      enabled: true,
      dismissCheckId: 'server_monitoring',
    }) as { isSoftwareProject: boolean; checks: Array<{ id: string; status: string }> }
    assert.equal(updated.isSoftwareProject, true)
    assert.equal(updated.checks.find((c) => c.id === 'server_monitoring')?.status, 'dismissed')

    const crossTeam = await getReadiness.run(teamBCtx, { projectId: projectA.id }) as { code?: string }
    assert.equal(crossTeam.code, 'PROJECT_NOT_FOUND')

    // 3. Corrections CRUD + team/admin gate + Overview regressed resolution
    const nonAdminTeamRule = await recordCorr.run(memberCtx, {
      scope: 'team',
      rule: 'Unauthorized team rule',
    }) as { code?: string }
    assert.equal(nonAdminTeamRule.code, 'FORBIDDEN')

    const createdProjectRule = await recordCorr.run(adminCtx, {
      scope: 'project',
      projectId: projectA.id,
      rule: 'Run migrations before integration tests.',
      reason: 'Avoided stale schema errors.',
    }) as { correction: { id: string; status: string }; isDuplicate: boolean }
    assert.equal(createdProjectRule.isDuplicate, false)
    assert.equal(createdProjectRule.correction.status, 'active')
    const ruleId = createdProjectRule.correction.id

    const recurred = await verifyCorr.run(adminCtx, {
      projectId: projectA.id,
      thoughtId: ruleId,
      verdict: 'recurred',
      notes: 'Skipped migration in latest run.',
    }) as { correction: { status: string; recurrenceCount: number } }
    assert.equal(recurred.correction.status, 'regressed')
    assert.equal(recurred.correction.recurrenceCount, 1)

    const readinessWithRegressed = await getReadiness.run(adminCtx, { projectId: projectA.id }) as {
      regressedCorrections: Array<{ id: string }>
    }
    assert.equal(readinessWithRegressed.regressedCorrections.some((c) => c.id === ruleId), true)

    const resolved = await resolveCorr.run(adminCtx, {
      projectId: projectA.id,
      thoughtId: ruleId,
      action: 'kept',
      notes: 'Confirmed migration ran.',
    }) as { regressedCorrections: Array<{ id: string }> }
    assert.equal(resolved.regressedCorrections.some((c) => c.id === ruleId), false)

    const stale = await resolveCorr.run(adminCtx, {
      projectId: projectA.id,
      thoughtId: ruleId,
      action: 'kept',
    }) as { code?: string }
    assert.equal(stale.code, 'CORRECTION_ALREADY_RESOLVED')

    const teamBListed = await listCorr.run(teamBCtx, {}) as { count: number }
    assert.equal(teamBListed.count, 0)

    const retired = await retireCorr.run(adminCtx, {
      projectId: projectA.id,
      thoughtId: ruleId,
      reason: 'Automated in CI script.',
    }) as { retired: boolean; correction: { status: string } }
    assert.equal(retired.retired, true)
    assert.equal(retired.correction.status, 'retired')

    // 4. Retro run traces: positive containment & wheel-spinning detection
    const publicRunId = randomUUID()
    const taintedRunId = randomUUID()
    const dmRunId = randomUUID()
    const now = new Date()

    await prisma.run.createMany({
      data: [
        { id: publicRunId, threadId: publicThread.id, agentId: agent.id, status: 'completed', createdAt: now },
        { id: taintedRunId, threadId: publicThread.id, agentId: agent.id, status: 'failed', createdAt: now },
        { id: dmRunId, threadId: dmThread.id, agentId: agent.id, status: 'failed', createdAt: now },
      ],
    })
    await prisma.runBasisScope.createMany({
      data: [
        { organizationId: org.id, runId: publicRunId, scopeType: 'project', scopeId: projectA.id },
        { organizationId: org.id, runId: taintedRunId, scopeType: 'email', scopeId: randomUUID() },
      ],
    })
    await prisma.toolCall.createMany({
      data: [
        {
          id: randomUUID(),
          runId: publicRunId,
          agentId: agent.id,
          toolName: 'run_tests',
          inputSummary: 'pnpm test',
          outputPreview: 'Migration missing',
          success: false,
          startedAt: new Date(now.getTime() - 2000),
        },
        {
          id: randomUUID(),
          runId: publicRunId,
          agentId: agent.id,
          toolName: 'run_tests',
          inputSummary: 'pnpm test',
          outputPreview: 'Migration missing',
          success: false,
          startedAt: new Date(now.getTime() - 1000),
        },
        {
          id: randomUUID(),
          runId: taintedRunId,
          agentId: agent.id,
          toolName: 'secret_mail_tool',
          inputSummary: 'read inbox',
          outputPreview: 'PRIVATE EMAIL SECRET',
          success: false,
          startedAt: now,
        },
      ],
    })

    const traceResult = await retroTraces.run(adminCtx, {
      projectId: projectA.id,
      agentId: agent.id,
      days: 7,
      limit: 20,
    }) as {
      excludedRestrictedRuns: number
      metrics: { runCount: number; failedToolCalls: number }
      toolErrorHotspots: Array<{ toolName: string; failCount: number }>
      wheelSpinningRuns: Array<{ runId: string; consecutiveFailCount: number }>
    }

    assert.equal(traceResult.metrics.runCount, 1)
    assert.equal(traceResult.metrics.failedToolCalls, 2)
    assert.equal(traceResult.excludedRestrictedRuns, 1)
    assert.equal(traceResult.toolErrorHotspots[0]?.toolName, 'run_tests')
    assert.equal(traceResult.toolErrorHotspots.some((h) => h.toolName === 'secret_mail_tool'), false)
    assert.equal(traceResult.wheelSpinningRuns[0]?.runId, publicRunId)
    assert.equal(traceResult.wheelSpinningRuns[0]?.consecutiveFailCount, 2)
  } finally {
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.$disconnect()
    await pool.end()
  }
})
