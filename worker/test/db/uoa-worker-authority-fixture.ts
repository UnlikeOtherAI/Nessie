import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mock } from 'node:test'
import undici from 'undici'
import { decodeJwt } from 'jose'
import type { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

const encryption = 'worker-isolated-custody-fixture-encryption'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://93.184.216.34', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'worker-test', clientSecret: 'fixture', privateKeyPem }

/** Actual local custody and admission; only the upstream HTTP provider is hermetic. */
export const createUoaWorkerAuthorityFixture = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; externalOrganizationId?: string; externalTeamId?: string
  teamName?: string
  /** `guestInviteId`: UOA calls them a guest of the team, through this accepted invitation. */
  users: Array<{ id: string; uoaSub: string | null; guestInviteId?: string }>
}) => {
  const organizationId = input.externalOrganizationId ?? input.organizationId
  const teamId = input.externalTeamId ?? input.teamId
  const previous = { ...process.env }
  Object.assign(process.env, { UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain,
    UOA_CONFIG_URL: settings.configUrl, UOA_CLIENT_SECRET: settings.clientSecret,
    UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
    UOA_JWKS_URL: 'https://nessie.test/jwks', UOA_REDIRECT_URL: 'https://nessie.test/callback' })
  const roles: Array<string | null | undefined> = ['member', 'admin', 'owner']
  const proofs = new Map<string, string>()
  const versions = new Map(input.users.map(user => [user.id, 3]))
  const allProofs: string[] = []
  for (const user of input.users) {
    const id = randomUUID()
    proofs.set(user.id, id)
    allProofs.push(id)
    await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: `assurance-${id}`,
      subject: user.uoaSub!, organizationId, teamId,
      tokenVersion: 3, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `reference-${id}`) } })
  }
  let requests = 0
  let unavailable = false
  let clockOffset = 0
  /** UOA's approval of shared inference for this team: its live generation, or none. */
  let inferenceGrant: string | null = null
  const familyIds: string[] = []
  const provider = async (url: URL, init?: RequestInit): Promise<Response> => {
    requests++
    if (unavailable) return new Response('{}', { status: 503 })
    if (url.pathname === `/domain/teams/${teamId}/nessie-inference`) {
      assert.equal(url.searchParams.get('org_id'), organizationId)
      return new Response(JSON.stringify({ allowed: inferenceGrant !== null, grant: inferenceGrant }))
    }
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
      const inviteId = input.users[index]!.guestInviteId
      body = { org: { org_id: organizationId, org_role: inviteId ? 'guest' : roles[index], teams: [teamId],
        team_roles: { [teamId]: inviteId ? 'guest' : 'member' },
        ...(input.teamName || inviteId ? { team_directory: [{ orgId: organizationId, teamId,
          name: input.teamName ?? 'Team', ...(inviteId ? { role: 'guest', guestInvitation: { inviteId } } : {}) }] }
          : {}) } }
    } else {
      assert.equal(url.pathname, `/org/organisations/${organizationId}/teams/${teamId}/members`)
      body = { data: input.users.map((user, i) => ({ subject: user.uoaSub,
        orgRole: roles[i], teamRole: 'member', status: 'ACTIVE' })), meta: { hasMore: false } }
    }
    return new Response(JSON.stringify(body), { status: 200 })
  }
  const fetchWithGuard = undici.fetch.bind(undici)
  const transport = mock.method(undici, 'fetch', (url, init) => {
    const destination = new URL(String(url))
    // The combined UOA and worker fixture runs a real scripted loopback sink.
    // Only its configured transport may bypass the authority double.
    const model = Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly'))
      && process.env.NESSIE_MODEL_BASE_URL
      ? new URL(process.env.NESSIE_MODEL_BASE_URL) : null
    if (model?.protocol === 'http:' && model.hostname === '127.0.0.1' && destination.origin === model.origin) {
      return fetchWithGuard(url, init)
    }
    return provider(destination, init as RequestInit)
  })
  const resolver = createUoaAssuranceResolver(prisma, encryption)
  const admission = createUoaHumanAdmission(prisma, { settings, assuranceResolver: resolver,
    fetchImpl: provider, resolveHost: async () => ['93.184.216.34'] }, () => Date.now() + clockOffset)
  return {
    resolver,
    admission,
    issueSuccessor: async (userId: string, tokenVersion = 3) => {
      const user = input.users.find(candidate => candidate.id === userId)!
      const id = randomUUID()
      await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: `assurance-${id}`,
        subject: user.uoaSub!, organizationId, teamId,
        tokenVersion, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
        ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `reference-${id}`) } })
      proofs.set(userId, id)
      versions.set(userId, tokenVersion)
      allProofs.push(id)
    },
    /** The person is signed in to Nessie now, so a choice they saved can be admitted without them. */
    openSignIn: async (userId: string) => {
      const user = input.users.find(candidate => candidate.id === userId)!
      const familyId = randomUUID(), tokenId = randomUUID(), proofId = proofs.get(userId)!
      const expiresAt = new Date(Date.now() + 600_000)
      familyIds.push(familyId)
      await prisma.uoaAssuranceCredential.update({ where: { id: proofId }, data: { familyId } })
      await prisma.refreshToken.create({ data: { id: tokenId, userId, familyId, sessionId: randomUUID(),
        providerId: 'uoa', providerType: 'oidc', tokenHash: `fixture-${tokenId}`, expiresAt } })
      await prisma.uoaSessionCredential.create({ data: { familyId, userId, providerId: 'uoa',
        subject: user.uoaSub!, tokenVersion: versions.get(userId)!, organizationId, teamId,
        assuranceCredentialId: proofId, configUrl: settings.configUrl, refreshTokenHash: `fixture-${tokenId}`,
        refreshTokenCiphertext: 'fixture-sealed', refreshTokenIv: 'fixture-iv', refreshTokenAuthTag: 'fixture-tag',
        refreshTokenExpiresAt: expiresAt, lastLocalTokenId: tokenId } })
    },
    setInferenceGrant: (grant: string | null) => { inferenceGrant = grant },
    requestCount: () => requests,
    setUnavailable: (value: boolean) => { unavailable = value; clockOffset = value ? 65_000 : 0 },
    setRole: (userId: string, role: string | null | undefined) => {
      roles[input.users.findIndex(user => user.id === userId)] = role
    },
    identity: (userId: string) => ({ subject: input.users.find(user => user.id === userId)!.uoaSub!,
      tokenVersion: versions.get(userId)!, organizationId, teamId,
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
      await prisma.uoaSessionCredential.deleteMany({ where: { familyId: { in: familyIds } } })
      await prisma.refreshToken.deleteMany({ where: { familyId: { in: familyIds } } })
      await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: allProofs } } })
    },
  }
}
