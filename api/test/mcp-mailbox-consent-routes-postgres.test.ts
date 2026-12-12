import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import Fastify, { type FastifyRequest } from 'fastify'

import { registerMcpAgentAuthRoutes } from '../src/routes/mcp-agent-auth.js'
import { registerMcpAgentConsentRoutes } from '../src/routes/mcp-agent-consent.js'
import { registerMcpAgentMailboxRoutes } from '../src/routes/mcp-agent-mailboxes.js'
import type { RouteDeps } from '../src/routes/types.js'
import { startOAuthAuthorization } from '../src/services/mcp-agent/authorization-code.js'
import { redeemDeviceAuthorization, startDeviceAuthorization } from '../src/services/mcp-agent/device-authorization.js'

// The person-facing contract the consent screen relies on: the picker and the
// program's mailbox detail are the signed-in person's own, and every decision
// route accepts reviewed selections only with `mail_read` and only for the
// team the session is in (docs/plans/2026-11-23-mailbox-mcp.md).
const dbTest = process.env.DATABASE_URL ? test : test.skip

const imap = {
  imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465,
  smtpSecurity: 'tls' as const, username: 'mail-user',
}

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `mail-consent-${randomUUID()}` } })
  const [owner, other] = await Promise.all(['owner', 'other'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@example.test` } })))
  assert(owner && other)
  const project = await prisma.project.create({ data: { name: 'Mail', organizationId: organization.id } })
  const secondProject = await prisma.project.create({ data: { name: 'Second', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Mail team', projectId: project.id } })
  const secondTeam = await prisma.team.create({ data: { name: 'Second team', projectId: secondProject.id } })
  for (const user of [owner, other]) {
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: user.id } })
    for (const [teamId, projectId] of [[team.id, project.id], [secondTeam.id, secondProject.id]] as const) {
      await prisma.teamMember.create({ data: { role: 'member', teamId, userId: user.id } })
      await prisma.projectMember.create({ data: { projectId, role: 'member', userId: user.id } })
    }
  }
  const personal = await prisma.mailboxConnection.create({ data: { ...imap, address: `work-${randomUUID()}@example.test`,
    label: 'Work', organizationId: organization.id, ownerUserId: owner.id, createdByUserId: owner.id } })
  const shared = await prisma.mailboxConnection.create({ data: { ...imap, address: `support-${randomUUID()}@example.test`,
    label: 'Support', organizationId: organization.id, teamId: team.id, createdByUserId: owner.id } })

  const actorIn = (userId: string, teamId: string, projectId: string, credentialId?: string): AuthorizedActionContext =>
    AuthorizedActionContextSchema.parse({
      actionContext: { requestId: randomUUID(), ...(credentialId ? { agentCredentialId: credentialId } : {}) },
      actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: organization.id, projectId, teamId },
    })
  let current = actorIn(owner.id, team.id, project.id)
  const app = Fastify()
  const deps = {
    authSecret: 'mailbox-consent-route-secret',
    config: { api: { publicUrl: 'https://api.example.test' }, mode: 'hosted' },
    prisma,
    requireActorContext: (_request: FastifyRequest) => current,
    requireOrgAdmin: () => false,
  } as unknown as RouteDeps
  registerMcpAgentAuthRoutes(app, deps)
  registerMcpAgentConsentRoutes(app, deps)
  registerMcpAgentMailboxRoutes(app, deps)
  await app.ready()

  t.after(async () => {
    await app.close()
    await prisma.agentAccessCredential.deleteMany({ where: { organizationId: organization.id } })
    await prisma.agentAuthorizationRequest.deleteMany({ where: { approvedOrganizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } })
    await prisma.$disconnect()
  })
  return {
    app, prisma, organization, owner, other, project, secondProject, team, secondTeam, personal, shared, actorIn,
    as: (actor: AuthorizedActionContext) => { current = actor },
  }
}

type Fixture = Awaited<ReturnType<typeof fixture>>

const picker = async (f: Fixture) => {
  const response = await f.app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/agent-access/mailboxes' })
  assert.equal(response.statusCode, 200)
  assert.match(String(response.headers['cache-control']), /no-store/)
  return (response.json() as { data: { accountId: string; scope: string; selectionToken: string }[] }).data
}

const tokenFor = (list: Awaited<ReturnType<typeof picker>>, accountId: string): string =>
  list.find((mailbox) => mailbox.accountId === accountId)!.selectionToken

dbTest('the picker is the person\'s own and never a program\'s', async (t) => {
  const f = await fixture(t)
  const list = await picker(f)
  assert.deepEqual(list.map(({ accountId, scope }) => ({ accountId, scope }))
    .sort((a, b) => a.accountId.localeCompare(b.accountId)), [
    { accountId: f.personal.id, scope: 'personal' }, { accountId: f.shared.id, scope: 'shared' },
  ].sort((a, b) => a.accountId.localeCompare(b.accountId)))
  for (const mailbox of list) assert.deepEqual(Object.keys(mailbox).sort(),
    ['accountId', 'address', 'label', 'scope', 'selectionToken', 'source'])
  f.as(f.actorIn(f.owner.id, f.team.id, f.project.id, randomUUID()))
  const asProgram = await f.app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/agent-access/mailboxes' })
  assert.equal(asProgram.statusCode, 403)
})

dbTest('device approval stages reviewed selections only with mail_read', async (t) => {
  const f = await fixture(t)
  const list = await picker(f)
  const started = await startDeviceAuthorization(f.prisma, { clientName: `cli-${randomUUID()}`,
    scopes: ['boards_read', 'mail_read'] })
  const decide = (body: Record<string, unknown>) => f.app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/agent-access/decide',
    payload: { approve: true, userCode: started.userCode, ...body } })

  const unticked = await decide({ scopes: ['boards_read'], mailboxSelections: [tokenFor(list, f.personal.id)] })
  assert.equal(unticked.statusCode, 400)
  assert.equal(unticked.json().error.code, 'MAILBOX_SCOPE_REQUIRED')
  const tampered = await decide({ scopes: ['mail_read'], mailboxSelections: [`${tokenFor(list, f.personal.id)}x`] })
  assert.equal(tampered.statusCode, 409)
  assert.equal(tampered.json().error.code, 'MAILBOX_SELECTION_INVALID')
  // A proof shown in another team selects nothing here.
  f.as(f.actorIn(f.owner.id, f.secondTeam.id, f.secondProject.id))
  const elsewhere = await decide({ scopes: ['mail_read'], mailboxSelections: [tokenFor(list, f.personal.id)] })
  assert.equal(elsewhere.statusCode, 409)
  f.as(f.actorIn(f.owner.id, f.team.id, f.project.id))
  // None of the refusals decided anything.
  const pending = await f.prisma.agentAuthorizationRequest.findFirstOrThrow({ where: { userCode: started.userCode } })
  assert.equal(pending.status, 'pending')

  const approved = await decide({ scopes: ['boards_read', 'mail_read'], mailboxSelections: [tokenFor(list, f.shared.id)] })
  assert.equal(approved.statusCode, 200)
  const issued = await redeemDeviceAuthorization(f.prisma, { deviceCode: started.deviceCode })
  assert.equal(issued.kind, 'issued')
  if (issued.kind !== 'issued') return
  const credentialId = issued.credential.credential.id

  const own = await f.app.inject({ method: 'GET', url: `/api/v1/integrations/mcp/agent-access/credentials/${credentialId}/mailboxes` })
  assert.equal(own.statusCode, 200)
  const ownRows = (own.json() as { data: { accountId: string }[] }).data
  assert.deepEqual(ownRows.map(({ accountId }) => accountId), [f.shared.id])
  assert.ok((own.json() as { data: Record<string, unknown>[] }).data.every((row) => !('grantId' in row)))
  // In another team the same program reads nothing; another person's view reads as absent.
  f.as(f.actorIn(f.owner.id, f.secondTeam.id, f.secondProject.id))
  const otherTeam = await f.app.inject({ method: 'GET',
    url: `/api/v1/integrations/mcp/agent-access/credentials/${credentialId}/mailboxes` })
  assert.deepEqual(otherTeam.json().data, [])
  f.as(f.actorIn(f.other.id, f.team.id, f.project.id))
  const foreign = await f.app.inject({ method: 'GET', url: `/api/v1/integrations/mcp/agent-access/credentials/${credentialId}/mailboxes` })
  assert.equal(foreign.statusCode, 404)
})

const startMailApproval = async (f: Fixture, t: TestContext) => {
  const redirectUri = 'https://client.example.test/callback'
  const client = await f.prisma.agentOAuthClient.create({ data: { clientName: `oauth-${randomUUID()}`,
    redirectUris: [redirectUri], tokenEndpointAuthMethod: 'none' } })
  t.after(() => f.prisma.agentOAuthClient.deleteMany({ where: { id: client.id } }).then(() => undefined))
  const verifier = randomBytes(32).toString('base64url')
  const started = await startOAuthAuthorization(f.prisma, { client, redirectUri, resourceOrigins: [], query: {
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    response_type: 'code' } })
  assert.ok('requestId' in started)
  return started.requestId
}

dbTest('account-wide mail consent finishes even when an older client submits every team', async (t) => {
  const f = await fixture(t)
  const requestId = await startMailApproval(f, t)
  const choices = await picker(f)
  const payload = {
    allTeams: true, approve: true, requestId, scopes: ['mail_read'],
    additionalTeams: [{ organizationRef: f.organization.id, teamRef: f.secondTeam.id }],
    mailboxSelections: [tokenFor(choices, f.shared.id)],
  }
  const decision = await f.app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/agent-access/authorization/decide', payload })
  assert.equal(decision.statusCode, 200)
  assert.ok(new URL(decision.json().data.redirectTo).searchParams.get('code'))
  assert.deepEqual(decision.json().data.remaining, [])
  const approval = await f.prisma.agentAuthorizationRequest.findUniqueOrThrow({ where: { id: requestId } })
  assert.equal(approval.allTeams, true)
  assert.equal(approval.status, 'approved')
  assert.deepEqual(await f.prisma.agentAuthorizationMailbox.findMany({ where: { requestId },
    select: { mailboxConnectionId: true, teamId: true } }), [{ mailboxConnectionId: f.shared.id, teamId: f.team.id }])
})

dbTest('OAuth decide and the extra team step each take their own team\'s selections', async (t) => {
  const f = await fixture(t)
  const requestId = await startMailApproval(f, t)

  const fresh = await f.app.inject({ method: 'GET', url: `/api/v1/integrations/mcp/agent-access/authorization?request=${requestId}` })
  assert.ok((fresh.json().data.requestedScopes as string[]).includes('mail_read'))

  const homeList = await picker(f)
  const decided = await f.app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/agent-access/authorization/decide', payload: {
    additionalTeams: [{ organizationRef: f.organization.id, teamRef: f.secondTeam.id }], approve: true,
    mailboxSelections: [tokenFor(homeList, f.shared.id)], requestId, scopes: ['mail_read'] } })
  assert.equal(decided.statusCode, 200)
  const progress = await f.app.inject({ method: 'GET', url: `/api/v1/integrations/mcp/agent-access/authorization?request=${requestId}` })
  assert.equal(progress.json().data.progress.mailRead, true)

  f.as(f.actorIn(f.owner.id, f.secondTeam.id, f.secondProject.id))
  // The home team's proof cannot be recorded in the second team.
  const crossTeam = await f.app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/agent-access/authorization/teams',
    payload: { mailboxSelections: [tokenFor(homeList, f.shared.id)], requestId } })
  assert.equal(crossTeam.statusCode, 409)
  const secondList = await picker(f)
  assert.deepEqual(secondList.map(({ accountId }) => accountId), [f.personal.id])
  const recorded = await f.app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/agent-access/authorization/teams',
    payload: { mailboxSelections: [tokenFor(secondList, f.personal.id)], requestId } })
  assert.equal(recorded.statusCode, 200)
  const staged = await f.prisma.agentAuthorizationMailbox.findMany({ where: { requestId },
    select: { mailboxConnectionId: true, teamId: true } })
  assert.deepEqual(staged.map((row) => `${row.teamId}:${row.mailboxConnectionId}`).sort(), [
    `${f.team.id}:${f.shared.id}`, `${f.secondTeam.id}:${f.personal.id}`,
  ].sort())
})

dbTest('resuming an older account-wide approval finishes without opening another team', async (t) => {
  const f = await fixture(t)
  const requestId = await startMailApproval(f, t)
  const teams = [{ organizationRef: f.organization.id, teamRef: f.secondTeam.id }]
  const response = await f.app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/agent-access/authorization/decide',
    payload: { approve: true, requestId, additionalTeams: teams, scopes: ['mail_read'] } })
  assert.deepEqual(response.json().data.remaining, teams)
  // The previous version persisted this pending queue even for account-wide approvals.
  await f.prisma.agentAuthorizationRequest.update({ where: { id: requestId }, data: { allTeams: true } })
  const resumed = await f.app.inject({ method: 'GET', url: `/api/v1/integrations/mcp/agent-access/authorization?request=${requestId}` })
  assert.deepEqual(resumed.json().data.progress.remaining, [])
  const finished = await f.app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/agent-access/authorization/finish',
    payload: { requestId } })
  assert.ok(new URL(finished.json().data.redirectTo).searchParams.get('code'))
})
