import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { ClientsManagementOperationSchema, type AuthorizedActionContext,
  type CommsContactAgentRequest } from '@nessie/schemas'
import { ensureSharedAgentDm } from '@nessie/team-admin'
import { prepareClientsManagementActor } from '../src/services/comms/clients-management-authority.js'
import { clientTaskAgentProject } from '../src/services/comms/client-task-agent-authority.js'
import { outreachWorld } from './outreach-fixture.js'

/**
 * A person's own direct conversation with a shared agent of their team reaches
 * Clients records, watches and client Tasks as that person
 * (docs/standards/disclosure-boundaries/private-conversation-lineage.md → "Other rules that stay").
 * The conversation's key must name them; anybody else's DM and a private channel they are not in
 * stay refused. A DM with a second member cannot exist — the database holds a shared agent's DM to exactly the
 * person its key names (migration `20261012200000_shared_agent_dm_single_member`) — so the authorities' own
 * sole-member check is proved against a fake in `clients-direct-conversation-members.test.ts`.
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

  /** The person's DM with the agent, made the way the product makes it: keyed to them, them its one member. */
  const dmOf = (userId: string) => ensureSharedAgentDm(prisma, { agentId: agent.id, agentName: agent.name,
    organizationId: seed.organizationId, projectId: team.projectId, teamId: seed.teamA, userId })

  /** A private project channel the agent is bound to, with `members` and no DM key. */
  const privateChannel = async (members: string[]) => {
    const channel = await prisma.channel.create({ data: { label: 'Room', slug: `room-${randomUUID()}`,
      organizationId: seed.organizationId, projectId: team.projectId, teamId: seed.teamA, visibility: 'private',
      members: { create: members.map(userId => ({ userId })) } } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    return channel.id
  }

  /** A new thread in `channelId` with one message from `author` as the trigger of a running run. */
  const turn = async (channelId: string, author = seed.manager.id) => {
    const thread = await prisma.thread.create({ data: { channelId } })
    const trigger = await prisma.message.create({ data: { threadId: thread.id, role: 'user',
      userId: author, content: 'Najdi mi prosím kontakt na pana Nováka.' } })
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
      triggerMessageId: trigger.id, status: 'running' } })
    const actor = world.actor()
    const actorContext: AuthorizedActionContext = { ...actor, actionContext: { ...actor.actionContext,
      agentId: agent.id as never, toolId: TOOL, channelId: channelId as never } }
    const request: CommsContactAgentRequest = { agentId: agent.id, runId: run.id, actorContext,
      action: ClientsManagementOperationSchema.parse({ operation: 'client_management',
        management: { tool: TOOL, input: { action: 'template_list' } } }) }
    const tasks = () => clientTaskAgentProject(prisma, request, actorContext, thread.id)
    return { manage: () => prepareClientsManagementActor(deps, request, TOOL), tasks }
  }

  const ownDm = await dmOf(seed.manager.id)
  const own = await turn(ownDm)
  assert.equal((await own.manage()).actor.actorId, seed.manager.id, 'the person\'s own DM is admitted as them')
  assert.equal(await own.tasks(), team.projectId, 'their Task joins the team\'s root project')

  const theirs = await turn(await dmOf(seed.responder.id))
  await assert.rejects(theirs.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'another person\'s DM')
  assert.equal(await theirs.tasks(), null)

  const outside = await turn(await privateChannel([seed.responder.id]))
  await assert.rejects(outside.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'a private channel they are not in')

  // The person's own DM, on a turn somebody else wrote.
  const relayed = await turn(ownDm, seed.responder.id)
  await assert.rejects(relayed.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'a turn somebody else wrote')

  await prisma.agent.update({ where: { id: agent.id }, data: { toolPolicy: { [TOOL]: false, clients_tasks: false } } })
  await assert.rejects(own.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'the grant still decides')
  assert.equal(await own.tasks(), null)
})
