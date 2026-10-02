import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createFileService, getStorage } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerAgentRoutes } from '../src/routes/agents.js'
import { updateAgentRecord } from '../src/services/agent-management.js'
import {
  AGENT_EDIT_AUTHORITY_ERROR_CODES,
  AgentEditAuthorityError,
  AGENT_TODO_ERROR_CODES,
  AgentTodoError,
  AGENT_MANAGEMENT_ERROR_CODES,
  AgentManagementError,
  archiveAgentTodoTemplate,
  validateTodoTemplateTriggerConfig,
} from '@nessie/team-admin'
import { editorFor, templateSteps, withAgentTodoDatabase } from './agent-todos-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('POST /api/agents persists todosEnabled through the route', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    const storagePath = await mkdtemp(join(tmpdir(), 'nessie-agent-todos-'))
    const actorContext: AuthorizedActionContext = {
      actor: { actorId: value.userId, actorType: 'user', roles: value.original.session.claims.roles },
      actionContext: { uoaIdentity: value.original.session.claims.uoaIdentity,
        requestId: `agent-todos-create-${value.agentId}` },
      tenant: { organizationId: value.organizationId, teamId: value.teamId,
        projectId: value.projectId },
    }
    const app = Fastify({ logger: false })
    let createdAgentId: string | undefined
    registerAgentRoutes(app, {
      config: { model: {} },
      createAgentVisibilityScope: () => ({}),
      fileService: createFileService({
        maxUploadBytes: 1024 * 1024,
        prisma: value.original.prisma,
        storage: getStorage({ localPath: storagePath, provider: 'filesystem' }),
      }),
      getChannelIfMember: async () => null,
      isAgentAccessibleToActor: async () => false,
      prisma: value.original.prisma,
      requireActorContext: () => actorContext,
      requireOrgAdmin: () => true,
    } as unknown as Parameters<typeof registerAgentRoutes>[1])

    try {
      const response = await value.runAs(() => app.inject({
        method: 'POST',
        payload: {
          avatarAttachmentId: value.avatarAttachmentId,
          name: 'Route-created to-do agent',
          todosEnabled: true,
        },
        url: '/api/agents',
      }))

      assert.equal(response.statusCode, 201)
      const created = response.json().data as { id: string; todosEnabled: boolean }
      createdAgentId = created.id
      assert.equal(created.todosEnabled, true)
      const row = await prisma.agent.findUnique({
        select: { todosEnabled: true },
        where: { id: created.id },
      })
      assert.equal(row?.todosEnabled, true)
    } finally {
      await app.close()
      if (createdAgentId) {
        await value.original.run(() => value.original.prisma.agent.delete({ where: { id: createdAgentId } }))
      }
      await rm(storagePath, { force: true, recursive: true })
    }
  })
})
dbTest('a shared agent update persists and returns todosEnabled', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    const updated = await value.runAs(() => updateAgentRecord(value.original.prisma, value.agentId, editorFor(value), {
      organizationId: value.organizationId,
      todosEnabled: true,
    }))

    assert.equal(updated?.todosEnabled, true)
    const row = await prisma.agent.findUnique({
      where: { id: value.agentId },
      select: { todosEnabled: true },
    })
    assert.equal(row?.todosEnabled, true)
  })
})

dbTest('a system-managed agent update is refused outright, not silently pinned', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    await prisma.agent.update({
      where: { id: value.agentId },
      data: { systemManaged: true, todosEnabled: true },
    })

    // The service used to pin the protected columns from the existing row and
    // return happily; only route invisibility kept a blueprint-managed agent out
    // of reach. It now refuses in words, for an organization owner too.
    await assert.rejects(
      () => value.runAs(() => updateAgentRecord(value.original.prisma, value.agentId, editorFor(value), {
        organizationId: value.organizationId,
        todosEnabled: false,
      })),
      (error: unknown) => error instanceof AgentEditAuthorityError
        && error.code === AGENT_EDIT_AUTHORITY_ERROR_CODES.SYSTEM_IMMUTABLE,
    )

    const row = await prisma.agent.findUnique({
      where: { id: value.agentId },
      select: { todosEnabled: true },
    })
    assert.equal(row?.todosEnabled, true)
  })
})

dbTest('an enabled schedule blocks template archive and disabling to-dos until it is paused', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    await prisma.agent.update({ where: { id: value.agentId }, data: { todosEnabled: true } })
    const template = await prisma.agentTodoTemplate.create({
      data: {
        agentId: value.agentId,
        authorType: 'user',
        name: 'Scheduled template',
        organizationId: value.organizationId,
        status: 'active',
        steps: templateSteps,
      },
    })
    const trigger = await prisma.agentTrigger.create({
      data: {
        agentId: value.agentId,
        config: { todoTemplateId: template.id },
        type: 'interval',
      },
    })

    await assert.rejects(
      () => value.runAs(() => archiveAgentTodoTemplate(value.original.prisma, {
        agentId: value.agentId,
        organizationId: value.organizationId,
        templateId: template.id,
      })),
      (error: unknown) => error instanceof AgentTodoError
        && error.code === AGENT_TODO_ERROR_CODES.TEMPLATE_IN_USE,
    )
    await assert.rejects(
      () => value.runAs(() => updateAgentRecord(value.original.prisma, value.agentId, editorFor(value), {
        organizationId: value.organizationId,
        todosEnabled: false,
      })),
      (error: unknown) => error instanceof AgentManagementError
        && error.code === AGENT_MANAGEMENT_ERROR_CODES.TODOS_IN_USE,
    )

    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: false } })
    const archived = await value.runAs(() => archiveAgentTodoTemplate(value.original.prisma, {
      agentId: value.agentId,
      organizationId: value.organizationId,
      templateId: template.id,
    }))
    assert.equal(archived?.status, 'archived')
    const disabled = await value.runAs(() => updateAgentRecord(value.original.prisma, value.agentId, editorFor(value), {
      organizationId: value.organizationId,
      todosEnabled: false,
    }))
    assert.equal(disabled?.todosEnabled, false)
  })
})

dbTest('scheduled to-do trigger config accepts only this agent\'s active template while to-dos are enabled', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    await prisma.agent.update({ where: { id: value.agentId }, data: { todosEnabled: true } })
    const active = await prisma.agentTodoTemplate.create({
      data: {
        agentId: value.agentId,
        authorType: 'user',
        name: 'Active template',
        organizationId: value.organizationId,
        status: 'active',
        steps: templateSteps,
      },
    })
    const foreign = await prisma.agentTodoTemplate.create({
      data: {
        agentId: value.otherAgentId,
        authorType: 'user',
        name: 'Foreign template',
        organizationId: value.organizationId,
        status: 'active',
        steps: templateSteps,
      },
    })
    const archived = await prisma.agentTodoTemplate.create({
      data: {
        agentId: value.agentId,
        authorType: 'user',
        name: 'Archived template',
        organizationId: value.organizationId,
        status: 'archived',
        steps: templateSteps,
      },
    })

    assert.equal(await value.runAs(() => validateTodoTemplateTriggerConfig(value.original.prisma, value.agentId, {
      todoTemplateId: active.id,
    })), true)
    for (const todoTemplateId of [randomUUID(), foreign.id, archived.id]) {
      assert.equal(await value.runAs(() => validateTodoTemplateTriggerConfig(value.original.prisma, value.agentId, {
        todoTemplateId,
      })), false)
    }
    await prisma.agent.update({ where: { id: value.agentId }, data: { todosEnabled: false } })
    assert.equal(await value.runAs(() => validateTodoTemplateTriggerConfig(value.original.prisma, value.agentId, {
      todoTemplateId: active.id,
    })), false)
  })
})
