import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { AuthProviderConfigSchema, loadConfig } from '@nessie/config'
import { disconnectControlPools, disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { installPersonalSettingsRelay, loadUoaDelegatedIdentitySettings } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'

import { establishUoaCodeSession } from '../src/services/uoa-code-session.js'
import { UOA_TEAM_SWITCH_GRANT } from '../src/services/uoa-session.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; the original issuer fixture cannot skip.`)
  return value
}
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const decode = (token: string): { sub: string; active: { orgId: string; teamId: string }; tv: number } =>
  JSON.parse(Buffer.from(token.replace(/^Bearer /, '').split('.')[1]!, 'base64url').toString())

/** Controlled issuer transport with real confidential exchange, AUTH birth, SID and cookie producers. */
export const createConfidentialUoaIssuerFixture = async (options: {
  authBaseUrl?: string; prisma?: PrismaClient; authSecret?: string
  encryption?: { activeVersion: string; keys: Record<string, string> }
} = {}) => {
  const prisma = options.prisma ?? getPrismaClient({ connectionLimit: 4 })
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const domain = 'nessie-code-fixture.example'
  const env = {
    UOA_BASE_URL: options.authBaseUrl ?? 'https://uoa-code-fixture.example', UOA_DOMAIN: domain,
    UOA_CONFIG_URL: `https://${domain}/uoa.json`, UOA_JWKS_URL: `https://${domain}/jwks.json`,
    UOA_REDIRECT_URL: `https://${domain}/login`, UOA_CLIENT_SECRET: 'fixture-code-domain-secret',
    UOA_CONFIG_JWT_KID: 'fixture-code-kid', UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(pem).toString('base64'),
    UOA_BILLING_APP_KEY_NESSIE: `uoa_app_${'a'.repeat(32)}`,
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify({ ...keys.privateKey.export({ format: 'jwk' }),
      kid: 'fixture-billing-kid', alg: 'RS256', use: 'sig' }),
  }
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.assign(process.env, env)
  const settings = loadUoaDelegatedIdentitySettings()
  assert.ok(settings)
  const org = `code-org-${randomUUID()}`
  const teams = [`code-team-a-${randomUUID()}`, `code-team-b-${randomUUID()}`]
  const organizations = new Map<string, string[]>([[org, teams]])
  const organizationForTeam = new Map(teams.map((teamId) => [teamId, org] as const))
  const subject = `code-person-${randomUUID()}`
  const people = new Set([subject])
  const peopleByOrganization = new Map([[org, new Set([subject])]])
  type IssuerTarget = { subject: string; teamId: string; organizationId: string }
  const codeTargets = new Map<string, IssuerTarget>()
  const refreshTargets = new Map<string, IssuerTarget>()
  const issuedAccessTokens = new Map<string, { subject: string; organizationId: string }>()
  const clientHash = createHash('sha256').update(domain + env.UOA_CLIENT_SECRET).digest('hex')
  const state = { role: 'admin', excluded: false, wrongClient: false,
    roles: new Map<string, string>(),
    settingsReads: 0, billingReads: 0, codeExchanges: 0, switchExchanges: 0, locale: 'cs',
    afterBilling: undefined as (() => Promise<void>) | undefined,
    afterSettings: undefined as (() => Promise<void>) | undefined,
    afterRenewal: undefined as (() => Promise<void>) | undefined,
    tokenTransform: undefined as ((value: { subject: string; teamId: string })
      => { subject: string; teamId: string }) | undefined,
    switchFailure: undefined as string | undefined,
    excludedTeams: new Set<string>(),
    excludedPersonTeams: new Map<string, Set<string>>(),
    excludedOrganizationPeople: new Map<string, Set<string>>(),
  }
  const profile = (person: string) => ({ email: `${person}@fixture.example`, name: `Live ${person}` })
  const access = (person: string, teamId: string, organizationId: string) => {
    const orgTeams = organizations.get(organizationId)!
    const token = `${encode({ alg: 'HS256' })}.${encode({
    ...profile(person), sub: person, tv: 7, domain, client_id: state.wrongClient ? 'foreign-client' : clientHash,
    active: { orgId: organizationId, teamId }, exp: Math.floor(Date.now() / 1000) + 300,
    org: { org_id: organizationId, org_role: state.roles.get(person) ?? state.role,
      teams: orgTeams, team_roles: Object.fromEntries(orgTeams.map((id) => [id, 'member'])) },
    })}.fixtureIssuerSignature`
    issuedAccessTokens.set(token, { subject: person, organizationId })
    return token
  }
  const live = (person: string, organizationId: string) => {
    const orgTeams = organizations.get(organizationId) ?? []
    return { org: { org_id: organizationId, org_role: state.roles.get(person) ?? state.role,
    teams: state.excluded || state.excludedOrganizationPeople.get(organizationId)?.has(person) ? []
      : orgTeams.filter((id) => !state.excludedTeams.has(id)
      && !state.excludedPersonTeams.get(person)?.has(id)),
    team_roles: Object.fromEntries(orgTeams.map((id) => [id, 'member'])), pending_invites: [],
    team_directory: orgTeams.map((id, index) => ({
      orgId: organizationId, teamId: id, name: `Team ${index + 1}`, orgName: 'Live Org',
    })),
  } }
  }
  const deps = { settings, uoaConfigured: true, resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (request: unknown, init?: RequestInit) => {
      const path = new URL(String(request)).pathname
      const headers = new Headers(init?.headers)
      if (path === '/auth/token') {
        assert.equal(headers.get('authorization'), `Bearer ${clientHash}`)
        const body = JSON.parse(String(init?.body)) as { code?: string; code_verifier?: string;
          grant_type?: string; refresh_token?: string; organization_id?: string; team_id?: string }
        const predecessor = body.grant_type ? refreshTargets.get(body.refresh_token!) : codeTargets.get(body.code!)
        assert.ok(predecessor)
        const switching = body.grant_type === UOA_TEAM_SWITCH_GRANT
        if (switching) {
          state.switchExchanges += 1
          assert.equal(body.organization_id, predecessor.organizationId)
          assert.ok(organizations.get(body.organization_id!)?.includes(body.team_id!))
          if (state.switchFailure) return Response.json({ code: state.switchFailure }, { status: 403 })
        }
        const selected = { ...predecessor, teamId: switching ? body.team_id! : predecessor.teamId }
        const target = { ...selected, ...state.tokenTransform?.(selected), organizationId: selected.organizationId }
        assert.ok(target)
        if (!body.grant_type) {
          state.codeExchanges += 1
          assert.equal(body.code_verifier, 'fixture-original-code-verifier')
          codeTargets.delete(body.code!)
        } else {
          await state.afterRenewal?.()
          refreshTargets.delete(body.refresh_token!)
        }
        const refresh = `fixture-uoa-refresh-${randomUUID()}`
        refreshTargets.set(refresh, target)
        return Response.json({
          token_type: 'Bearer', access_token: access(target.subject, target.teamId, target.organizationId),
          refresh_token: refresh, expires_in: 300, refresh_token_expires_in: 3600 })
      }
      if (path === '/org/me') {
        assert.equal(headers.get('authorization'), `Bearer ${clientHash}`)
        const assertion = headers.get('x-uoa-subject-assertion')
        const accessToken = headers.get('x-uoa-access-token')?.replace(/^Bearer /, '')
        // Login reads with its actual issued access token; live admissions use
        // the product's delegated subject assertion. Neither selects a person.
        const decodedAssertion = assertion ? decode(assertion) : undefined
        const issued = issuedAccessTokens.get(accessToken ?? '')
        const person = decodedAssertion?.sub ?? issued?.subject
        const organizationId = decodedAssertion?.active.orgId ?? issued?.organizationId
        assert.ok(person, 'The directory needs an original issued token or subject assertion.')
        assert.ok(organizationId && organizations.has(organizationId))
        assert.ok(peopleByOrganization.get(organizationId)?.has(person))
        return Response.json(live(person, organizationId))
      }
      const descriptorTeam = [...organizationForTeam].find(([id, organizationId]) =>
        path === `/org/organisations/${encodeURIComponent(organizationId)}/teams/${encodeURIComponent(id)}`)
      if (descriptorTeam) {
        assert.equal(headers.get('authorization'), `Bearer ${clientHash}`)
        assert.ok(headers.get('x-uoa-subject-assertion'))
        const organizationTeams = organizations.get(descriptorTeam[1])!
        return Response.json({ id: descriptorTeam[0], orgId: descriptorTeam[1],
          name: `Team ${organizationTeams.indexOf(descriptorTeam[0]) + 1}` })
      }
      const rosterTeam = [...organizationForTeam].find(([id, organizationId]) =>
        path === `/org/organisations/${encodeURIComponent(organizationId)}/teams/${encodeURIComponent(id)}/members`)
      if (rosterTeam) {
        assert.equal(headers.get('authorization'), `Bearer ${clientHash}`)
        assert.ok(headers.get('x-uoa-subject-assertion'))
        const members = [...(peopleByOrganization.get(rosterTeam[1]) ?? [])].filter((person) =>
          !state.excluded && !state.excludedOrganizationPeople.get(rosterTeam[1])?.has(person)
          && !state.excludedTeams.has(rosterTeam[0]) && !state.excludedPersonTeams.get(person)?.has(rosterTeam[0]))
        return Response.json({ data: members.map((person) => ({ subject: person,
          teamId: rosterTeam[0], teamRole: 'member', status: 'ACTIVE',
          identity: { displayName: profile(person).name, email: profile(person).email } })),
        meta: { hasMore: false } })
      }
      if (path === '/billing/v1/service-access/confirm') {
        const body = JSON.parse(String(init?.body)) as { organisation_id: string; team_id: string; user_id: string }
        assert.ok(organizations.has(body.organisation_id))
        assert.ok(organizations.get(body.organisation_id)?.includes(body.team_id))
        assert.ok(body.user_id)
        state.billingReads += 1
        await state.afterBilling?.()
        return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
      }
      assert.equal(path, '/settings/me/global')
      const claims = decode(headers.get('x-uoa-access-token')!)
      assert.ok(people.has(claims.sub))
      assert.ok(organizations.get(claims.active.orgId)?.includes(claims.active.teamId))
      if (init?.method === 'PATCH') {
        state.locale = (JSON.parse(String(init.body)) as { settings: { locale: string } }).settings.locale
      }
      state.settingsReads += 1
      await state.afterSettings?.()
      return Response.json({ ok: true, namespace: 'global', settings: { locale: state.locale, pushEnabled: true } })
    },
  }
  const encryption = options.encryption
    ?? { activeVersion: 'fixture-code-v1', keys: { 'fixture-code-v1': 'fixture-code-encryption-root' } }
  installPersonalSettingsRelay({ keyRing: encryption, settings, deps })
  const base = loadConfig({ cwd: process.cwd(), env: { DATABASE_URL: required('DATABASE_URL'), NESSIE_MODE: 'local' },
    argv: [] })
  const provider = AuthProviderConfigSchema.parse({ providerId: 'fixture-uoa-code', type: 'uoa', label: 'UOA' })
  const config = { ...base, auth: { ...base.auth, providers: [provider], tokenTtlSeconds: 300,
    refreshTokenTtlSeconds: 3600 } }
  const authSecret = options.authSecret ?? 'fixture-code-login-session-secret'
  const bootstrapErrors: unknown[] = []
  const login = (teamId: string, person = subject, organizationId = organizationForTeam.get(teamId)!) => {
    people.add(person)
    const organizationPeople = peopleByOrganization.get(organizationId) ?? new Set<string>()
    organizationPeople.add(person)
    peopleByOrganization.set(organizationId, organizationPeople)
    const code = `fixture-code-${randomUUID()}`
    assert.ok(organizations.get(organizationId)?.includes(teamId))
    codeTargets.set(code, { subject: person, teamId, organizationId })
    return establishUoaCodeSession({ authSecret, config, encryption, prisma, provider, code,
      codeVerifier: 'fixture-original-code-verifier', redirectUri: env.UOA_REDIRECT_URL,
      locale: 'en-GB', deps, onBootstrapError: (error) => bootstrapErrors.push(error) })
  }
  const code = (teamId: string, person = subject, organizationId = organizationForTeam.get(teamId)!): string => {
    people.add(person)
    const organizationPeople = peopleByOrganization.get(organizationId) ?? new Set<string>()
    organizationPeople.add(person)
    peopleByOrganization.set(organizationId, organizationPeople)
    const value = `fixture-code-${randomUUID()}`
    assert.ok(organizations.get(organizationId)?.includes(teamId))
    codeTargets.set(value, { subject: person, teamId, organizationId })
    return value
  }
  const addOrganization = () => {
    const organizationId = `code-org-${randomUUID()}`
    const orgTeams = [`code-team-a-${randomUUID()}`, `code-team-b-${randomUUID()}`]
    organizations.set(organizationId, orgTeams)
    peopleByOrganization.set(organizationId, new Set())
    for (const teamId of orgTeams) organizationForTeam.set(teamId, organizationId)
    return { organizationId, teams: orgTeams }
  }
  const excludePersonFromTeam = (person: string, teamId: string) => {
    assert.ok(organizationForTeam.has(teamId))
    const excluded = state.excludedPersonTeams.get(person) ?? new Set<string>()
    excluded.add(teamId)
    state.excludedPersonTeams.set(person, excluded)
  }
  const excludePersonFromOrganization = (person: string, organizationId: string) => {
    assert.ok(organizations.has(organizationId))
    const excluded = state.excludedOrganizationPeople.get(organizationId) ?? new Set<string>()
    excluded.add(person)
    state.excludedOrganizationPeople.set(organizationId, excluded)
  }
  const close = async () => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await Promise.all([disconnectControlPools(), disconnectPrismaClient()])
  }
  return { prisma, settings, org, teams, organizations, subject, codeTargets, refreshTargets,
    state, deps, encryption, config, provider, authSecret, bootstrapErrors, login, code, addOrganization,
    excludePersonFromTeam, excludePersonFromOrganization, domain, env, close }
}
