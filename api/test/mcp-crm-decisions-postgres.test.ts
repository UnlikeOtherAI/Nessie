import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import { createCrmNativeDecisions } from '../src/services/comms/crm-records/native-decisions.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { actorFor, routeApp, seedParkedDeepCrmApproval, withDeepCrmSeed } from './deepcrm-postgres-fixture.js'

withDeepCrmSeed('public MCP native CRM decisions preserve exact human, role and team predicates', async s => {
  await s.prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  const otherProject = await s.prisma.project.create({ data: { organizationId: s.organizationId,
    teamId: s.otherTeamId, name: 'Other CRM decision team' } })
  await s.prisma.team.update({ where: { id: s.otherTeamId }, data: { projectId: otherProject.id } })
  const confirmation = await seedParkedDeepCrmApproval(s, { kind: 'confirm', requester: s.member })
  const approval = await seedParkedDeepCrmApproval(s, { kind: 'approval', requester: s.member, requiredRole: 'owner' })
  const credentialIds = new Map([s.owner, s.admin, s.member].map(person => [person.id, randomUUID()]))
  let person = s.member
  let teamId = s.teamId
  let scopes = ['clients_read', 'clients_write']
  const harness = routeApp(s, await actorFor(s, s.owner, { orgRole: 'owner', teamRole: 'owner' }))
  const nativeDecisions = createCrmNativeDecisions(harness.deps)
  const server = buildNessieMcpServer({ teams: [], contextIn: async () => {
    const original = await actorFor(s, person, { orgRole: person === s.owner ? 'owner' : 'member', teamId })
    const admitted = await s.authority.prepare({ ...original,
      actionContext: { ...original.actionContext, agentCredentialId: credentialIds.get(person.id)! } })
    assert.ok(admitted.actorContext)
    const actorContext = admitted.actorContext
    const context = { actorContext, prisma: s.prisma, scopes, clients: { crm: { nativeDecisions } } } as McpToolContext
    return { context }
  } })
  const client = new Client({ name: 'native-crm-decision-fixture', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service); await client.connect(caller)
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name: `nessie_clients_crm_decision_${name}`, arguments: args })
    return JSON.parse((result.content as { text: string }[])[0]!.text)
  }
  try {
    const listed = await client.listTools()
    assert.ok(listed.tools.some(tool => tool.name === 'nessie_clients_crm_decision_answer'))
    const own = await call('get', { decisionId: confirmation.approval.id })
    assert.equal(own.action, 'deepcrm.tool.continue')
    assert.ok(!JSON.stringify(own).includes('requestState'), 'native continuation stays server-only')
    const generic = await s.prisma.approvalRequest.create({ data: { organizationId: s.organizationId,
      teamId: s.teamId, channelId: s.channelId, agentId: s.sharedAgentId, requesterId: s.sharedAgentId,
      action: 'knowledge.page.publish', reason: 'Protected generic decision', continuationToken: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000) } })
    const page = await call('list', { query: { status: 'pending' } })
    assert.ok(page.data.every((row: { action: string }) => row.action === 'deepcrm.tool.continue'))
    assert.equal((await call('answer', { decisionId: generic.id, resolution: 'approved' })).code,
      'CRM_DECISION_NOT_FOUND')
    assert.equal((await call('answer', { decisionId: approval.approval.id,
      resolution: 'approved' })).code, 'DEEPCRM_APPROVER_MUST_DIFFER')
    person = s.admin
    assert.equal((await call('answer', { decisionId: approval.approval.id,
      resolution: 'approved' })).code, 'DEEPCRM_APPROVER_ROLE_REQUIRED')
    assert.equal((await call('get', { decisionId: confirmation.approval.id })).code, 'CRM_DECISION_NOT_FOUND')
    person = s.owner; teamId = s.otherTeamId
    assert.equal((await call('get', { decisionId: approval.approval.id })).code, 'CRM_DECISION_NOT_FOUND')
    teamId = s.teamId; scopes = ['clients_read']
    assert.equal((await call('answer', { decisionId: approval.approval.id, resolution: 'approved' })).scope,
      'clients_write')
    scopes = ['clients_read', 'clients_write']
    assert.equal((await call('answer', { decisionId: approval.approval.id,
      resolution: 'approved' })).approval.status, 'approved')
    person = s.member
    assert.equal((await call('answer', { decisionId: confirmation.approval.id,
      resolution: 'approved' })).approval.status, 'approved')
    assert.equal((await call('get', { decisionId: randomUUID() })).code, 'CRM_DECISION_NOT_FOUND')
    assert.equal((await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id: generic.id } })).status, 'pending')
  } finally { await client.close(); await server.close(); await harness.app.close() }
})
