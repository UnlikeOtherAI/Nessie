import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { ServerContext } from '../../api/src/lib/server-context.js'
import { triggerResourceApi } from '../../api/test/fixtures/trigger-resource-api.js'
import { seedSessionStartComputer } from '../../api/test/fixtures/session-start-computer.js'
import { registerAgentTodoRoutes } from '../../api/src/routes/agent-todos.js'
import { registerDesignerRoutes } from '../../api/src/routes/designer.js'
import { registerExecutorSessionStartRoutes } from '../../api/src/routes/executor-session-starts.js'
import { registerGlobalAgentRoutes } from '../../api/src/routes/global-agents.js'
import { registerIntegrationHandoffRoutes } from '../../api/src/routes/integrations/handoffs.js'
import { registerMailboxRoutes } from '../../api/src/routes/mailbox.js'
import { openGlobalAgentHome } from '../../api/src/services/global-agent-home.js'
import { ensurePersonalAssistantBootstrap } from '../../api/src/services/personal-assistant.js'
import { AGENT_DESIGNER_BLUEPRINT, ensureDefaultThread, ensureGlobalAgentBootstrap } from '@nessie/team-admin'
import { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'
import { dispatchNextMailboxMessage } from '../src/control/mailbox.js'
import type { MockPipeline } from './pipeline.js'

export const entryKinds = {
  '04.01': 'todo_run_now', '04.04': 'computer_launch', '04.05': 'integration_handoff',
  '04.07': 'board_project_manager', '04.08': 'designer_draft', '04.09': 'mailbox_dispatch',
} as const
export type Entry = keyof typeof entryKinds

export type ExplicitPlacement = {
  channelId: string
  threadId: string
  correlationId: string
  subjectId?: string
  join?: 'todo-subject' | 'accepted-message' | 'board-subject'
}

export async function setupExplicitLaunch(t: TestContext, entry: Entry, pipeline: MockPipeline, server: ServerContext) {
  const executorId = randomUUID()
  if (entry === '04.04') t.after(async () => {
    const { prisma } = pipeline
    const commands = await prisma.executorCommand.findMany({ where: { binding: { executorId } },
      select: { queueJobId: true } })
    await prisma.executorCommand.deleteMany({ where: { binding: { executorId } } })
    await prisma.queueJob.deleteMany({ where: { id: { in: commands.map(command => command.queueJobId) } } })
    await prisma.executorBinding.deleteMany({ where: { executorId } })
    await prisma.executor.deleteMany({ where: { id: executorId } })
  })
  const s = await setupTriggerResources(t, { traceableRestrictedSpace: true })
  const { prisma, scope } = s
  const { organizationId, userId, teamId, projectId, agentId, channelId } = scope
  const role = entry === '04.09' ? 'admin' : 'member'
  if (role === 'admin') await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId, userId } }, data: { role },
  })
  const api = await triggerResourceApi(t, scope, s.authorId, { role, server, register(app, deps) {
    const handlers = { ...deps, realtimeHub: pipeline.deps.realtimeTransport } as typeof deps
    registerAgentTodoRoutes(app, handlers)
    registerExecutorSessionStartRoutes(app, handlers)
    registerIntegrationHandoffRoutes(app, handlers)
    registerGlobalAgentRoutes(app, handlers)
    registerDesignerRoutes(app, handlers)
    registerMailboxRoutes(app, handlers)
  } })
  const boardId = randomUUID()
  if (entry === '04.07') await prisma.board.create({ data: {
    id: boardId, organizationId, projectId, name: 'Synthetic project board', position: 0,
  } })
  await prisma.agent.update({ where: { id: agentId }, data: { todosEnabled: true } })
  const computerBase = '/api/v1/executors/' + executorId + '/coding-sessions'
  if (entry === '04.04') {
    const home = await ensurePersonalAssistantBootstrap(prisma, { organizationId, teamId, userId })
    await seedSessionStartComputer(prisma, {
      agentId: home.agentId, executorId, organizationId, ownerId: userId, teamId,
    })
  }
  if (entry === '04.05') {
    await prisma.productTeamEnablement.create({ data: {
      organizationId, teamId, productSlug: 'buildme', enabled: true,
    } })
    await prisma.productAccountLink.create({ data: {
      organizationId, userId, productSlug: 'buildme', status: 'linked',
    } })
  }
  const post = (path: string, body: Record<string, unknown>) => api.request('POST', path, body)
  const freezePlacement = async (
    correlationId: string, rejected = false, sourcePage = s.restrictedPage.id,
  ): Promise<ExplicitPlacement> => {
    if (entry === '04.01') {
      const threadId = await ensureDefaultThread(prisma, channelId)
      const created = await post('/api/v1/agents/' + agentId + '/todos', {
        title: 'Read the synthetic document ' + correlationId,
        steps: [{ key: 'read', title: 'Read the document', instructions: 'Read the selected synthetic page ' + sourcePage }],
      })
      assert.equal(created.status, 201, created.body)
      const subjectId = JSON.parse(created.body).data.id as string
      return { channelId, threadId, correlationId, subjectId, join: 'todo-subject' }
    }
    if (entry === '04.05') {
      const home = await ensurePersonalAssistantBootstrap(prisma, { organizationId, teamId, userId })
      return { channelId: home.channelId, threadId: home.threadId, correlationId,
        subjectId: home.threadId, join: 'accepted-message' }
    }
    if (entry === '04.07') {
      const home = await openGlobalAgentHome(prisma, { organizationId, teamId, userId, slug: 'project-manager' })
      assert.ok(home)
      const board = await prisma.board.create({ data: {
        organizationId, projectId, name: 'Synthetic board ' + correlationId, position: 0,
      } })
      return { channelId: home.channel.id, threadId: home.threadId, correlationId,
        subjectId: board.id, join: 'board-subject' }
    }
    if (entry === '04.08') {
      const home = await ensureGlobalAgentBootstrap(prisma, {
        blueprint: AGENT_DESIGNER_BLUEPRINT, organizationId, teamId, userId,
      })
      return { channelId: home.channelId, threadId: home.threadId, correlationId }
    }
    assert.equal(entry, '04.09')
    if (rejected) return { channelId, threadId: randomUUID(), correlationId }
    const thread = await prisma.thread.create({ data: { channelId } })
    return { channelId, threadId: thread.id, correlationId }
  }
  const launch = async (state: string, denied = false, sourcePage = s.restrictedPage.id, placement?: ExplicitPlacement) => {
    const instruction = 'Read the selected synthetic page ' + sourcePage
      + (placement ? ' Synthetic occurrence ' + placement.correlationId : '')
    switch (entry) {
      case '04.01': {
        if (placement?.subjectId) return post('/api/v1/agents/' + agentId + '/todos/' + placement.subjectId + '/run', {
          channelId: placement.channelId,
        })
        const created = await post('/api/v1/agents/' + agentId + '/todos', {
          title: 'Read the synthetic document ' + state,
          steps: [{ key: 'read', title: 'Read the document', instructions: instruction }],
        })
        assert.equal(created.status, 201, created.body)
        return post('/api/v1/agents/' + agentId + '/todos/' + JSON.parse(created.body).data.id + '/run', {
          channelId: denied ? randomUUID() : channelId,
        })
      }
      case '04.04': {
        await prisma.executor.update({ where: { id: executorId }, data: { lastSeenAt: new Date() } })
        return post(computerBase + '/starts', { id: randomUUID(), root: denied ? 'unreported' : 'nessie',
          prompt: 'Inspect the synthetic fixture', message: 'Start the fixture session.' })
      }
      case '04.05':
        if (denied) await prisma.productAccountLink.deleteMany({ where: {
          organizationId, userId, productSlug: 'buildme',
        } })
        return post('/api/v1/integrations/products/buildme/project-handoff', {})
      case '04.07':
        return post(`/api/v1/messaging/projects/${projectId}/boards/${denied ? randomUUID() : placement?.subjectId ?? boardId}/project-manager`, {})
      case '04.08':
        if (denied) await prisma.teamMember.delete({ where: { teamId_userId: { teamId, userId } } })
        return post('/api/v1/agents/designer/continue-in-chat', { messages: [{ role: 'user', content: instruction }], formState: {
          name: 'Synthetic design ' + state, model: 'mock-model', provider: 'openai', role: 'assistant',
          systemPrompt: 'Read the synthetic fixture', tools: {},
        } })
      case '04.09': {
        const threadId = placement?.threadId ?? (await prisma.thread.create({ data: { channelId } })).id
        const response = await post('/api/v1/comms/mailbox', { body: instruction, toAgentId: agentId,
          threadId: denied ? placement?.threadId ?? randomUUID() : threadId,
          correlationId: placement?.correlationId ?? randomUUID() })
        if (response.status === 201) assert.equal(await dispatchNextMailboxMessage(prisma,
          pipeline.deps.realtimeTransport, s.admission, JSON.parse(response.body).data.id), true)
        return response
      }
    }
  }
  return { ...s, api, launch, freezePlacement, executorId, computerBase }
}
