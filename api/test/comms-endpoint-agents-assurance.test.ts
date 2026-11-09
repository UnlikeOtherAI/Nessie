import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { commsSourceFixture } from '../../packages/team-admin/test/comms-source-fixture.js'
import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { metaApp, metaRouteDeps, mutation } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/** Real encrypted assurance, admission and persistence; only the UOA HTTP server is a fixture. */
const fixture = async (t: TestContext) => {
  const f = await commsSourceFixture(t)
  const original = await f.identity(0)
  const manager = f.people[0]!
  const mailbox = await f.prisma.mailboxConnection.create({ data: { organizationId: f.org.id,
    teamId: f.team.id, createdByUserId: manager.id, address: 'support@example.test', label: 'Support',
    imapHost: 'mail.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'mail.example.test',
    smtpPort: 465, smtpSecurity: 'tls', username: 'support', authorizationOrigin: original.origin } })
  await f.prisma.commsEndpoint.update({ where: { id: f.endpoint.id }, data: { provider: 'email',
    status: 'read_only', mailboxConnectionId: mailbox.id, monitorUserId: manager.id,
    monitorAuthorizationOrigin: original.origin } })
  await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpoint.id, userId: manager.id,
    grantedByUserId: manager.id, role: 'manager' } })
  original.actor.actor.roles = ['admin']
  original.actor.actionContext.uoaTeamRoles = { [f.team.externalTeamId!]: 'member' }
  const app = metaApp()
  t.after(() => app.close())
  registerCustomerCommsEndpointAgentRoutes(app, {
    ...metaRouteDeps({ prisma: f.prisma, organizationId: f.org.id, teamId: f.team.id }, manager.id),
    humanAuthority: f.deps.humanAuthority, uoaAssuranceResolver: f.deps.assuranceResolver,
    requireActorContext: () => original.actor,
  })
  const save = (agentId = f.agent.id) => app.inject(mutation('PUT',
    `/api/comms/endpoints/${f.endpoint.id}/agents/${agentId}`, { mode: 'on_request' }))
  return { ...f, original, manager, mailbox, app, save }
}

databaseTest('a shared email agent role saves with the instance original UOA assurance and survives a fresh read',
  async t => {
    const f = await fixture(t)
    const saved = await f.save()
    assert.equal(saved.statusCode, 200, saved.body)
    assert.deepEqual(saved.json().data, { agentId: f.agent.id, mode: 'on_request' })
    const row = await f.prisma.commsEndpointAgentAccess.findUniqueOrThrow({ where: {
      endpointId_agentId: { endpointId: f.endpoint.id, agentId: f.agent.id } } })
    assert.equal(row.mode, 'on_request')
    assert.equal(row.grantedByUserId, f.manager.id)
    const list = await f.app.inject({ method: 'GET', url: `/api/comms/endpoints/${f.endpoint.id}/agents` })
    assert.equal(list.statusCode, 200, list.body)
    assert.equal(list.json().data.agents[0].authorized, true)
    assert.equal(list.json().data.agents[0].mode, 'on_request')
    assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
    assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  })

for (const scenario of ['member', 'unavailable', 'revoked', 'no-live-team', 'other-agent-team',
  'other-selected-team', 'non-manager', 'disconnected-mailbox'] as const) {
  databaseTest(`email agent role refuses ${scenario} before membership persistence`, async t => {
    const f = await fixture(t)
    if (scenario === 'member' || scenario === 'no-live-team') {
      const transport = globalThis.fetch
      t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
        const response = await transport(input, init)
        const url = new URL(input instanceof Request ? input.url : input.toString())
        if (url.pathname !== '/org/me' || response.status !== 200) return response
        const body = await response.json() as { org: { org_role: string; teams: string[];
          team_roles: Record<string, string> } }
        if (scenario === 'member') body.org.org_role = 'member'
        else { body.org.teams = []; body.org.team_roles = {} }
        return Response.json(body)
      })
    }
    if (scenario === 'unavailable') f.setUnavailable()
    if (scenario === 'revoked') await f.prisma.uoaAssuranceCredential.update({ where: { id: f.original.proof },
      data: { revokedAt: new Date() } })
    if (scenario === 'other-selected-team') f.original.actor.tenant.teamId = randomUUID()
    if (scenario === 'other-agent-team') await f.prisma.agent.update({ where: { id: f.agent.id },
      data: { teamId: null } })
    if (scenario === 'non-manager') await f.prisma.commsEndpointGrant.deleteMany({ where: {
      endpointId: f.endpoint.id, userId: f.manager.id } })
    if (scenario === 'disconnected-mailbox') await f.prisma.mailboxConnection.update({ where: { id: f.mailbox.id },
      data: { status: 'disconnected' } })
    const response = await f.save()
    assert.equal(response.statusCode, scenario === 'unavailable' || scenario === 'revoked' ? 503 : 404,
      response.body)
    assert.equal(await f.prisma.commsEndpointAgentAccess.count({ where: { endpointId: f.endpoint.id } }), 0)
    assert.equal(await f.prisma.agentBinding.count({ where: { agentId: f.agent.id } }), 0)
  })
}
