import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { ClientsManagementOperationSchema, sharedAgentDmKey, type AuthorizedActionContext,
  type CommsContactAgentRequest } from '@nessie/schemas'
import { prepareClientsManagementActor } from '../src/services/comms/clients-management-authority.js'
import { clientTaskAgentProject } from '../src/services/comms/client-task-agent-authority.js'
import { outreachWorld } from './outreach-fixture.js'

/**
 * A person's own direct conversation with a shared agent of their team reaches
 * Clients records, watches and client Tasks as that person
 * (docs/standards/disclosure-boundaries/private-conversation-lineage.md →
 * "Own words"). The conversation's key must name them and they must be its only member; anybody else's DM, a DM
 * with a second member and a private channel they are not in stay refused.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const TOOL = 'clients_template_manage'

dbTest('a shared agent reaches Clients management and client Tasks only in the person\'s own DM', async t => {
  const world = await outreachWorld(t)
  const { prisma, seed, deps } = world
  await prisma.toolRegistryEntry.create({ data: { organizationId: seed.organizationId, scopeKey: 'builtin',
    toolId: TOOL, builtin: true, enabled: true, handlerKind: 'builtin', label: TOOL,
    description: 'Isolated management fixture', overview: 'Isolated management fixture', safe: false } })
  const team = await prisma.team.findUniqueOrThrow({ where: { id: seed.teamA }, select: { projectId: true } })
  const agent = await prisma.agent.create({ data: { agentKind: 'shared', name: 'Obchodník',
    organizationId: seed.organizationId, ownerUserId: seed.manager.id, teamId: seed.teamA, visibility: 'team',
    toolPolicy: { [TOOL]: true, clients_tasks: true } } })

  /** A DM key is unique, so a person's DM is one room: a later case sets its members afresh. */
  const dmRoom = async (dmFor: string, members: string[]) => {
    const dmKey = sharedAgentDmKey({ organizationId: seed.organizationId, teamId: seed.teamA, userId: dmFor,
      agentId: agent.id })
    const existing = await prisma.channel.findUnique({ where: { dmKey }, select: { id: true } })
    if (!existing) return null
    await prisma.channelMember.deleteMany({ where: { channelId: existing.id } })
    await prisma.channelMember.createMany({ data: members.map(userId => ({ channelId: existing.id, userId })) })
    return existing
  }

  /** A room the agent is bound to, with one message from `author` as the trigger of a running run. */
  const room = async (input: { dmFor?: string; members: string[]; author?: string; visibility?: 'private' }) => {
    const reused = input.dmFor ? await dmRoom(input.dmFor, input.members) : null
    const channel = reused ?? await prisma.channel.create({ data: {
      label: 'Room', organizationId: seed.organizationId, projectId: team.projectId, teamId: seed.teamA,
      visibility: 'private',
      ...(input.dmFor ? { type: 'dm' as const, dmKey: sharedAgentDmKey({ organizationId: seed.organizationId,
        teamId: seed.teamA, userId: input.dmFor, agentId: agent.id }) } : { slug: `room-${randomUUID()}` }),
      members: { create: input.members.map(userId => ({ userId })) },
    } })
    if (!reused) await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const trigger = await prisma.message.create({ data: { threadId: thread.id, role: 'user',
      userId: input.author ?? seed.manager.id, content: 'Najdi mi prosím kontakt na pana Nováka.' } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
      triggerMessageId: trigger.id, status: 'running' } })
    const actor = world.actor()
    const actorContext: AuthorizedActionContext = { ...actor, actionContext: { ...actor.actionContext,
      agentId: agent.id as never, toolId: TOOL, channelId: channel.id as never } }
    const request: CommsContactAgentRequest = { agentId: agent.id, runId: run.id, actorContext,
      action: ClientsManagementOperationSchema.parse({ operation: 'client_management',
        management: { tool: TOOL, input: { action: 'template_list' } } }) }
    const tasks = () => clientTaskAgentProject(prisma, request, actorContext, thread.id)
    return { manage: () => prepareClientsManagementActor(deps, request, TOOL), tasks }
  }

  const own = await room({ dmFor: seed.manager.id, members: [seed.manager.id] })
  assert.equal((await own.manage()).actor.actorId, seed.manager.id, 'the person\'s own DM is admitted as them')
  assert.equal(await own.tasks(), team.projectId, 'their Task joins the team\'s root project')

  const theirs = await room({ dmFor: seed.responder.id, members: [seed.responder.id] })
  await assert.rejects(theirs.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'another person\'s DM')
  assert.equal(await theirs.tasks(), null)

  const shared = await room({ dmFor: seed.manager.id, members: [seed.manager.id, seed.responder.id] })
  await assert.rejects(shared.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'a second member')
  assert.equal(await shared.tasks(), null)

  const outside = await room({ members: [seed.responder.id] })
  await assert.rejects(outside.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'a private channel they are not in')

  // The person's DM again, with them its only member once more.
  const relayed = await room({ dmFor: seed.manager.id, members: [seed.manager.id], author: seed.responder.id })
  await assert.rejects(relayed.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'a turn somebody else wrote')

  await prisma.agent.update({ where: { id: agent.id }, data: { toolPolicy: { [TOOL]: false, clients_tasks: false } } })
  await assert.rejects(own.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'the grant still decides')
  assert.equal(await own.tasks(), null)
})
