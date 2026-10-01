import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'

import { disconnectControlPools, disconnectPrismaClient, getPrismaClient,
  assertExplicitAdmittedTeamTransaction } from '@nessie/db'
import { withTeamAuthority, type TeamAdmission, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { PrismaClient, type Prisma } from '@prisma/client'
import { canonicalJson, requestHash, type SourceAuthorizationRequest } from '@remember-ninja/learning'
import { SignJWT, createLocalJWKSet, exportJWK } from 'jose'
import Fastify from 'fastify'
import { Client } from 'pg'

import { issueSessionToken } from '../../src/auth/session.js'
import { createSessionTeamAdmission } from '../../src/services/session-team-admission.js'
import { registerRememberSourceAuthorityRoutes,
  type RememberSourceRouteDeps } from '../../src/routes/remember-source-authority.js'
import { requireIsolatedAuthFixture } from '../isolation-auth-fixture.js'

export const rememberFixtureKeys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const issuer = 'https://api.remember.ninja', audience = 'https://api.nessie.works'
export const rememberCallbackFixture = async () => {
  const url = requireIsolatedAuthFixture().migrationUrl
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  try {
  const prefix = randomUUID()
  const org = await fixture.organization.create({ data: { externalOrgId: `remember-org-${prefix}` } })
  const user = await fixture.user.create({ data: { uoaSub: prefix } })
  const [team, sibling] = await Promise.all(['external-team', 'sibling-team'].map(externalTeamId =>
    fixture.team.create({ data: { organizationId: org.id, externalOrgId: org.externalOrgId,
      externalTeamId: `${externalTeamId}-${prefix}` } })))
  assert.ok(team && sibling && org.externalOrgId && user.uoaSub)
  const sid = randomUUID(), secret = 'fixture-original-remember-session'
  await fixture.authSession.create({ data: { id: sid, userId: user.id,
    selectedOrganizationId: org.id, selectedTeamId: team.id } })
  const identity = { subject: prefix, organizationId: org.externalOrgId, teamId: team.externalTeamId!, tokenVersion: 5 }
  const issued = issueSessionToken({ org: org.id, proj: randomUUID(), team: team.id, sub: user.id,
    sg: '0', tv: 0, providerId: 'fixture-uoa', providerType: 'uoa', roles: ['member'], uoaIdentity: identity }, secret, 300, sid)
  await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
    subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
    provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,5,'fixture-uoa',$8,now()+interval '1 hour')`,
  [sid, user.id, org.id, team.id, org.externalOrgId, team.externalTeamId, prefix,
    createHash('sha256').update(issued.token).digest('hex')])
  const settings: UoaDelegatedIdentitySettings = { authBaseUrl: 'https://identity-remember-fixture.example',
    sourceDomain: 'nessie-remember-fixture.example', configUrl: 'https://nessie-remember-fixture.example/uoa.json',
    clientSecret: 'fixture-only', kid: 'fixture-uoa-key',
    privateKeyPem: rememberFixtureKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
  let duringRead: (() => Promise<void>) | undefined
  let live = true, outage = false
  const liveDeps = { settings, uoaConfigured: true, resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (input: Parameters<typeof fetch>[0]) => {
      assert.equal(new URL(String(input)).pathname, '/org/me')
      await duringRead?.()
      if (outage) throw new TypeError('fixture UOA unavailable')
      return new Response(JSON.stringify({ org: { org_id: org.externalOrgId, org_role: 'member',
        teams: live ? [team.externalTeamId, sibling.externalTeamId] : [sibling.externalTeamId] } }),
      { status: 200, headers: { 'content-type': 'application/json' } })
    } }
  const admit = createSessionTeamAdmission(secret, liveDeps)
  const prisma = getPrismaClient()
  const scope = async <T>(body: () => Promise<T>): Promise<T> =>
    withTeamAuthority((await admit(issued.token)).authority, async () => await body())
  const agent = await scope(() => prisma.agent.create({ data: { organizationId: org.id,
    name: 'Original Remember fixture', ownerUserId: user.id, visibility: 'private' } }))
  const ids = { org: org.id, team: team.id, user: user.id, agent: agent.id }
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), teamId: team.id, uoaIdentity: identity } })
  const cohort = { scope: 'personal' as const, subject: prefix, organizationId: identity.organizationId,
    teamId: identity.teamId, agentId: agent.id }
  const binding = { subject: prefix, organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: 5,
    localOrganizationId: org.id, localTeamId: team.id, agentId: agent.id, requestId: actor.actionContext.requestId,
    runId: null, destinationId: `knowledge:${agent.id}`, operation: 'memory.read' as const,
    bodyHash: requestHash({ endpoint: 'discover', body: {} }), grantId: randomUUID() }
  const source = { kind: 'artifact' as const, id: randomUUID(), rootId: '', revision: 'v1', epoch: 0 }
  source.rootId = source.id
  const request = { binding, cohort: null, processorId: null, sources: [],
    revisionSources: [{ revisionId: 'allowed', cohort, sources: [source] }] }
  const input: SourceAuthorizationRequest = { ...request, requestHash: requestHash(request) }
  const jwk = await exportJWK(rememberFixtureKeys.publicKey)
  const key = createLocalJWKSet({ keys: [{ ...jwk, kid: 'remember-test', alg: 'RS256' }] })
  const token = async (claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) => {
    const now = Math.floor(Date.now() / 1000)
    return new SignJWT({ iss: issuer, aud: audience, sub: prefix, iat: now, exp: now + 30,
      jti: `${prefix}:${randomUUID()}`, requestHash: input.requestHash, ...claims })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: 'remember-test', ...header }).sign(rememberFixtureKeys.privateKey)
  }
  const apps = [Fastify(), Fastify()]
  const start = (overrides: Partial<RememberSourceRouteDeps> = {}, replica = 0) =>
    registerRememberSourceAuthorityRoutes(apps[replica]!, { prisma, proofOptions: { issuer, audience, key },
      signingSettings: () => settings, continuationDependencies: liveDeps, ...overrides })
  const send = async (proof?: string, body: unknown = input, replica = 0) => await apps[replica]!.inject({ method: 'POST',
    url: '/api/internal/remember/source-authorize', payload: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(proof ? { 'X-Remember-Source-Request': proof } : {}) } })
  const capture = (lifetimeMs = 30_000) => prisma.$transaction(async tx => {
    assertExplicitAdmittedTeamTransaction()
    await tx.learningSourceGrant.create({ data: { id: binding.grantId, binding: binding as Prisma.InputJsonObject,
      actorContext: actor as Prisma.InputJsonObject, request: { endpoint: 'discover', cohort: null },
      expiresAt: new Date(Date.now() + lifetimeMs) } })
    const rows = await tx.$queryRaw<Array<{ captured: boolean }>>`SELECT security.capture_original_learning_callback(
      ${JSON.stringify({ grantId: binding.grantId, canonicalBinding: canonicalJson(binding) })}::jsonb) AS captured`
    assert.equal(rows[0]?.captured, true)
  })
  const grant = (lifetimeMs = 30_000) => scope(() => capture(lifetimeMs))
  const grantUnder = (authority: TeamAdmission) => withTeamAuthority(authority, async () => await capture())
  const budget = async () => Number((await offline.query(
    'SELECT checks_remaining FROM security.learning_callback_sources WHERE grant_id=$1', [binding.grantId])).rows[0]?.checks_remaining)
  return { prisma, fixture, offline, prefix, ids, actor, cohort, binding, source, input, sid, sibling, scope, token,
    start, send, grant, grantUnder, budget, key, liveDeps, now: Math.floor(Date.now() / 1000),
    setLive: (value: boolean) => { live = value }, setOutage: (value: boolean) => { outage = value },
    setDuringRead: (hook?: () => Promise<void>) => { duringRead = hook },
    cleanup: async () => { await Promise.all(apps.map(app => app.close()))
      await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools(), disconnectPrismaClient()]) },
  }
  } catch (error) {
    await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools(), disconnectPrismaClient()])
    throw error
  }
}
