import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { decodeJwt } from 'jose'
import { createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing, type PinnedFetch } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { fixtureSql } from './execute/run-invocation.fixture.js'

/** Bound unit application: actual encrypted original custody/admission; only UOA HTTP is hermetic. */
export const createBoundWorkerAuthorityFixture = (input: {
  organizationId?: string; teamId?: string; userId?: string; subject?: string;
} = {}) => {
  const organizationId = input.organizationId ?? randomUUID(), teamId = input.teamId ?? randomUUID()
  const userId = input.userId ?? randomUUID(), subject = input.subject ?? randomUUID()
  const externalOrgId = `uoa-${organizationId}`, externalTeamId = `uoa-${teamId}`
  const encryption = 'isolated-worker-unit-custody'
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString()
  const settings = { authBaseUrl: 'https://uoa.fixture.test', sourceDomain: 'nessie.fixture.test',
    configUrl: 'https://nessie.fixture.test/config', kid: 'worker-fixture', clientSecret: 'fixture', privateKeyPem }
  const state = { role: 'member', teamActive: true, httpStatus: 200, requests: 0, tokenVersion: 0 }
  const identity = { subject, organizationId: externalOrgId, teamId: externalTeamId,
    tokenVersion: 4, assuranceCredentialId: randomUUID() }
  const credential = { id: identity.assuranceCredentialId, assuranceId: randomUUID(), subject,
    organizationId: externalOrgId, teamId: externalTeamId, tokenVersion: 4, clientDomain: settings.sourceDomain,
    revokedAt: null as Date | null, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'original-confidential-fixture-reference') }
  const custodyQuery = (...args: unknown[]) => {
    const sql = fixtureSql(args)
    if (!sql.text.includes('FROM uoa_assurance_credentials')) return undefined
    assert(sql.text.includes('FOR SHARE'), 'protected consumption locks original custody')
    return sql.values[0] === credential.id ? [credential] : []
  }
  const prisma = {
    organization: { findUnique: async () => ({ id: organizationId, externalOrgId }) },
    user: { findUnique: async ({ where }: { where: { id: string } }) => where.id === userId
      ? { id: userId, uoaSub: subject, tokenVersion: state.tokenVersion } : null },
    team: { findFirst: async ({ where }: { where: { id: string } }) => where.id === teamId
      ? { id: teamId, externalOrgId, externalTeamId, systemManaged: false } : null,
    findMany: async () => [{ id: teamId }] },
    organizationMember: { findFirst: async () => { throw new Error('Bound authority cannot use a membership mirror') },
      findUnique: async () => { throw new Error('Bound roles cannot use a membership mirror') } },
    productAccountLink: { findUnique: async () => { throw new Error('A newer login is never original authority') } },
    uoaAssuranceCredential: { findUnique: async ({ where }: { where: { id: string } }) =>
      where.id === credential.id ? credential : null },
    $queryRaw: async (...args: unknown[]) => {
      const rows = custodyQuery(...args)
      assert(rows, 'unmodelled fixture SQL')
      return rows
    },
  } as unknown as PrismaClient
  const resolver = createUoaAssuranceResolver(prisma, encryption)
  const fetchImpl: PinnedFetch = async (url, init) => {
    state.requests++
    const token = new Headers(init?.headers).get('x-uoa-subject-assertion')
    assert(token, 'human reads carry their original signed subject assertion')
    const claims = decodeJwt(token)
    assert.equal(claims.sub, subject)
    assert.equal(claims.assurance_ref, 'original-confidential-fixture-reference')
    if (state.httpStatus !== 200) return new Response('{}', { status: state.httpStatus })
    if (url.pathname === '/org/assurance/validate') return new Response(JSON.stringify({
      ok: true, active: true, assurance_id: credential.assuranceId, method: 'sso', policy_generation: 1,
      expires_at: credential.expiresAt.toISOString(), recheck_by: new Date(Date.now() + 60_000).toISOString(),
    }))
    assert.equal(url.pathname, '/org/me')
    return new Response(JSON.stringify({ org: { org_id: externalOrgId, org_role: state.role,
      teams: state.teamActive ? [externalTeamId] : [], team_roles: { [externalTeamId]: 'member' } } }))
  }
  const deps = { settings, assuranceResolver: resolver, fetchImpl, resolveHost: async () => ['93.184.216.34'] }
  const admission = createUoaHumanAdmission(prisma, deps)
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: 'original-unit-source', uoaIdentity: identity } })
  return { prisma, admission, actor, identity, credential, state, deps, resolver, custodyQuery,
    organizationId, teamId, userId, externalOrgId, externalTeamId,
    prepare: async (source: AuthorizedActionContext = actor) => {
      const prepared = await prepareActorHumanAuthority(admission, source)
      assert.equal(prepared.decision.status, 'allowed')
      assert(prepared.actorContext)
      return prepared.actorContext
    },
  }
}
