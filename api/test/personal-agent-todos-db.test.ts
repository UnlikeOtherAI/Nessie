import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  createAgentTodoFromTemplate, ensureGlobalAgentBootstrap, getGlobalAgentBlueprint,
  listAgentTodoItems, loadAgentTodoPromptFacts, startAgentTodoForRun, updateAgentTodoStep,
  validateTodoTemplateTriggerConfig,
} from '@nessie/team-admin'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import {
  activeTemplatePayload, cleanupAgentTodoRoutes, createAgentTodoRouteApp, seedAgentTodoRoutes,
} from './agent-todo-route-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const slug of [null, 'agent-designer', 'dashboard-designer']) {
  dbTest(`${slug ?? 'Personal Assistant'}: shared blueprint has isolated principal inventories and mutations`, async () => {
    const prisma = new PrismaClient()
    const seed = await seedAgentTodoRoutes(prisma)
    const member = createAgentTodoRouteApp(prisma, seed, 'member')
    const owner = createAgentTodoRouteApp(prisma, seed, 'owner')
    try {
      const homeFor = (userId: string) => slug
        ? ensureGlobalAgentBootstrap(prisma, {
          blueprint: getGlobalAgentBlueprint(slug)!, organizationId: seed.organizationId, teamId: seed.teamId, userId,
        })
        : ensurePersonalAssistantBootstrap(prisma, { organizationId: seed.organizationId, teamId: seed.teamId, userId })
      const mine = await homeFor(seed.memberId)
      const theirs = await homeFor(seed.ownerId)
      assert.equal(mine.agentId, theirs.agentId)
      assert.notEqual(mine.channelId, theirs.channelId)
      const agentId = mine.agentId
      assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).todosEnabled, true)
      const templatesUrl = `/api/v1/agents/${agentId}/todo-templates`
      const todosUrl = `/api/v1/agents/${agentId}/todos`
      const saved = await member.inject({ method: 'POST', url: templatesUrl, payload: activeTemplatePayload })
      assert.equal(saved.statusCode, 201, saved.body)
      const template = saved.json().data
      const otherSaved = await owner.inject({ method: 'POST', url: templatesUrl,
        payload: { ...activeTemplatePayload, name: 'Other principal checklist' } })
      assert.equal(otherSaved.statusCode, 201, otherSaved.body)
      const otherTemplate = otherSaved.json().data
      assert.deepEqual((await member.inject({ method: 'GET', url: templatesUrl })).json().data.map(
        (row: { id: string }) => row.id), [template.id])
      assert.deepEqual((await owner.inject({ method: 'GET', url: templatesUrl })).json().data.map(
        (row: { id: string }) => row.id), [otherTemplate.id])
      const created = await member.inject({ method: 'POST', url: todosUrl,
        payload: { templateId: template.id } })
      assert.equal(created.statusCode, 201, created.body)
      const todo = created.json().data
      const memberCatalogue = await member.inject({ method: 'GET', url: `${todosUrl.replace('/todos', '')}/todo-items` })
      const ownerCatalogue = await owner.inject({ method: 'GET', url: `${todosUrl.replace('/todos', '')}/todo-items` })
      assert.deepEqual(memberCatalogue.json().data.map((row: { kind: string }) => row.kind).sort(), ['template', 'todo'])
      assert.equal(memberCatalogue.json().meta.total, 2)
      assert.deepEqual(ownerCatalogue.json().data.map((row: { kind: string }) => row.kind), ['template'])
      assert.equal(ownerCatalogue.json().meta.total, 1)
      assert.equal((await owner.inject({ method: 'GET', url: `${templatesUrl}/${template.id}` })).statusCode, 404)
      const unscoped = await listAgentTodoItems(prisma, {
        agentId, organizationId: seed.organizationId, teamId: seed.teamId, limit: 25,
      })
      assert.equal(unscoped.meta.total, 0)
      assert.deepEqual(unscoped.data, [])
      for (const url of [`${todosUrl}/${todo.id}`, `/api/v1/agents/todos/${todo.id}`]) {
        assert.equal((await owner.inject({ method: 'GET', url })).statusCode, 404)
      }
      assert.deepEqual((await owner.inject({ method: 'GET', url: todosUrl })).json().data, [])
      assert.equal((await owner.inject({ method: 'POST', url: `${todosUrl}/${todo.id}/cancel`, payload: {} })).statusCode, 404)
      assert.equal((await owner.inject({ method: 'POST', url: `${todosUrl}/${todo.id}/steps/collect-evidence`,
        payload: { status: 'completed' } })).statusCode, 404)
      assert.equal((await owner.inject({ method: 'POST', url: `${templatesUrl}/${template.id}/archive`, payload: {} })).statusCode, 404)
      assert.equal((await owner.inject({ method: 'PUT', url: `${templatesUrl}/${template.id}`,
        payload: { name: 'Stolen template', version: template.version } })).statusCode, 404)
      assert.equal((await owner.inject({ method: 'POST', url: todosUrl,
        payload: { templateId: template.id } })).statusCode, 409)
      assert.equal((await member.inject({ method: 'POST', url: `${todosUrl}/${todo.id}/run`,
        payload: { channelId: seed.channelId } })).statusCode, 404)
      const scope = { agentId, organizationId: seed.organizationId, principalUserId: seed.memberId, teamId: seed.teamId }
      const facts = await loadAgentTodoPromptFacts(prisma, scope)
      assert.deepEqual(facts.activeTemplates.map((row) => row.id), [template.id])
      assert.deepEqual(facts.openInstances.map((row) => row.id), [todo.id])
      const missingPrincipal = await loadAgentTodoPromptFacts(prisma, {
        agentId, organizationId: seed.organizationId, teamId: seed.teamId,
      })
      assert.equal(missingPrincipal.openInstanceCount, 0)
      assert.equal(missingPrincipal.activeTemplateCount, 0)
      await assert.rejects(prisma.agentTodoTemplate.update({ where: { id: template.id },
        data: { principalUserId: seed.ownerId } }), /agent_todo_scope_immutable/)
      await assert.rejects(prisma.agentTodo.create({ data: {
        agentId, organizationId: seed.organizationId, principalUserId: seed.ownerId, teamId: seed.teamId,
        templateId: template.id, title: 'Cross-person copy',
      } }), /agent_todo_template_scope_mismatch/)
      await assert.rejects(prisma.agentTodo.create({ data: {
        agentId, organizationId: seed.organizationId, teamId: seed.teamId, title: 'Missing principal',
      } }), /agent_todo_principal_required/)
      const run = await prisma.run.create({ data: {
        agentId, threadId: mine.threadId, status: 'running',
      } })
      await assert.rejects(startAgentTodoForRun(prisma, {
        ...scope, principalUserId: seed.ownerId, runId: run.id, threadId: theirs.threadId, todoId: todo.id,
      }), /To-do not found/)
      const adopted = await startAgentTodoForRun(prisma, {
        ...scope, runId: run.id, threadId: mine.threadId, todoId: todo.id,
      })
      assert.equal(adopted.activeRunId, run.id)
      await assert.rejects(updateAgentTodoStep(prisma, {
        ...scope, principalUserId: seed.ownerId, actor: { id: agentId, type: 'agent' },
        todoId: todo.id, key: 'collect-evidence', status: 'completed', requiredLiveRunId: run.id,
      }), /not actively owned/)
      const progress = await updateAgentTodoStep(prisma, {
        ...scope, actor: { id: agentId, type: 'agent' }, todoId: todo.id,
        key: 'collect-evidence', status: 'completed', requiredLiveRunId: run.id,
      })
      assert.equal(progress.steps[0]?.status, 'completed')
      assert.equal(progress.steps[1]?.status, 'pending')
      await assert.rejects(createAgentTodoFromTemplate(prisma, {
        ...scope, principalUserId: seed.ownerId, createdByUserId: seed.ownerId, templateId: template.id,
      }), /not an active template/)
      if (!slug) {
        const launchOrigin = { organizationId: seed.organizationId, teamId: seed.teamId, userId: seed.memberId }
        assert.equal(await validateTodoTemplateTriggerConfig(prisma, agentId,
          { todoTemplateId: template.id, launchOrigin }), true)
        assert.equal(await validateTodoTemplateTriggerConfig(prisma, agentId,
          { todoTemplateId: otherTemplate.id, launchOrigin }), false)
        assert.equal(await validateTodoTemplateTriggerConfig(prisma, agentId,
          { todoTemplateId: template.id }), false)
      }
    } finally {
      await member.close()
      await owner.close()
      await cleanupAgentTodoRoutes(prisma, seed)
      await prisma.$disconnect()
    }
  })
}
