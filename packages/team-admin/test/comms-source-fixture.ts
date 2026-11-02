import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { mockPinnedFetch } from '../../runtime/test/mock-pinned-fetch.js'

/** Actual encrypted custody and app factory; only the public UOA HTTP transport is a fixture. */
export const commsSourceFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const encryption = 'isolated-comms-source-test-key'
  const base = 'https://93.184.216.34'
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString()
  const settings = { authBaseUrl: base, sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
    kid: 'test', clientSecret: 'fixture', privateKeyPem }
  for (const [key, value] of Object.entries({ UOA_BASE_URL: base, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_CLIENT_SECRET: settings.clientSecret,
    UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'), UOA_CONFIG_JWT_KID: settings.kid })) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const org = await prisma.organization.create({ data: { name: null, externalOrgId: randomUUID() } })
  const people = await Promise.all(Array.from({ length: 3 }, () => prisma.user.create({
    data: { uoaSub: randomUUID(), email: null, displayName: null },
  })))
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Product workspace' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: null,
    externalOrgId: org.externalOrgId, externalTeamId: randomUUID() } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id,
    name: 'Clients responder', agentKind: 'shared', visibility: 'team' } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: org.id, teamId: team.id,
    provider: 'web', label: 'Support', address: 'product-owned-support', externalAccountId: randomUUID(), status: 'active' } })
  const proofIds: string[] = []
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.user.deleteMany({ where: { id: { in: people.map(person => person.id) } } })
    await prisma.$disconnect()
  })
  let locked = false
  let requests = 0
  let unavailable = false
  const inactive = new Set<string>()
  const response = (url: URL, reference: string) => {
    assert.equal(locked, false, 'no canonical HTTP while Clients locks are held')
    requests++
    if (url.pathname.endsWith('/members')) return { data: people.map(person => ({
      subject: person.uoaSub, orgRole: inactive.has(person.id) ? null : 'admin', teamRole: 'member', status: 'ACTIVE',
    })), meta: { hasMore: false } }
    if (url.pathname === '/org/assurance/validate') return { ok: true, active: true,
      assurance_id: reference, method: 'sso', policy_generation: 1,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString() }
    return { org: { org_id: org.externalOrgId, org_role: 'admin', teams: [team.externalTeamId],
      team_roles: { [team.externalTeamId!]: 'member' } } }
  }
  const fetchImpl = async (url: URL, init?: RequestInit) => {
    if (unavailable) return new Response('{}', { status: 503 })
    const body = JSON.parse(String(init?.body ?? '{}')) as { assurance_ref?: string }
    return new Response(JSON.stringify(response(url, body.assurance_ref ?? 'fixture')), { status: 200 })
  }
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) =>
    fetchImpl(new URL(input instanceof Request ? input.url : input.toString()), init))
  mockPinnedFetch(t)
  const resolver = createUoaAssuranceResolver(prisma, encryption)
  const admission = createUoaHumanAdmission(prisma, { settings, assuranceResolver: resolver,
    resolveHost: async () => ['93.184.216.34'], fetchImpl })
  const identity = async (index: number) => {
    const person = people[index]!
    const proof = randomUUID()
    proofIds.push(proof)
    const uoaIdentity = { subject: person.uoaSub!, organizationId: org.externalOrgId!,
      teamId: team.externalTeamId!, tokenVersion: 4, assuranceCredentialId: proof }
    await prisma.uoaAssuranceCredential.create({ data: { id: proof, assuranceId: proof,
      subject: uoaIdentity.subject, organizationId: uoaIdentity.organizationId, teamId: uoaIdentity.teamId,
      tokenVersion: 4, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', proof) } })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: person.id },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: 'comms-save', uoaIdentity } })
    const prepared = await prepareActorHumanAuthority(admission, actor)
    assert.equal(prepared.decision.status, 'allowed')
    assert.ok(prepared.actorContext)
    return { actor: prepared.actorContext, raw: actor, origin: captureActorAuthorityReference(actor), proof }
  }
  const transaction = async <T>(body: (tx: Prisma.TransactionClient) => Promise<T>) => {
    locked = true
    try { return await prisma.$transaction(body) } finally { locked = false }
  }
  return { prisma, org, people, team, agent, endpoint, identity, inactive, transaction,
    setUnavailable: () => { unavailable = true },
    freshDeps: () => ({ humanAuthority: createUoaHumanAdmission(prisma, { settings, assuranceResolver: resolver,
      resolveHost: async () => ['93.184.216.34'], fetchImpl }), assuranceResolver: resolver }),
    requests: () => requests, deps: { humanAuthority: admission, assuranceResolver: resolver } }
}
