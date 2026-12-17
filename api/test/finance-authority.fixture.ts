import assert from 'node:assert/strict'
import { createHash, createPublicKey, generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createUoaAssuranceResolver, createUoaHumanAdmission, prepareActorHumanAuthority,
  type PinnedFetch } from '@nessie/runtime'
import { persistUoaAssurance } from '../src/services/uoa-assurance.js'

const signingSettings = () => ({ authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'finance-authority-test', clientSecret: 'fixture',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString() })
let sharedSettings: ReturnType<typeof signingSettings> | undefined

/** Same app-owned factory and encrypted original custody as production; only signed UOA HTTP answers vary.
 * Uses the caller's isolated DB connection, with no global environment changes or second identity reader.
 */
export const createFinanceHumanAuthority = async (prisma: PrismaClient, original: AuthorizedActionContext,
  externalTeamIds: string[], lifetimeSeconds = 600) => {
  const settings = sharedSettings ??= signingSettings()
  const identity = { ...original.actionContext.uoaIdentity!, assuranceCredentialId: randomUUID() }
  const encryption = 'finance-custody-' + randomUUID(), reference = 'finance-original-' + randomUUID()
  const proof = { id: identity.assuranceCredentialId, assuranceId: randomUUID(),
    reference, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + lifetimeSeconds * 1000) }
  await persistUoaAssurance(prisma, identity, proof, encryption)
  const resolver = createUoaAssuranceResolver(prisma, encryption), publicKey = createPublicKey(settings.privateKeyPem)
  const state = { role: 'member', teamIds: [...externalTeamIds],
    teamRoles: Object.fromEntries(externalTeamIds.map(id => [id, 'member'])),
    unavailable: false, active: true, now: null as number | null, uoaNow: null as number | null, signedRequests: 0 }
  const verifyRequest = (url: URL, init?: RequestInit) => {
    const target = new URL(String(url)), headers = new Headers(init?.headers)
    assert.equal(target.origin, settings.authBaseUrl)
    assert.equal(target.searchParams.get('domain'), settings.sourceDomain)
    assert.equal(target.searchParams.get('config_url'), settings.configUrl)
    assert.equal(headers.get('authorization'), 'Bearer ' + createHash('sha256')
      .update(settings.sourceDomain + settings.clientSecret).digest('hex'))
    const parts = headers.get('x-uoa-subject-assertion')!.split('.')
    assert.equal(parts.length, 3)
    const [header, payload, signature] = parts
    assert.deepEqual(JSON.parse(Buffer.from(header!, 'base64url').toString()),
      { alg: 'RS256', kid: settings.kid, typ: 'JWT' })
    assert.equal(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey,
      Buffer.from(signature!, 'base64url')), true)
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
    assert.equal(claims.sub, identity.subject)
    assert.equal(claims.tv, identity.tokenVersion)
    assert.equal(claims.assurance_ref, reference)
    assert.equal(claims.iss, settings.sourceDomain)
    assert.equal(claims.aud, settings.authBaseUrl + '/org')
    assert.equal(claims.exp, claims.iat + 60)
    assert.deepEqual(claims.active, { orgId: identity.organizationId, teamId: identity.teamId })
    state.signedRequests++
    return target
  }
  const fetchImpl: PinnedFetch = async (url, init) => {
    const target = verifyRequest(url, init)
    assert.ok(['/org/me', '/org/assurance/validate'].includes(target.pathname))
    if (state.unavailable) return new Response('{}', { status: 503 })
    if (target.pathname === '/org/assurance/validate') {
      assert.equal(init?.method, 'POST')
      assert.deepEqual(JSON.parse(String(init?.body)), { assurance_ref: reference,
        org_id: identity.organizationId, team_id: identity.teamId })
      return new Response(JSON.stringify({ ok: true, active: state.active, assurance_id: 'finance-original',
        method: 'sso', policy_generation: 1, expires_at: new Date(Date.now() + lifetimeSeconds * 1000).toISOString(),
        recheck_by: new Date((state.uoaNow ?? Date.now()) + 60_000).toISOString() }))
    }
    return new Response(JSON.stringify({ org: { org_id: identity.organizationId, org_role: state.role,
      teams: state.teamIds, team_roles: state.teamRoles } }))
  }
  const admission = createUoaHumanAdmission(prisma, { settings, assuranceResolver: resolver,
    fetchImpl, resolveHost: async () => ['93.184.216.34'] }, () => state.now ?? Date.now())
  const source = { ...original, actionContext: { ...original.actionContext, uoaIdentity: identity } }
  const admit = async () => {
    const prepared = await prepareActorHumanAuthority(admission, source, { fresh: true })
    assert.ok(prepared.actorContext, 'Finance original authority must be admitted by the actual factory')
    return prepared.actorContext
  }
  return { state, identity, admit, admission, encryption, proof, settings, resolver, verifyRequest,
    configUrl: settings.configUrl, close: async () => {
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: identity.assuranceCredentialId } })
  } }
}

/** Ordinary unbound installs still use the real app factory and canonical local memberships. */
export const admitLocalFinanceHuman = async (prisma: PrismaClient, source: AuthorizedActionContext) => {
  const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false, settings: null })
  const prepared = await prepareActorHumanAuthority(admission, source, { fresh: true })
  assert.ok(prepared.actorContext)
  return prepared.actorContext
}
