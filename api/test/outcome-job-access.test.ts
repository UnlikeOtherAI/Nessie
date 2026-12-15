import { admitFixtureChatRun } from '../../packages/db/test/admitted-chat-run.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { fingerprintMcpToolDescriptor, mcpToolDescriptorAnnotationsFromMetadata } from '@nessie/mcp-manage'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { recordOutcomeJobAccessBlock } from '@nessie/team-admin'
import { resumeOutcomeJobAccess } from '../src/services/outcome-job-access.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('MCP access wait requires a current exact grant and resumes its checkpoint once', async () => {
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const threadIds: string[] = []
  const organization = await prisma.organization.create({ data: { name: `Outcome access ${suffix}` } })
  const user = await prisma.user.create({ data: {
    email: `outcome-access-${suffix}@test.local`, displayName: 'Requester',
  } })
  try {
    await prisma.organizationMember.create({ data: {
      organizationId: organization.id, userId: user.id, role: 'member',
    } })
    const project = await prisma.project.create({ data: {
      organizationId: organization.id, name: 'Research',
    } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Research team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const homeTeam = await prisma.team.create({ data: {
      projectId: project.id, name: 'Agent home', systemManaged: true,
    } })
    const siblingProject = await prisma.project.create({ data: {
      organizationId: organization.id, name: 'Sibling research',
    } })
    const siblingTeam = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'Sibling team' } })
    await prisma.project.update({ where: { id: siblingProject.id }, data: { teamId: siblingTeam.id } })
    await prisma.projectMember.create({ data: { projectId: siblingProject.id, userId: user.id } })
    await prisma.teamMember.create({ data: { teamId: siblingTeam.id, userId: user.id } })
    const channel = await prisma.channel.create({ data: {
      organizationId: organization.id, projectId: project.id, teamId: homeTeam.id,
      slug: `outcome-access-${suffix}`, label: 'Research', visibility: 'public',
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    threadIds.push(thread.id)
    const siblingChannel = await prisma.channel.create({ data: {
      organizationId: organization.id, projectId: siblingProject.id, teamId: siblingTeam.id,
      slug: `sibling-access-${suffix}`, label: 'Sibling research', visibility: 'public',
    } })
    const siblingThread = await prisma.thread.create({ data: { channelId: siblingChannel.id } })
    threadIds.push(siblingThread.id)
    const agent = await prisma.agent.create({ data: {
      organizationId: organization.id, ownerUserId: user.id, name: 'Researcher',
      projectId: project.id, teamId: team.id,
    } })
    const job = await prisma.outcomeJob.create({ data: {
      organizationId: organization.id, requesterUserId: user.id,
      originThreadId: thread.id, leadAgentId: agent.id,
      title: 'Find the source', outcome: 'A sourced answer', projectId: project.id,
    } })
    const trigger = await prisma.message.create({ data: {
      threadId: thread.id, userId: user.id, role: 'user', content: 'Find the source',
    } })
    const run = await prisma.run.create({ data: {
      threadId: thread.id, agentId: agent.id, outcomeJobId: job.id,
      triggerMessageId: trigger.id, status: 'waiting_input',
    } })
    await admitFixtureChatRun(prisma, run.id)
    await prisma.runCheckpoint.create({ data: {
      sources: { version: 1, links: [], investigationReceipts: [] },
      organizationId: organization.id, runId: run.id, agentId: agent.id,
      threadId: thread.id, reason: 'access_required', note: 'Wait for the source',
    } })
    const catalog = await prisma.mcpCatalogEntry.create({ data: {
      organizationId: organization.id, name: `source-${suffix}`, label: 'Source',
      description: 'Read source data', protocol: 'http', authMethod: 'none', createdBy: user.id,
    } })
    const instance = await prisma.mcpServerInstance.create({ data: {
      organizationId: organization.id, catalogEntryId: catalog.id, installedBy: user.id,
      scopeType: 'project', scopeId: project.id, lifecycleState: 'active',
      requiresExplicitToolGrant: true,
    } })
    const tool = await prisma.toolRegistryEntry.create({ data: {
      organizationId: organization.id, scopeKey: instance.id, toolId: `mcp:${instance.id}:read`,
      label: 'Read source', description: 'Read a source', overview: 'Read a source',
      handlerKind: 'mcp', mcpInstanceId: instance.id, metadata: { requiresExplicitGrant: true },
      inputSchema: { type: 'object' }, transportConfig: { toolName: 'read' },
    } })
    const actor = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
      tenant: { organizationId: organization.id, teamId: team.id },
      actionContext: { requestId: randomUUID(), effectiveUserId: user.id },
    })
    const block = await recordOutcomeJobAccessBlock(prisma, actor, job.id, {
      agentId: agent.id, runId: run.id, operationKey: 'source:read',
      operation: 'Read the source', resourceKind: 'connector_tool',
      resourceId: instance.id, toolId: tool.id, completedEffects: ['selected source'],
    })
    const resume = () => resumeOutcomeJobAccess(prisma, actor, job.id, block.id)
    await assert.rejects(resume(), { code: 'OUTCOME_JOB_ACCESS_STILL_MISSING' })
    const grant = await prisma.toolGrant.create({ data: {
      toolId: tool.id, agentId: agent.id, source: 'agent_override', state: 'allowed',
      config: { descriptorFingerprint: 'sha256:stale' },
    } })
    await assert.rejects(resume(), { code: 'OUTCOME_JOB_ACCESS_STILL_MISSING' })
    const fingerprint = fingerprintMcpToolDescriptor({
      annotations: mcpToolDescriptorAnnotationsFromMetadata(tool.metadata),
      description: tool.description, inputSchema: tool.inputSchema,
      name: 'read', outputSchema: tool.outputSchema,
    })
    await prisma.toolGrant.update({ where: { id: grant.id },
      data: { config: { descriptorFingerprint: fingerprint } } })
    await prisma.mcpServerInstance.update({ where: { id: instance.id }, data: { scopeId: siblingProject.id } })
    await assert.rejects(resume(), { code: 'OUTCOME_JOB_ACCESS_STILL_MISSING' },
      'membership of both teams does not admit a sibling project connector')
    await prisma.mcpServerInstance.update({ where: { id: instance.id }, data: { scopeId: project.id } })
    await prisma.run.update({ where: { id: run.id }, data: { threadId: siblingThread.id } })
    await assert.rejects(resume(), { code: 'OUTCOME_JOB_ACCESS_STILL_MISSING' },
      'the blocked run must belong to the selected team, even if its requester can read both')
    await prisma.run.update({ where: { id: run.id }, data: { threadId: thread.id } })
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId: user.id } } })
    await assert.rejects(resume(), { code: 'OUTCOME_JOB_ACCESS_STILL_MISSING' },
      'an exact tool grant cannot restore revoked team membership')
    assert.equal((await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: run.id } })).consumedByRunId, null)
    assert.equal((await prisma.outcomeJobAccessBlock.findUniqueOrThrow({ where: { id: block.id } })).status, 'waiting')
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    const resumed = await resume()
    assert.ok(resumed.runId)
    const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: run.id } })
    assert.equal(checkpoint.consumedByRunId, resumed.runId)
    assert.match(checkpoint.note, /source:read/)
    assert.match(checkpoint.note, /selected source/)
    assert.equal((await prisma.outcomeJobAccessBlock.findUniqueOrThrow({ where: { id: block.id } })).status,
      'resolved')
    assert.equal((await prisma.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })).status,
      'planning')
    await assert.rejects(resume(), { code: 'OUTCOME_JOB_NOT_ACTIVE' })
  } finally {
    if (threadIds.length) await prisma.queueJob.deleteMany({ where: {
      OR: threadIds.map(threadId => ({ payload: { path: ['threadId'], equals: threadId } })),
    } })
    await prisma.outcomeJob.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  }
})
