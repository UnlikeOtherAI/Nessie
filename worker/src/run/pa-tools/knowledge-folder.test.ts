import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareLocalFixtureActor } from '../local-human-authority.fixture.js'
import { dispatchKbTool } from '../kb-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { builtinCatalogOperations, createRunToolCatalog } from '../tool-catalog-adapter.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'

test('folder creation is a discoverable effectful Documents operation', () => {
  const definition = BUILTIN_TOOL_DEFINITIONS.find(tool => tool.id === 'kb_folder_create')!
  assert.ok(definition)
  assert.equal(definition.safe, false)
  const operation = builtinCatalogOperations([definition])[0]!
  assert.equal(operation.capabilityId, 'knowledge')
  const catalog = createRunToolCatalog({ builtins: [definition], mcpToolset: { entries: [] } as never,
    executorDescriptors: [] })
  assert.equal(catalog.execute({ action: 'load', operationIds: ['kb_folder_create'] }).success, true)
  assert.ok(catalog.snapshot().descriptors.some(item => item.toolName === 'kb_folder_create'))
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('folder dispatch keeps original human authority and returns a real nested Documents link', async t => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `folder-tool-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@folder.test`, displayName: 'Folder writer' } })
  const userIds = [user.id]
  let successful = false
  t.after(async () => {
    try {
      if (successful) {
        await prisma.organization.delete({ where: { id: org.id } })
        await prisma.user.deleteMany({ where: { id: { in: userIds } } })
      } else t.diagnostic(`Retained folder tool fixture organization: ${org.id}`)
    } finally { await prisma.$disconnect() }
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Sales', visibility: 'protected' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Sales team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'admin' } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, name: 'Sales coordinator', visibility: 'team' } })
  const channel = await prisma.channel.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, label: 'Sales research', slug: 'sales-research', visibility: 'public', type: 'standard' } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const space = await prisma.knowledgeSpace.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, visibility: 'project', name: 'Sales Docs', createdBy: user.id } })
  const actor = await prepareLocalFixtureActor(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id, projectId: project.id },
    actionContext: { requestId: 'folder-test' },
  }))
  const context = { prisma, actorContext: actor, agentId: agent.id,
    consumedSources: createConsumedSourceSink(),
    channel: { id: channel.id, organizationId: org.id, projectId: project.id, owningTeamId: team.id },
    run: { id: randomUUID(), threadId: randomUUID(), originatingUserId: user.id },
  } as unknown as BuiltinToolRuntimeContext
  const publicSources = () => {
    const sink = createConsumedSourceSink()
    sink.add({ scopeType: 'project', scopeId: project.id })
    sink.add({ scopeType: 'agent', scopeId: agent.id })
    return sink
  }
  context.consumedSources = publicSources()
  const root = await dispatchKbTool('kb_folder_create', { spaceId: space.id, title: 'Company research' }, context, '')
  assert.equal(root?.success, true, JSON.stringify(root))
  assert.ok(context.consumedSources?.list().some(scope => scope.scopeType === 'project' && scope.scopeId === project.id))
  const parent = await prisma.knowledgePage.findFirstOrThrow({ where: { spaceId: space.id, title: 'Company research' } })
  const args = { spaceId: space.id, parentPageId: parent.id, title: 'Wellness — CZ_1079439' }
  const created = await dispatchKbTool('kb_folder_create', args, context, '')
  assert.equal(created?.success, true, JSON.stringify(created))
  const folder = await prisma.knowledgePage.findFirstOrThrow({ where: { parentPageId: parent.id, title: args.title } })
  assert.ok(created?.output.includes(`/knowledge-base/spaces/${space.id}?pageId=${folder.id}`))
  assert.equal((await dispatchKbTool('kb_folder_create', args, context, ''))?.success, true)
  assert.equal(await prisma.knowledgePage.count({ where: { parentPageId: parent.id, title: args.title } }), 1)
  context.consumedSources.add({ scopeType: 'user', scopeId: user.id })
  const privateDraft = await dispatchKbTool('kb_folder_create', { ...args, title: 'Private draft fact' }, context, '')
  assert.equal(privateDraft?.success, false, 'versionless folder names cannot publish a private draft source')
  context.consumedSources = publicSources()
  context.consumedSources.addPrivateConversationSource({ sourceAuthorUserId: user.id, sourceChannelId: randomUUID() })
  const privateConversation = await dispatchKbTool('kb_folder_create', {
    ...args, title: 'Private conversation fact',
  }, context, '')
  assert.equal(privateConversation?.success, false, 'private conversation authors remain private')
  assert.equal(await prisma.knowledgePage.count({ where: { spaceId: space.id,
    title: { in: ['Private draft fact', 'Private conversation fact'] } } }), 0)
  const extraReader = await prisma.user.create({ data: {
    email: `${randomUUID()}@folder.test`, displayName: 'Former project member',
  } })
  userIds.push(extraReader.id)
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: extraReader.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: extraReader.id, role: 'member' } })
  const privateAgent = await prisma.agent.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, name: 'Private source', visibility: 'private', ownerUserId: user.id } })
  await prisma.knowledgeSpace.update({ where: { id: space.id }, data: { createdBy: extraReader.id } })
  for (const source of ['project', 'agent'] as const) {
    context.consumedSources = createConsumedSourceSink()
    context.consumedSources.add({ scopeType: source, scopeId: source === 'project' ? project.id : privateAgent.id })
    const refused = await dispatchKbTool('kb_folder_create', {
      ...args, title: `Former member ${source} fact`,
    }, context, '')
    assert.equal(refused?.success, false, 'a space creator outside the project remains an extra document reader')
  }
  await prisma.knowledgeSpace.update({ where: { id: space.id }, data: { createdBy: user.id } })
  const inheritedShare = await prisma.knowledgePageShare.create({ data: { organizationId: org.id,
    pageId: parent.id, spaceId: space.id, granteeUserId: extraReader.id, grantedByUserId: user.id, access: 'view' } })
  context.consumedSources = publicSources()
  assert.equal((await dispatchKbTool('kb_folder_create', {
    ...args, title: 'Inherited share project fact',
  }, context, ''))?.success, false, 'an inherited folder share cannot bypass the publication audience')
  assert.equal(await prisma.knowledgePage.count({ where: { spaceId: space.id, title: { in: [
    'Former member project fact', 'Former member agent fact', 'Inherited share project fact',
  ] } } }), 0)
  await prisma.knowledgePageShare.delete({ where: { id: inheritedShare.id } })
  context.consumedSources = publicSources()
  assert.equal((await dispatchKbTool('kb_folder_create', {
    ...args, title: 'Public-source control',
  }, context, ''))?.success, true, 'the ordinary protected Sales project remains usable')
  await prisma.project.update({ where: { id: project.id }, data: { visibility: 'public' } })
  context.consumedSources = createConsumedSourceSink()
  context.consumedSources.add({ scopeType: 'agent', scopeId: privateAgent.id })
  assert.equal((await dispatchKbTool('kb_folder_create', {
    ...args, title: 'Public project private fact',
  }, context, ''))?.success, false, 'a public project includes team readers outside ProjectMember')
  assert.equal(await prisma.knowledgePage.count({ where: {
    spaceId: space.id, title: 'Public project private fact',
  } }), 0)
  context.consumedSources = publicSources()
  assert.equal((await dispatchKbTool('kb_folder_create', {
    ...args, title: 'Public project safe control',
  }, context, ''))?.success, true, 'public project sources and team-visible agents remain usable')
  const unboundAgent = await prisma.agent.create({ data: { organizationId: org.id, projectId: project.id,
    teamId: team.id, name: 'Unbound team source', visibility: 'team' } })
  await prisma.knowledgeSpace.update({ where: { id: space.id }, data: { visibility: 'organization' } })
  context.consumedSources = createConsumedSourceSink()
  context.consumedSources.add({ scopeType: 'agent', scopeId: unboundAgent.id })
  assert.equal((await dispatchKbTool('kb_folder_create', {
    ...args, title: 'Unbound agent fact',
  }, context, ''))?.success, false, 'the conservative floor also checks actual agent reach')
  assert.equal(await prisma.knowledgePage.count({ where: { spaceId: space.id, title: 'Unbound agent fact' } }), 0)
  context.consumedSources = createConsumedSourceSink()
  context.consumedSources.add({ scopeType: 'agent', scopeId: agent.id })
  assert.equal((await dispatchKbTool('kb_folder_create', {
    ...args, title: 'Reachable agent floor control',
  }, context, ''))?.success, true, 'public channel reach proves the conservative team audience')
  context.consumedSources = publicSources()
  context.actorContext = JSON.parse(JSON.stringify(actor))
  const denied = await dispatchKbTool('kb_folder_create', { ...args, title: 'No proof' }, context, '')
  assert.equal(denied?.success, false)
  assert.equal(await prisma.knowledgePage.count({ where: { spaceId: space.id, title: 'No proof' } }), 0)
  successful = true
})
