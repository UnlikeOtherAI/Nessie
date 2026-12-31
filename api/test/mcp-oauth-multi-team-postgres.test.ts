import { ISSUER, REDIRECT, actorIn, buildApp, cleanup, form, post, seed, startSignIn } from './mcp-oauth-teams-fixture.js'
import { standingTeams } from '../src/services/mcp-agent/standing-teams.js'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AGENT_PAIRING_SETTING_KEY, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import Fastify from 'fastify'

import { verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { registerMcpAgentAuthRoutes } from '../src/routes/mcp-agent-auth.js'
import { admitAgentTeam, agentConnectionTeams } from '../src/services/mcp-agent/agent-teams.js'

// One approval, several teams: each further team is recorded from a session in
// that team, only by the person who pressed Allow, and every MCP call proves
// the person may still act in the team it names.
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('MCP inheritance accepts only a direct session and updates only its own account', async () => {
  const prisma = new PrismaClient()
  const owner = await seed(prisma, 1)
  const other = await seed(prisma, 1)
  const session = { actor: actorIn(owner, 0) }
  const app = Fastify()
  app.addHook('preHandler', async request => {
    if (request.headers.authorization === 'Bearer test-session') request.authenticatedWith = 'session'
  })
  registerMcpAgentAuthRoutes(app, { prisma, requireActorContext: () => session.actor } as never)
  const url = '/api/v1/integrations/mcp/agent-access/inheritance'
  const headers = { authorization: 'Bearer test-session' }
  try {
    const blocked = await app.inject({ method: 'POST', url, payload: { enabled: true },
      headers: { authorization: 'Bearer nag1_test-credential' } })
    assert.equal(blocked.statusCode, 403)
    assert.equal((await app.inject({ method: 'GET', url })).statusCode, 403)
    assert.equal((await app.inject({ method: 'POST', url, headers,
      payload: { enabled: true, userId: other.userId } })).statusCode, 400)
    assert.equal((await app.inject({ method: 'POST', url, headers, payload: { enabled: true } })).statusCode, 200)
    const selected = await prisma.user.findUniqueOrThrow({ where: { id: owner.userId } })
    const untouched = await prisma.user.findUniqueOrThrow({ where: { id: other.userId } })
    assert.equal(selected.mcpAccessInheritanceEnabled, true)
    assert.equal(untouched.mcpAccessInheritanceEnabled, false)
    assert.equal((await app.inject({ method: 'POST', url, headers, payload: { enabled: false } })).statusCode, 200)
    const disabled = await prisma.user.findUniqueOrThrow({ where: { id: owner.userId } })
    assert.equal(disabled.mcpAccessInheritanceEnabled, false)
  } finally {
    await app.close()
    await cleanup(prisma, owner, [])
    await cleanup(prisma, other, [])
    await prisma.$disconnect()
  }
})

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
      { organizationRef: s.organizationId, teamRef: s.teams[1]!.teamId },
      { organizationRef: s.organizationId, teamRef: s.teams[2]!.teamId },
    ]
    const decided = await post(app, '/decide', {
      additionalTeams: chosen, approve: true, requestId, scopes: ['boards_read'],
    })
    assert.equal(decided.status, 200)
    assert.equal(decided.body.data.redirectTo, null, 'nothing goes back to the program yet')
    assert.deepEqual(decided.body.data.remaining, chosen)

    const resumed = await app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/agent-access/authorization/in-progress' })
    assert.equal(resumed.json().data.requestId, requestId, 'the screen finds its way back after a switch')

    // Somebody else holding the link cannot see or continue it.
    const stranger = await prisma.user.create({
      data: { displayName: 'Stranger', email: `stranger-${randomUUID()}@example.test` },
    })
    try {
      session.actor = actorIn(s, 1, stranger.id)
      const peek = await app.inject({ method: 'GET', url: `/api/v1/integrations/mcp/agent-access/authorization?request=${requestId}` })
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
      method: 'GET', url: `/api/v1/integrations/mcp/agent-access/authorization?request=${requestId}`,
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
      redirect_uri: REDIRECT,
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
      additionalTeams: [{ organizationRef: s.organizationId, teamRef: s.teams[1]!.teamId }],
      approve: true,
      requestId,
      scopes: ['boards_read'],
    })
    const cancelled = await post(app, '/cancel', { requestId })
    assert.equal(cancelled.status, 200)
    assert.equal(new URL(cancelled.body.data.redirectTo).searchParams.get('error'), 'access_denied')
    assert.equal((await post(app, '/finish', { requestId })).status, 409, 'a cancelled approval cannot finish')
    const resumed = await app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/agent-access/authorization/in-progress' })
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

dbTest('the same program expands from one team out of ten to two, then follows membership after promotion', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 10)
  const session = { actor: actorIn(s, 0) }
  const app = await buildApp(prisma, session)
  const clientIds: string[] = []
  try {
    const { requestId, clientId, verifier } = await startSignIn(app)
    clientIds.push(clientId)
    const decision = await post(app, '/decide', { approve: true, requestId, scopes: ['boards_read'] })
    const code = new URL(decision.body.data.redirectTo).searchParams.get('code')!
    const tokens = (await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: clientId, code, code_verifier: verifier, grant_type: 'authorization_code',
      redirect_uri: REDIRECT,
    }) })).json()
    const verify = async () => {
      const result = await verifyAgentAccessCredential(prisma, tokens.access_token)
      assert.ok(result.ok)
      return result.credential
    }
    const credential = await verify()
    const list = async () => {
      const current = await verify()
      const teams = current.allTeams ? await standingTeams(prisma, current, {} as never)
        : await agentConnectionTeams(prisma, current)
      return teams.map(team => team.teamId).sort()
    }
    assert.deepEqual(await list(), [s.teams[0]!.teamId])
    const expand = async (mode: string, index: number) => {
      session.actor = actorIn(s, index)
      const response = await app.inject({ method: 'POST', url: `/api/v1/integrations/mcp/agent-access/credentials/${credential.id}/teams`,
        payload: { mode, teamId: s.teams[index]!.teamId } })
      assert.equal(response.statusCode, 200, response.body)
    }
    await expand('current', 7)
    await expand('current', 7)
    assert.deepEqual(await list(), [s.teams[0]!.teamId, s.teams[7]!.teamId].sort())
    const home = { teamId: s.teams[0]!.teamId, userId: s.userId }
    await prisma.teamMember.delete({ where: { teamId_userId: home } })
    const selected = await verifyAgentAccessCredential(prisma, tokens.access_token)
    assert.ok(selected.ok)
    const remaining = (await agentConnectionTeams(prisma, selected.credential)).find(team => !team.home)!
    assert.ok((await admitAgentTeam(prisma, { base: selected.actorContext, team: remaining })).ok)
    await prisma.teamMember.create({ data: home })
    await expand('all', 0)
    assert.equal((await list()).length, 10)
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId: s.teams[0]!.teamId, userId: s.userId } } })
    assert.deepEqual(await list(), s.teams.slice(1).map(team => team.teamId).sort())
    const renewed = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: clientId, refresh_token: tokens.refresh_token, grant_type: 'refresh_token',
    }) })
    assert.equal(renewed.statusCode, 200, renewed.body)
    // The member joins another organisation. Its owner can list and revoke the incoming grant before its first use.
    const target = await seed(prisma, 1)
    try {
      await prisma.organizationMember.create({ data: { organizationId: target.organizationId, userId: s.userId, role: 'member' } })
      await prisma.teamMember.create({ data: { teamId: target.teams[0]!.teamId, userId: s.userId } })
      await prisma.projectMember.create({ data: { projectId: target.teams[0]!.projectId, userId: s.userId } })
      session.actor = actorIn(target, 0)
      session.actor.actor.roles = ['owner']
      const policy = await prisma.scopedSetting.create({ data: {
        key: AGENT_PAIRING_SETTING_KEY, organizationId: target.organizationId,
        scope: 'organization', locked: true, updatedByUserId: target.userId, value: { allowed: false },
      } })
      const disabled = await app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/agent-access/org-credentials' })
      assert.equal(disabled.statusCode, 200, disabled.body)
      assert.ok(!disabled.json().data.credentials.some((row: { id: string }) => row.id === credential.id))
      await prisma.scopedSetting.delete({ where: { id: policy.id } })
      const directory = await app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/agent-access/org-credentials' })
      assert.equal(directory.statusCode, 200, directory.body)
      assert.ok(directory.json().data.credentials.some((row: { id: string }) => row.id === credential.id))
      const unknown = await prisma.agentAccessCredential.create({ data: {
        label: 'Undiscovered program', allTeams: true, tokenHash: randomBytes(32).toString('hex'),
        tokenPrefix: 'nag1_test', tokenVersion: credential.tokenVersion, organizationId: s.organizationId,
        userId: s.userId, projectId: s.teams[0]!.projectId, teamId: s.teams[0]!.teamId,
        expiresAt: credential.expiresAt, scopes: credential.scopes,
      } })
      try {
        await prisma.organization.update({ where: { id: target.organizationId },
          data: { externalOrgId: randomUUID() } })
        const partial = await app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/agent-access/org-credentials' })
        assert.equal(partial.statusCode, 200, partial.body)
        assert.equal(partial.json().data.discoveryComplete, false)
        assert.ok(partial.json().data.credentials.some((row: { id: string }) => row.id === credential.id))
      } finally {
        await prisma.agentAccessCredential.delete({ where: { id: unknown.id } })
        await prisma.organization.update({ where: { id: target.organizationId }, data: { externalOrgId: null } })
      }
      const revoked = await app.inject({ method: 'POST', url: `/api/v1/integrations/mcp/agent-access/credentials/${credential.id}/revoke` })
      assert.equal(revoked.json().data.revoked, true)
      const fresh = await verifyAgentAccessCredential(prisma, renewed.json().access_token)
      assert.ok(fresh.ok)
      const afterRevoke = await standingTeams(prisma, fresh.credential, {} as never)
      assert.ok(!afterRevoke.some(row => row.teamId === target.teams[0]!.teamId))
    } finally { await cleanup(prisma, target, []) }
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})

dbTest('team URL authorization binds the code and rotating refresh to that team', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 2)
  const session = { actor: actorIn(s, 0) }
  const app = await buildApp(prisma, session)
  const clients: string[] = []
  try {
    const resource = `${ISSUER}/mcp/teams/${s.teams[1]!.teamId}`
    const { clientId, requestId, verifier } = await startSignIn(app, resource)
    clients.push(clientId)
    const approval = { approve: true, requestId, scopes: ['boards_read'] }
    assert.equal((await post(app, '/decide', approval)).status, 409)
    session.actor = actorIn(s, 1)
    const decision = await post(app, '/decide', approval)
    const code = new URL(decision.body.data.redirectTo).searchParams.get('code')!
    const exchange = async (fields: Record<string, string>) => app.inject({
      method: 'POST', url: '/mcp/oauth/token', ...form({ client_id: clientId, ...fields }),
    })
    const grant = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT }
    assert.equal((await exchange({ ...grant, resource: ISSUER })).json().error, 'invalid_target')
    const otherOrigin = resource.replace(ISSUER, 'https://alias.example.test')
    assert.equal((await exchange({ ...grant, resource: otherOrigin })).json().error, 'invalid_target')
    const tokens = (await exchange({ ...grant, resource })).json()
    const result = await verifyAgentAccessCredential(prisma, tokens.access_token)
    assert.ok(result.ok)
    assert.equal(result.credential.resourceTeamId, s.teams[1]!.teamId)
    const refresh = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token }
    assert.equal((await exchange({ ...refresh, resource: ISSUER })).json().error, 'invalid_target')
    assert.equal((await exchange({ ...refresh, resource: otherOrigin })).json().error, 'invalid_target')
    assert.equal((await exchange({ ...refresh, resource })).statusCode, 200)
  } finally {
    await app.close()
    await cleanup(prisma, s, clients)
    await prisma.$disconnect()
  }
})

dbTest('reauthenticating with allTeams exposes all permitted teams across refresh while respecting org pause and revocation', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 3)
  const pausedOrg = await seed(prisma, 1)
  const session = { actor: actorIn(s, 0) }
  const app = await buildApp(prisma, session)
  const clientIds: string[] = []
  try {
    await prisma.organizationMember.create({ data: { organizationId: pausedOrg.organizationId, userId: s.userId, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: pausedOrg.teams[0]!.teamId, userId: s.userId } })
    await prisma.projectMember.create({ data: { projectId: pausedOrg.teams[0]!.projectId, userId: s.userId } })
    await prisma.scopedSetting.create({ data: {
      key: AGENT_PAIRING_SETTING_KEY, organizationId: pausedOrg.organizationId,
      scope: 'organization', locked: true, updatedByUserId: pausedOrg.userId, value: { allowed: false },
    } })

    // Initial connection leaves All my teams off: only the current team is connected.
    const first = await startSignIn(app)
    clientIds.push(first.clientId)
    const firstDecision = await post(app, '/decide', { approve: true, requestId: first.requestId, scopes: ['boards_read'] })
    const firstCode = new URL(firstDecision.body.data.redirectTo).searchParams.get('code')!
    const firstTokens = (await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: first.clientId, code: firstCode, code_verifier: first.verifier, grant_type: 'authorization_code',
      redirect_uri: REDIRECT,
    }) })).json()
    const firstVerified = await verifyAgentAccessCredential(prisma, firstTokens.access_token)
    assert.ok(firstVerified.ok)
    assert.equal(firstVerified.credential.allTeams, false)
    assert.deepEqual(
      (await agentConnectionTeams(prisma, firstVerified.credential)).map(team => team.teamId),
      [s.teams[0]!.teamId],
    )

    // Reauthentication with All my teams enabled exposes all 3 permitted teams and excludes the paused org.
    const reauth = await startSignIn(app)
    clientIds.push(reauth.clientId)
    const reauthDecision = await post(app, '/decide', {
      allTeams: true, approve: true, requestId: reauth.requestId, scopes: ['boards_read'],
    })
    const reauthCode = new URL(reauthDecision.body.data.redirectTo).searchParams.get('code')!
    const reauthTokens = (await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: reauth.clientId, code: reauthCode, code_verifier: reauth.verifier, grant_type: 'authorization_code',
      redirect_uri: REDIRECT,
    }) })).json()
    const reauthVerified = await verifyAgentAccessCredential(prisma, reauthTokens.access_token)
    assert.ok(reauthVerified.ok)
    assert.equal(reauthVerified.credential.allTeams, true)
    const discovered = await standingTeams(prisma, reauthVerified.credential, {} as never)
    assert.deepEqual(discovered.map(team => team.teamId).sort(), s.teams.map(team => team.teamId).sort())

    // Refresh retains allTeams discovery across all eligible teams.
    const refreshed = (await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: reauth.clientId, refresh_token: reauthTokens.refresh_token, grant_type: 'refresh_token',
    }) })).json()
    const afterRefresh = await verifyAgentAccessCredential(prisma, refreshed.access_token)
    assert.ok(afterRefresh.ok)
    assert.equal(afterRefresh.credential.allTeams, true)
    const afterRefreshTeams = await standingTeams(prisma, afterRefresh.credential, {} as never)
    assert.deepEqual(afterRefreshTeams.map(team => team.teamId).sort(),
      s.teams.map(team => team.teamId).sort())

    // Revoking ends the connection cleanly.
    const revokeResponse = await app.inject({
      method: 'POST',
      url: `/api/v1/integrations/mcp/agent-access/credentials/${afterRefresh.credential.id}/revoke`,
    })
    assert.equal(revokeResponse.statusCode, 200)
    assert.equal((await verifyAgentAccessCredential(prisma, refreshed.access_token)).ok, false)
  } finally {
    await app.close()
    await cleanup(prisma, pausedOrg, [])
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})
