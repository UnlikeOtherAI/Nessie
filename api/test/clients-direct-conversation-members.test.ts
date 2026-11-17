import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { ClientsManagementOperationSchema, sharedAgentDmKey, type AuthorizedActionContext,
  type CommsContactAgentRequest } from '@nessie/schemas'
import { prepareClientsManagementActor } from '../src/services/comms/clients-management-authority.js'
import { clientTaskAgentProject } from '../src/services/comms/client-task-agent-authority.js'

/**
 * A person's DM with a shared agent admits them only while they are its one member. The database already holds
 * such a DM to exactly that person (migration `20261012200000_shared_agent_dm_single_member`), so a DM with a
 * second member cannot be built in Postgres; the authorities check the live membership themselves anyway, and
 * this proves that check against a fake. One member is the near miss: it passes the room check and stops only
 * at the absent human-authority admission.
 */

const TOOL = 'clients_template_manage'

const world = (members: string[]) => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const userId = members[0]!
  const agentId = randomUUID()
  const threadId = randomUUID()
  const channelId = randomUUID()
  const projectId = randomUUID()
  const toolPolicy = { [TOOL]: true, clients_tasks: true }
  const channel = { type: 'dm', systemChannelType: null, projectId, visibility: 'private',
    dmKey: sharedAgentDmKey({ organizationId, teamId, userId, agentId }),
    members: members.map(member => ({ userId: member })) }
  const prisma = {
    run: { findFirst: async () => ({ threadId, agent: { agentKind: 'shared', systemManaged: false, teamId,
      visibility: 'team', toolPolicy }, triggerMessage: { role: 'user', userId, agentId: null,
      onBehalfOfUserId: null, metadata: null, threadId } }) },
    toolRegistryEntry: { findUnique: async () => ({ enabled: true }) },
    thread: { findFirst: async () => ({ channelId, channel }) },
    agent: { findUnique: async () => ({ toolPolicy }) },
    team: { findUnique: async () => ({ projectId }) },
  }
  const actorContext = { actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId, teamId },
    actionContext: { requestId: randomUUID(), agentId, toolId: TOOL, channelId } } as unknown as AuthorizedActionContext
  const request: CommsContactAgentRequest = { agentId, runId: randomUUID(), actorContext,
    action: ClientsManagementOperationSchema.parse({ operation: 'client_management',
      management: { tool: TOOL, input: { action: 'template_list' } } }) }
  return {
    projectId,
    manage: () => prepareClientsManagementActor({ prisma: prisma as never }, request, TOOL),
    tasks: () => clientTaskAgentProject(prisma as never, request, actorContext, threadId),
  }
}

test('a DM keyed to the person admits them only while they are its one member', async () => {
  const alone = world([randomUUID()])
  await assert.rejects(alone.manage(), /AUTHORIZATION_UNAVAILABLE/, 'the sole member passes the room check')
  assert.equal(await alone.tasks(), alone.projectId)

  const shared = world([randomUUID(), randomUUID()])
  await assert.rejects(shared.manage(), /CLIENTS_MANAGEMENT_FORBIDDEN/, 'a second member')
  assert.equal(await shared.tasks(), null)
})
