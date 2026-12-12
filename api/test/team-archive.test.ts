import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { PinnedFetch } from '@nessie/runtime'
import { registerTeamArchiveRoutes } from '../src/routes/team-archive.js'
import { signTeamArchiveTicket, verifyTeamArchiveTicket } from '../src/services/team-archive.js'
import { actorContextFor, externalOrgId, externalTeamId, originalTransport, withUoaEnv } from './uoa-organization-members-fixture.js'

const secret = 'isolated-archive-receipt-test-secret'
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json' },
})
const scope = { requestId: randomUUID(), organizationId: 'local-org', teamId: 'local-team',
  actorSubject: 'subject', externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' }

test('archive receipt capabilities reject tampering, expiry and other token purposes', () => {
  const token = signTeamArchiveTicket(scope, secret, 1000)
  assert.deepEqual(verifyTeamArchiveTicket(token, secret, 1001), {
    ...scope, purpose: 'team-archive-receipt-v1', expiresAt: 1000 + 7 * 86400_000,
  })
  assert.equal(verifyTeamArchiveTicket(token + 'a', secret, 1001), null)
  assert.equal(verifyTeamArchiveTicket(token, 'wrong-secret', 1001), null)
  assert.equal(verifyTeamArchiveTicket(token, secret, 1000 + 7 * 86400_000), null)
})

const makeApp = (options: { billingStopped?: boolean; upstreamStatus?: number; mismatchedReceipt?: boolean } = {}) => {
  const app = Fastify()
  const actor = actorContextFor(['admin'])
  let authenticated = true, orgRole = 'admin', teamRole = 'member'
  const calls: { url: URL; method: string; body?: string; assertion: string | null }[] = []
  const proofScopes: unknown[] = []
  const tx = { uoaAssuranceCredential: { findMany: async (input: unknown) => { proofScopes.push(input); return [] } } }
  const prisma = {
    organization: { findUniqueOrThrow: async () => ({ externalOrgId }) },
    team: { findFirst: async () => ({ externalOrgId, externalTeamId }) },
    $transaction: async (body: (client: typeof tx) => Promise<unknown>) => body(tx),
  } as unknown as PrismaClient
  const id = randomUUID()
  const receipt = () => ({ id, organisation_id: externalOrgId,
    team_id: options.mismatchedReceipt ? 'another-team' : externalTeamId,
    status: options.billingStopped ? 'ARCHIVED' : 'STOPPING_BILLING', access_stopped: true,
    billing_stopped: options.billingStopped ?? false, deletion_held: true, permanently_deleted: false,
    archived_at: new Date().toISOString(),
    billing_stopped_at: options.billingStopped ? new Date().toISOString() : null })
  const respond = (async (url: URL, init?: RequestInit) => {
    if (url.pathname === '/org/me') return json({ ok: true, org: {
      org_id: externalOrgId, org_role: orgRole, team_roles: { [externalTeamId]: teamRole },
    } })
    if (url.pathname === '/org/organisations/' + externalOrgId + '/teams/' + externalTeamId) {
      return json({ id: externalTeamId, orgId: externalOrgId, name: 'Design Studio' })
    }
    calls.push({ url, method: init?.method ?? 'GET',
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
      assertion: new Headers(init?.headers as HeadersInit).get('x-uoa-subject-assertion') })
    return options.upstreamStatus ? json({ error: 'UPSTREAM_REFUSAL' }, options.upstreamStatus) : json(receipt(), 200)
  }) as PinnedFetch
  const original = originalTransport(respond)
  const transport = { ...original, fetchImpl: (async (url: URL, init?: RequestInit) => {
    if (!url.pathname.startsWith('/domain/team-archives/')) return original.fetchImpl(url, init)
    assert.equal(url.origin, process.env.UOA_BASE_URL)
    assert.equal(url.searchParams.get('domain'), process.env.UOA_DOMAIN)
    assert.equal(url.searchParams.has('config_url'), false)
    assert.equal(init?.method, 'GET')
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('x-uoa-subject-assertion'), null)
    assert.equal(headers.get('authorization'), `Bearer ${createHash('sha256')
      .update(process.env.UOA_DOMAIN! + process.env.UOA_CLIENT_SECRET!).digest('hex')}`)
    return respond(url, init)
  }) as PinnedFetch }
  registerTeamArchiveRoutes(app, { prisma, authSecret: secret,
    requireActorContext: (_request, reply) => {
      if (authenticated) return actor
      reply.code(401).send({ error: { code: 'UNAUTHORIZED' } }); return null
    },
  } as Parameters<typeof registerTeamArchiveRoutes>[1], transport)
  const prepare = async () => {
    const result = await app.inject({ method: 'POST', url: `/api/v1/identity/teams/${actor.tenant.teamId}/archive/prepare`, payload: { requestId: id } })
    assert.equal(result.statusCode, 200, result.body)
    return result.json().data.ticket as string
  }
  return { app, actor, id, calls, proofScopes, prepare,
    signOut: () => { authenticated = false }, demote: () => { orgRole = 'member'; teamRole = 'member' },
    setRoles: (org: string, team: string) => { orgRole = org; teamRole = team } }
}

test('preparation has no lifecycle effects and final submission uses a fresh exact-team UOA assertion', async () => withUoaEnv(async () => {
  const fixture = makeApp()
  try {
    const ticket = await fixture.prepare()
    assert.equal(fixture.calls.length, 0)
    const result = await fixture.app.inject({ method: 'POST', url: `/api/v1/identity/teams/${fixture.actor.tenant.teamId}/archive`, payload: { ticket } })
    assert.equal(result.statusCode, 202, result.body)
    assert.equal(result.json().data.billing_stopped, false)
    assert.equal(fixture.calls.length, 1)
    const call = fixture.calls[0]!
    assert.equal(call.url.pathname, `/org/organisations/${externalOrgId}/teams/${externalTeamId}/archive`)
    assert.ok(call.assertion)
    assert.deepEqual(JSON.parse(call.body!), { request_id: fixture.id, deletion_held: true })
    assert.deepEqual(fixture.proofScopes, [{ where: { organizationId: externalOrgId, teamId: externalTeamId,
      revokedAt: null }, orderBy: { id: 'asc' }, take: 20, select: { id: true } }])
  } finally { await fixture.app.close() }
}))

test('the completion receipt survives sign-out and grants no permission to submit another archive', async () => withUoaEnv(async () => {
  const fixture = makeApp({ billingStopped: true })
  try {
    const ticket = await fixture.prepare(); fixture.signOut()
    const result = await fixture.app.inject({ method: 'POST', url: '/api/team-archive/receipt', payload: { ticket } })
    assert.equal(result.statusCode, 200, result.body)
    assert.equal(result.json().data.status, 'ARCHIVED')
    assert.equal(fixture.calls[0]?.assertion, null)
    assert.equal(fixture.calls[0]?.url.searchParams.has('config_url'), false)
    const mutation = await fixture.app.inject({ method: 'POST', url: `/api/v1/identity/teams/${fixture.actor.tenant.teamId}/archive`, payload: { ticket } })
    assert.equal(mutation.statusCode, 401)
    assert.equal(fixture.calls.length, 1)
    const forged = await fixture.app.inject({ method: 'POST', url: '/api/team-archive/receipt', payload: { ticket: ticket + 'a' } })
    assert.equal(forged.statusCode, 403)
    assert.equal(fixture.calls.length, 1)
  } finally { await fixture.app.close() }
}))

test('a team switch or lost admin standing refuses final submission before any UOA effect', async () => withUoaEnv(async () => {
  const fixture = makeApp()
  try {
    const ticket = await fixture.prepare()
    const wrongTeam = await fixture.app.inject({ method: 'POST', url: '/api/v1/identity/teams/another-team/archive', payload: { ticket } })
    assert.equal(wrongTeam.statusCode, 403)
    fixture.actor.actionContext.agentCredentialId = 'delegated-agent'
    const agent = await fixture.app.inject({ method: 'POST', url: `/api/v1/identity/teams/${fixture.actor.tenant.teamId}/archive`, payload: { ticket } })
    assert.equal(agent.statusCode, 403)
    delete fixture.actor.actionContext.agentCredentialId
    fixture.demote()
    const demoted = await fixture.app.inject({ method: 'POST', url: `/api/v1/identity/teams/${fixture.actor.tenant.teamId}/archive`, payload: { ticket } })
    assert.equal(demoted.statusCode, 403)
    assert.equal(fixture.calls.length, 0)
  } finally { await fixture.app.close() }
}))

test('UOA refusal never produces a completion receipt or withdraws local sources', async () => withUoaEnv(async () => {
  const fixture = makeApp({ upstreamStatus: 403 })
  try {
    const ticket = await fixture.prepare()
    const result = await fixture.app.inject({ method: 'POST', url: `/api/v1/identity/teams/${fixture.actor.tenant.teamId}/archive`, payload: { ticket } })
    assert.equal(result.statusCode, 403, result.body)
    assert.equal(result.json().data, undefined)
    assert.equal(fixture.proofScopes.length, 0)
  } finally { await fixture.app.close() }
}))

test('a mismatched UOA receipt cannot certify another team or stop its sources', async () => withUoaEnv(async () => {
  const fixture = makeApp({ billingStopped: true, mismatchedReceipt: true })
  try {
    const ticket = await fixture.prepare()
    const result = await fixture.app.inject({ method: 'POST', url: '/api/team-archive/receipt', payload: { ticket } })
    assert.equal(result.statusCode, 500)
    assert.equal(fixture.proofScopes.length, 0)
  } finally { await fixture.app.close() }
}))


test('Danger is visible to team admins but archiving requires live organisation administration', async () => withUoaEnv(async () => {
  const fixture = makeApp()
  fixture.actor.actor.roles = ['member']
  fixture.setRoles('member', 'admin')
  const url = '/api/v1/identity/teams/' + fixture.actor.tenant.teamId + '/archive/access'
  try {
    const allowed = await fixture.app.inject({ url })
    assert.equal(allowed.statusCode, 200, allowed.body)
    assert.equal(allowed.json().data.visible, true)
    assert.equal(allowed.json().data.canArchive, false)
    const teamAdminAction = await fixture.app.inject({ method: 'POST',
      url: '/api/v1/identity/teams/' + fixture.actor.tenant.teamId + '/archive/prepare', payload: { requestId: fixture.id } })
    assert.equal(teamAdminAction.statusCode, 403)
    fixture.setRoles('admin', 'member')
    const ticket = await fixture.prepare()
    fixture.demote()
    const denied = await fixture.app.inject({ url })
    assert.equal(denied.json().data.visible, false)
    const action = await fixture.app.inject({ method: 'POST',
      url: '/api/v1/identity/teams/' + fixture.actor.tenant.teamId + '/archive', payload: { ticket } })
    assert.equal(action.statusCode, 403)
    assert.equal(fixture.calls.length, 0)
    assert.equal((await fixture.app.inject({ url: '/api/v1/identity/teams/other-team/archive/access' })).statusCode, 404)
  } finally { await fixture.app.close() }
}))
