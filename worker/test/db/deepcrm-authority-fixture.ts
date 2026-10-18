import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mock } from 'node:test'
import undici from 'undici'
import { decodeJwt } from 'jose'
import type { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

const encryption = 'deepcrm-isolated-custody-fixture-encryption'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://93.184.216.34', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'deepcrm-test', clientSecret: 'fixture', privateKeyPem }

/** Actual local custody and admission; only the upstream HTTP provider is hermetic. */
export const createDeepCrmAuthorityFixture = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; users: Array<{ id: string; uoaSub: string | null }>
}) => {
  const previous = { ...process.env }
  Object.assign(process.env, { UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_CLIENT_SECRET: settings.clientSecret,
    UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
    UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback' })
  const roles: Array<string | null | undefined> = ['member', 'admin', 'owner']
  const proofs = new Map<string, string>()
  for (const user of input.users) {
    const id = randomUUID()
    proofs.set(user.id, id)
    await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: `assurance-${id}`,
      subject: user.uoaSub!, organizationId: input.organizationId, teamId: input.teamId,
      tokenVersion: 3, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `reference-${id}`) } })
  }
  let requests = 0
  const provider = async (url: URL, init?: RequestInit): Promise<Response> => {
    requests++
    const header = new Headers(init?.headers).get('x-uoa-subject-assertion')
    const claims = header ? decodeJwt(header) : null
    const index = input.users.findIndex(user => user.uoaSub === claims?.sub)
    assert.ok(index >= 0, 'provider receives the original signed subject')
    let body: unknown
    if (url.pathname === '/org/assurance/validate') {
      const id = proofs.get(input.users[index]!.id)!
      body = { ok: true, active: true, assurance_id: `assurance-${id}`, method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString() }
    } else if (url.pathname === '/org/me') {
      body = { org: { org_id: input.organizationId, org_role: roles[index], teams: [input.teamId],
        team_roles: { [input.teamId]: 'member' } } }
    } else {
      assert.equal(url.pathname, `/org/organisations/${input.organizationId}/teams/${input.teamId}/members`)
      body = { data: input.users.map((user, i) => ({ subject: user.uoaSub,
        orgRole: roles[i], teamRole: 'member', status: 'ACTIVE' })), meta: { hasMore: false } }
    }
    return new Response(JSON.stringify(body), { status: 200 })
  }
  const transport = mock.method(undici, 'fetch', (url, init) => provider(new URL(String(url)), init as RequestInit))
  const resolver = createUoaAssuranceResolver(prisma, encryption)
  const admission = createUoaHumanAdmission(prisma, { settings, assuranceResolver: resolver,
    fetchImpl: provider, resolveHost: async () => ['93.184.216.34'] })
  return {
    resolver,
    requestCount: () => requests,
    setRole: (userId: string, role: string | null | undefined) => {
      roles[input.users.findIndex(user => user.id === userId)] = role
    },
    identity: (userId: string) => ({ subject: input.users.find(user => user.id === userId)!.uoaSub!,
      tokenVersion: 3, organizationId: input.organizationId, teamId: input.teamId,
      assuranceCredentialId: proofs.get(userId)! }),
    prepare: async (actor: AuthorizedActionContext) => {
      const prepared = await prepareActorHumanAuthority(admission, actor)
      assert.equal(prepared.decision.status, 'allowed')
      assert.ok(prepared.actorContext)
      return prepared.actorContext
    },
    cleanup: async () => {
      transport.mock.restore()
      for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]
      Object.assign(process.env, previous)
      await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: [...proofs.values()] } } })
    },
  }
}
