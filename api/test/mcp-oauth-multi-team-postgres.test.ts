import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'

import { registerMcpAgentConsentRoutes } from '../src/routes/mcp-agent-consent.js'
import { registerMcpAgentOAuthRoutes } from '../src/routes/mcp-agent-oauth.js'
import { verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { admitAgentTeam, agentConnectionTeams } from '../src/services/mcp-agent/agent-teams.js'

// One approval, several teams: each further team is recorded from a session in
// that team, only by the person who pressed Allow, and every MCP call proves
// the person may still act in the team it names.
const dbTest = process.env.DATABASE_URL ? test : test.skip

const ISSUER = 'https://api.example.test'
const ADMIN = 'https://app.example.test'
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'

type Seed = {
  organizationId: string
  teams: { projectId: string; teamId: string }[]
  userId: string
}

const seed = async (prisma: PrismaClient, teamCount: number): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `multi ${randomUUID()}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Approver', email: `multi-${randomUUID()}@example.test` },
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, role: 'member', userId: user.id } })
  const teams = []
  for (let index = 0; index < teamCount; index += 1) {
    const project = await prisma.project.create({ data: { name: `p${index}`, organizationId: org.id } })
    const team = await prisma.team.create({ data: { name: `Team ${index}`, projectId: project.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    teams.push({ projectId: project.id, teamId: team.id })
  }
  return { organizationId: org.id, teams, userId: user.id }
}

const actorIn = (s: Seed, index: number, userId = s.userId): AuthorizedActionContext => ({
  actionContext: { requestId: 'multi-team-test' },
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: s.organizationId, ...s.teams[index]! },
})

const cleanup = async (prisma: PrismaClient, s: Seed, clientIds: string[]) => {
  await prisma.agentAccessCredential.deleteMany({ where: { userId: s.userId } })
  await prisma.agentAuthorizationRequest.deleteMany({ where: { oauthClientId: { in: clientIds } } })
  await prisma.agentOAuthClient.deleteMany({ where: { id: { in: clientIds } } })
  await prisma.organization.delete({ where: { id: s.organizationId } }).catch(() => undefined)
  await prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
}

/** The consent routes, as whoever `session.actor` currently is. */
const buildApp = async (prisma: PrismaClient, session: { actor: AuthorizedActionContext }) => {
  process.env.NESSIE_ADMIN_PUBLIC_URL = ADMIN
  const app = Fastify()
  const deps = {
    config: { api: { mcpAliasOrigins: [], publicUrl: ISSUER }, mode: 'selfHosted' },
    prisma,
    requireActorContext: () => session.actor,
  } as never
  registerMcpAgentOAuthRoutes(app, deps)
  registerMcpAgentConsentRoutes(app, deps)
  await app.ready()
  return app
}

const form = (fields: Record<string, string>) => ({
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  payload: new URLSearchParams(fields).toString(),
})

/** Register a client and send its sign-in to the consent screen. */
const startSignIn = async (app: FastifyInstance) => {
  const registered = (await app.inject({
    method: 'POST',
    payload: { client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' },
    url: '/mcp/oauth/register',
  })).json()
  const verifier = randomBytes(32).toString('base64url')
  const authorize = await app.inject({
    method: 'GET',
    url: `/mcp/oauth/authorize?${new URLSearchParams({
      client_id: registered.client_id,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      redirect_uri: REDIRECT,
      response_type: 'code',
      scope: 'boards_read',
      state: 's',
    })}`,
  })
  const requestId = new URL(authorize.headers.location as string).searchParams.get('authorize')!
  return { clientId: registered.client_id as string, requestId, verifier }
}

const post = async (app: FastifyInstance, url: string, payload: Record<string, unknown>) => {
  const response = await app.inject({ method: 'POST', payload, url: `/api/mcp/agent-access/authorization${url}` })
  return { body: response.json(), status: response.statusCode }
}

dbTest('an approval adds each chosen team from a session in it, then connects them all', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 3)
  const clientIds: string[] = []
  const session = { actor: actorIn(s, 0) }
  const app = await buildApp(prisma, session)
  try {
    const { clientId, requestId, verifier } = await startSignIn(app)
    clientIds.push(clientId)
    const chosen = [
      { label: 'Team 1', teamRef: s.teams[1]!.teamId },
      { label: 'Team 2', teamRef: s.teams[2]!.teamId },
    ]
    const decided = await post(app, '/decide', {
      additionalTeams: chosen, approve: true, requestId, scopes: ['boards_read'],
    })
    assert.equal(decided.status, 200)
    assert.equal(decided.body.data.redirectTo, null, 'nothing goes back to the program yet')
    assert.deepEqual(decided.body.data.remaining, chosen)

    const resumed = await app.inject({ method: 'GET', url: '/api/mcp/agent-access/authorization/in-progress' })
    assert.equal(resumed.json().data.requestId, requestId, 'the screen finds its way back after a switch')

    // Somebody else holding the link cannot see or continue it.
    const stranger = await prisma.user.create({
      data: { displayName: 'Stranger', email: `stranger-${randomUUID()}@example.test` },
    })
    try {
      session.actor = actorIn(s, 1, stranger.id)
      const peek = await app.inject({ method: 'GET', url: `/api/mcp/agent-access/authorization?request=${requestId}` })
      assert.equal(peek.statusCode, 404)
      assert.equal((await post(app, '/teams', { requestId })).status, 409)
      assert.equal((await post(app, '/finish', { requestId })).status, 409)
    } finally {
      await prisma.user.delete({ where: { id: stranger.id } })
    }

    // Recording the approving team again is not a further team.
    session.actor = actorIn(s, 0)
    assert.equal((await post(app, '/teams', { requestId })).body.error.code, 'AUTHORIZATION_TEAM_NOT_CHOSEN')

    session.actor = actorIn(s, 1)
    const progress = (await app.inject({
      method: 'GET', url: `/api/mcp/agent-access/authorization?request=${requestId}`,
    })).json().data.progress
    assert.deepEqual(progress.homeTeamRefs, [s.teams[0]!.teamId])
    assert.deepEqual(progress.remaining, chosen)
    const recorded = await post(app, '/teams', { requestId })
    assert.equal(recorded.status, 200)
    assert.deepEqual(recorded.body.data.remaining, [chosen[1]])

    // Team 2 could not be opened: the person carries on without it.
    const skipped = await post(app, '/teams', { requestId, skip: s.teams[2]!.teamId })
    assert.deepEqual(skipped.body.data.remaining, [])

    session.actor = actorIn(s, 0)
    const finished = await post(app, '/finish', { requestId })
    assert.equal(finished.status, 200)
    const code = new URL(finished.body.data.redirectTo).searchParams.get('code')!
    assert.ok(code, 'finishing sends the code')

    const token = (await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: clientId, code, code_verifier: verifier, grant_type: 'authorization_code',
    }) })).json()
    const verified = await verifyAgentAccessCredential(prisma, token.access_token)
    assert.equal(verified.ok, true)
    if (!verified.ok) return
    const teams = await agentConnectionTeams(prisma, verified.credential)
    assert.deepEqual(
      teams.map(({ home, name, teamId }) => ({ home, name, teamId })),
      [
        { home: true, name: 'Team 0', teamId: s.teams[0]!.teamId },
        { home: false, name: 'Team 1', teamId: s.teams[1]!.teamId },
      ],
      'the approving team and the one recorded; the skipped one is absent',
    )

    const inTeam1 = await admitAgentTeam(prisma, { base: verified.actorContext, team: teams[1]! })
    assert.equal(inTeam1.ok, true)
    if (inTeam1.ok) {
      assert.equal(inTeam1.actorContext.tenant.teamId, s.teams[1]!.teamId)
      assert.equal(inTeam1.actorContext.tenant.projectId, s.teams[1]!.projectId)
      assert.equal(inTeam1.actorContext.actionContext.agentCredentialId, verified.credential.id,
        'still stamped as the agent, whichever team it acts in')
    }

    // Leaving the team ends the connection's reach into it on the next call.
    await prisma.teamMember.deleteMany({ where: { teamId: s.teams[1]!.teamId, userId: s.userId } })
    const afterLeaving = await admitAgentTeam(prisma, { base: verified.actorContext, team: teams[1]! })
    assert.equal(afterLeaving.ok, false)
    if (!afterLeaving.ok) assert.equal(afterLeaving.code, 'AGENT_TEAM_REVOKED')
    assert.equal((await admitAgentTeam(prisma, { base: verified.actorContext, team: teams[0]! })).ok, true,
      'the other teams are unaffected')
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})

dbTest('cancelling part-way tells the program no and mints nothing', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 2)
  const clientIds: string[] = []
  const session = { actor: actorIn(s, 0) }
  const app = await buildApp(prisma, session)
  try {
    const { clientId, requestId } = await startSignIn(app)
    clientIds.push(clientId)
    await post(app, '/decide', {
      additionalTeams: [{ label: 'Team 1', teamRef: s.teams[1]!.teamId }],
      approve: true,
      requestId,
      scopes: ['boards_read'],
    })
    const cancelled = await post(app, '/cancel', { requestId })
    assert.equal(cancelled.status, 200)
    assert.equal(new URL(cancelled.body.data.redirectTo).searchParams.get('error'), 'access_denied')
    assert.equal((await post(app, '/finish', { requestId })).status, 409, 'a cancelled approval cannot finish')
    const resumed = await app.inject({ method: 'GET', url: '/api/mcp/agent-access/authorization/in-progress' })
    assert.equal(resumed.json().data.requestId, null)
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})

dbTest('a team bound to UnlikeOtherAI is admitted only on UOA’s live word, as that team', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 2)
  try {
    const externalOrgId = `uoa-org-${randomUUID()}`
    await prisma.organization.update({ data: { externalOrgId }, where: { id: s.organizationId } })
    const external = [`uoa-team-${randomUUID()}`, `uoa-team-${randomUUID()}`]
    for (const [index, team] of s.teams.entries()) {
      await prisma.team.update({
        data: { externalOrgId, externalTeamId: external[index] },
        where: { id: team.teamId },
      })
    }
    const identityFor = (index: number): UoaSessionIdentity => ({
      organizationId: externalOrgId, subject: 'uoa-subject', teamId: external[index]!, tokenVersion: 3,
    })
    const base: AuthorizedActionContext = {
      ...actorIn(s, 0),
      actionContext: {
        agentCredentialId: randomUUID(), requestId: 'r', uoaIdentity: identityFor(0), uoaTeamRoles: { stale: 'owner' },
      },
    }
    const team1 = { home: false, name: 'Team 1', ...s.teams[1]!, uoaIdentity: identityFor(1) }
    const seen: (UoaSessionIdentity | undefined)[] = []

    const admitted = await admitAgentTeam(prisma, { base, team: team1 }, async (_org, identity) => {
      seen.push(identity)
      return { externalTeamIds: [external[1]!], role: 'admin', status: 'allowed', teamRoles: { [external[1]!]: 'member' } }
    })
    assert.equal(admitted.ok, true)
    assert.deepEqual(seen, [identityFor(1)], 'UOA is asked with that team’s own identity')
    if (admitted.ok) {
      assert.deepEqual(admitted.actorContext.actionContext.uoaIdentity, identityFor(1))
      assert.deepEqual(admitted.actorContext.actionContext.uoaTeamRoles, { [external[1]!]: 'member' })
      assert.deepEqual(admitted.actorContext.actor.roles, ['admin'], 'UOA’s live role, not the stored one')
    }

    const notInTeam = await admitAgentTeam(prisma, { base, team: team1 }, async () => ({
      externalTeamIds: [external[0]!], role: 'member', status: 'allowed',
    }))
    assert.equal(notInTeam.ok, false, 'UOA no longer lists the team')

    const unavailable = await admitAgentTeam(prisma, { base, team: team1 }, async () => ({ status: 'unavailable' }))
    assert.equal(!unavailable.ok && unavailable.code, 'UOA_AUTHORIZATION_UNAVAILABLE')

    const borrowed = await admitAgentTeam(prisma, { base, team: { ...team1, uoaIdentity: identityFor(0) } },
      async () => assert.fail('another team’s identity is never presented'))
    assert.equal(!borrowed.ok && borrowed.code, 'AGENT_TEAM_REVOKED')
  } finally {
    await prisma.organization.delete({ where: { id: s.organizationId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
