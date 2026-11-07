import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient, type SecretScopeType } from '@prisma/client'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

/** Drain the real query event stream before asserting that a policy path made no identity reads/writes. */
export const loggedVaultPrisma = () => {
  const queries: string[] = []
  const marker = 'SELECT 1 /* vault_authority_query_barrier */'
  let barrierDone: (() => void) | undefined
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  prisma.$on('query', event => {
    if (event.query === marker) barrierDone?.()
    else queries.push(event.query)
  })
  const drainQueries = async () => {
    const drained = new Promise<void>(resolve => { barrierDone = resolve })
    await prisma.$queryRawUnsafe(marker)
    await drained
    barrierDone = undefined
  }
  return { prisma, queries, drainQueries }
}

/** Real PostgreSQL and generic admission; every remote UOA response is synthetic. No live vault. */
export const vaultAuthorityFixture = async (t: TestContext) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('LIVE_NETWORK_FORBIDDEN_IN_VAULT_AUTHORITY_FIXTURE')
  })
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString()
  const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
    configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem: key }
  const env = { UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_JWKS_URL: 'https://nessie.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.test/callback', UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(key).toString('base64'), UOA_CLIENT_SECRET: settings.clientSecret,
    INFISICAL_API_URL: 'https://vault.test', INFISICAL_PROJECT_ID: 'fixture', INFISICAL_SERVICE_TOKEN: 'fixture',
    INFISICAL_SERVICE_TOKEN_FILE: '' }
  const saved = new Map(Object.keys(env).map(name => [name, process.env[name]]))
  Object.assign(process.env, env)
  const { prisma, queries, drainQueries } = loggedVaultPrisma()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const people = await Promise.all([0, 1, 2].map(() => prisma.user.create({ data: {
    uoaSub: randomUUID(), email: null, displayName: null,
  } })))
  const user = people[0]!
  const recipient = people[1]!
  const stranger = people[2]!
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Anchor' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const secondProject = await prisma.project.create({ data: {
    organizationId: organization.id, teamId: team.id, name: 'Independent product project',
  } })
  const siblingAnchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Sibling' } })
  const sibling = await prisma.team.create({ data: { projectId: siblingAnchor.id,
    externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null } })
  await prisma.project.update({ where: { id: siblingAnchor.id }, data: { teamId: sibling.id } })
  const proofId = randomUUID()
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 1, assuranceCredentialId: proofId }
  const encryption = 'synthetic-vault-authority-test-ring'
  await prisma.uoaAssuranceCredential.create({ data: { id: proofId, assuranceId: 'fixture-assurance',
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: 1, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'synthetic-proof-reference') } })
  const state = { role: 'member', active: true, offline: false, stale: false, targetActive: true,
    targetSubject: recipient.uoaSub!, repeatedTarget: false }
  const requests: string[] = []
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: async (url: URL) => {
    requests.push(url.pathname)
    if (state.offline) return new Response('{}', { status: 503 })
    if (url.pathname === '/org/assurance/validate') return new Response(JSON.stringify({
      ok: true, active: state.active, assurance_id: 'fixture-assurance', method: 'sso', policy_generation: 1,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + (state.stale ? -1 : 60_000)).toISOString(),
    }))
    if (url.pathname === '/org/me') return new Response(JSON.stringify({ org: {
      org_id: identity.organizationId, org_role: state.role, teams: state.active ? [identity.teamId] : [],
      team_roles: state.active ? { [identity.teamId]: 'member' } : {},
    } }))
    assert.equal(url.pathname, `/org/organisations/${identity.organizationId}/teams/${identity.teamId}/members`)
    assert.equal(url.searchParams.get('status'), 'ACTIVE')
    const rows = state.targetActive ? [{ subject: state.targetSubject, orgRole: 'member', teamRole: 'member',
      status: 'ACTIVE', identity: { email: 'fixture@example.test', displayName: 'Synthetic recipient' } }] : []
    return new Response(JSON.stringify({ data: state.repeatedTarget ? [...rows, ...rows] : rows,
      meta: { hasMore: false } }))
  } }
  const assuranceResolver = createUoaAssuranceResolver(prisma, encryption)
  const admission = createUoaHumanAdmission(prisma, { settings, ...transport, assuranceResolver })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id,
    roles: ['owner'] }, tenant: { organizationId: organization.id, teamId: team.id, projectId: project.id },
    actionContext: { requestId: randomUUID(), teamId: team.id, uoaIdentity: identity } })
  const actor = async () => {
    const result = await prepareActorHumanAuthority(admission, source, { fresh: true })
    assert.ok(result.actorContext, `fixture admission: ${result.decision.status}`)
    return result.actorContext
  }
  const secret = (name: string, scopeType: SecretScopeType, scopeId: string, ownerUoaSubject: string | null = null,
    locked = false) => prisma.secret.create({ data: { name, scopeType, scopeId, ownerUoaSubject, locked,
    organizationId: organization.id, createdById: user.id, reference: `sec_${randomUUID().replaceAll('-', '')}`,
    vaultReference: `infisical://fixture/immutable/${randomUUID()}` } })
  t.after(async () => {
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: proofId } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { OR: [{ id: { in: people.map(person => person.id) } },
      { uoaSub: { in: people.map(person => person.uoaSub!) } }] } })
    await prisma.$disconnect()
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  return { prisma, organization, user, recipient, stranger, project, secondProject, siblingAnchor, sibling,
    team, proofId, source, actor, state, secret, transport, requests, queries, drainQueries }
}
