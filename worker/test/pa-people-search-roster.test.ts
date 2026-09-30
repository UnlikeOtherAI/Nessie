import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { disconnectControlPools, TeamScopeError } from '@nessie/db'
import {
  createTeamJobAdmitter, freshTeamAuthority, withTeamAuthority,
  UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError,
  type PinnedFetch, type TeamAuthorityRecord, type UoaOrgRequestDeps,
} from '@nessie/runtime'
import { Pool } from 'pg'

import { withWorkerClaim } from '../src/authority/claim-context.js'
import { runPeopleSearchTool } from '../src/run/pa-tools/people.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

const ORGANIZATION_ID = randomUUID()
const TEAM_ID = randomUUID()
const USER_ID = randomUUID()
const OTHER_ID = randomUUID()
const EXTERNAL_ORG_ID = 'org_acme'
const EXTERNAL_TEAM_ID = 'team_design'
const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
const privateKeyPem = key.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', clientSecret: 'fixture-client-secret',
  configUrl: 'https://nessie.test/uoa/config.jwt', kid: 'fixture-kid', sourceDomain: 'nessie.test', privateKeyPem }
const previousEnvironment = { ...process.env }
let temporaryDirectory: string
const subjectCalls: string[][] = []
let localReads = 0

const json = (payload: unknown, status = 200): Response => new Response(JSON.stringify(payload), {
  status, headers: { 'content-type': 'application/json' },
})

// Control transport simulation, not PostgreSQL/RLS evidence. Genuine original
// admissions and fixed signed RPCs still run; only SQL responses and UOA wire
// are simulated. Any product identity/profile query must fail.
const query = async (sql: string, values: unknown[] = []) => {
  if (sql.includes('check_closed_catalogue')) return { rows: [{ safe: true }] }
  if (sql.includes('public.digest')) return { rows: [{ digest: 'a'.repeat(64) }] }
  if (sql.includes('pg_current_xact_id')) return { rows: [{ database: 'fixture', database_oid: '1',
    backend_pid: '2', full_xid: '3' }] }
  if (sql.startsWith('SELECT security.auth_')) {
    const input = JSON.parse(String(values[0])) as { _controlAssertion: string; subjects?: string[] }
    const frame = JSON.parse(Buffer.from(input._controlAssertion.split('.')[0]!, 'base64url').toString()) as string[]
    assert.equal(frame[12], ORGANIZATION_ID)
    assert.equal(frame[13], TEAM_ID)
    assert.equal(frame[10], USER_ID)
    if (sql.includes('auth_resolve_directory_subjects')) {
      subjectCalls.push(input.subjects ?? [])
      const ids = new Map([['usr_ada', USER_ID], ['usr_bob', OTHER_ID]])
      return { rows: [{ value: { subjects: (input.subjects ?? []).flatMap((uoaSubject) => {
        const userId = ids.get(uoaSubject)
        return userId ? [{ userId, uoaSubject }] : []
      }) } }] }
    }
    assert.ok(sql.includes('auth_get_local_directory_profile'), 'Only fixed directory operations may run')
    localReads += 1
    return { rows: [{ value: { members: [{ userId: USER_ID, displayName: 'Local Lena' }] } }] }
  }
  assert.ok(sql.startsWith('BEGIN') || sql.startsWith('SELECT set_config') || sql === 'COMMIT' || sql === 'ROLLBACK')
  return { rows: [] }
}

before(async () => {
  temporaryDirectory = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), '.scope-key-'))
  const signingFile = join(temporaryDirectory, 'signing.key')
  await writeFile(signingFile, randomBytes(32).toString('hex'), { mode: 0o600 })
  Object.assign(process.env, { AUTH_CONTROL_DATABASE_URL: 'postgres://fixture.invalid/fixture',
    NESSIE_SCOPE_SIGNING_KEY_FILE: signingFile, NESSIE_SCOPE_SIGNING_KEY_ID: 'fixture', NESSIE_SCOPE_AUDIENCE: 'fixture',
    UOA_BASE_URL: settings.authBaseUrl, UOA_CLIENT_SECRET: settings.clientSecret,
    UOA_CONFIG_JWT_KID: settings.kid, UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
    UOA_CONFIG_URL: settings.configUrl, UOA_DOMAIN: settings.sourceDomain })
  mock.method(Pool.prototype, 'query', query)
  mock.method(Pool.prototype, 'connect', async () => ({ query, release: () => undefined }))
})

after(async () => {
  await disconnectControlPools()
  mock.restoreAll()
  await rm(temporaryDirectory, { recursive: true, force: true })
  for (const name of Object.keys(process.env)) if (!(name in previousEnvironment)) delete process.env[name]
  Object.assign(process.env, previousEnvironment)
})

const context = {
  actorContext: { actor: { actorId: USER_ID, actorType: 'user', roles: ['member'] },
    actionContext: {}, tenant: { organizationId: ORGANIZATION_ID } },
  channel: { id: randomUUID(), organizationId: ORGANIZATION_ID },
  prisma: new Proxy({}, { get: () => { assert.fail('People search cannot read a product identity/profile store') } }),
} as unknown as BuiltinToolRuntimeContext

const harness = async (options: { linked?: boolean; configured?: boolean } = {}) => {
  const linked = options.linked ?? true
  let revoked = false
  const row: TeamAuthorityRecord = {
    organizationId: ORGANIZATION_ID, teamId: TEAM_ID, principalId: USER_ID, principalKind: 'user',
    subjectVersion: '3', authorityKind: 'job_claim', authorityRef: randomUUID(), authorityFence: 'a'.repeat(64),
    evidenceDigest: 'b'.repeat(64), externalOrganizationId: linked ? EXTERNAL_ORG_ID : null,
    externalTeamId: linked ? EXTERNAL_TEAM_ID : null, uoaSubject: linked ? 'usr_ada' : null,
    uoaTokenVersion: linked ? 7 : null, sourceMode: 'configured',
    localOrganizationRole: linked ? null : 'member', localTeamRole: linked ? null : 'member',
    expiresAt: Date.now() + 60_000,
  }
  const admitter = createTeamJobAdmitter({ settings: options.configured === false ? null : settings,
    uoaConfigured: options.configured ?? linked, resolveAuthority: async () => revoked ? null : row,
    confirmLiveAuthority: async () => true, resolveHost: async () => ['93.184.216.34'],
    fetchImpl: (async () => json({ org: { org_id: EXTERNAL_ORG_ID, org_role: 'member', teams: [EXTERNAL_TEAM_ID],
      team_roles: { [EXTERNAL_TEAM_ID]: 'member' } } })) as PinnedFetch,
  })
  const original = await admitter.authorize(Object.freeze({ receipt: randomUUID() }))
  const authority = { runWithFreshClaimAuthority: async <T>(body: () => Promise<T>): Promise<T> => {
    const fresh = await withTeamAuthority(original, freshTeamAuthority)
    return withTeamAuthority(fresh, body)
  } }
  return { row, revoke: () => { revoked = true }, run: <T>(body: () => Promise<T>) =>
    withWorkerClaim(authority, () => authority.runWithFreshClaimAuthority(body)) }
}

const roster = (name = 'Ada Lovelace') => ({ data: [{ subject: 'usr_ada', status: 'ACTIVE', teamRole: 'owner',
  identity: { displayName: name, email: 'ada@acme.test' } }] })
const rosterDeps = (urls: string[], respond: (url: URL) => Response): UoaOrgRequestDeps => ({
  fetchImpl: (async (url: URL) => {
    urls.push(url.toString())
    assert.equal(url.pathname, `/org/organisations/${EXTERNAL_ORG_ID}/teams/${EXTERNAL_TEAM_ID}/members`)
    assert.equal(url.searchParams.get('status'), 'ACTIVE')
    assert.equal(url.searchParams.get('limit'), '100')
    return respond(url)
  }) as PinnedFetch, resolveHost: async () => ['93.184.216.34'],
})

test('people search reads the live exact-team wire and maps only stable AUTH subjects', async () => {
  const h = await harness()
  const urls: string[] = []
  const beforeCalls = subjectCalls.length
  const beforeLocal = localReads
  const result = await h.run(() => runPeopleSearchTool(context, 'ada', 10, rosterDeps(urls, () => json(roster()))))
  assert.equal(urls.length, 1)
  assert.match(result.outputPreview, /Ada Lovelace \(you\) <ada@acme\.test>/)
  assert.match(result.outputPreview, /uoaSub=usr_ada/)
  assert.ok(result.outputPreview.includes(`userId=${USER_ID}`))
  assert.match(result.outputPreview, /role=owner/)
  assert.deepEqual(subjectCalls.slice(beforeCalls), [['usr_ada']])
  assert.equal(localReads, beforeLocal)
})

test('rename and member removal appear on the next call without a positive roster cache', async () => {
  const h = await harness()
  const urls: string[] = []
  await h.run(async () => {
    const first = await runPeopleSearchTool(context, 'ada', 10, rosterDeps(urls, () => json(roster())))
    const renamed = await runPeopleSearchTool(context, 'renamed', 10, rosterDeps(urls, () => json(roster('Renamed Person'))))
    const removed = await runPeopleSearchTool(context, 'ada', 10, rosterDeps(urls, () => json({ data: [] })))
    assert.match(first.outputPreview, /Ada Lovelace/)
    assert.match(renamed.outputPreview, /Renamed Person/)
    assert.doesNotMatch(removed.outputPreview, /Ada Lovelace/)
  })
  assert.equal(urls.length, 3)
})

test('an admitted unbound no-IdP team uses only its fixed local AUTH directory', async () => {
  const h = await harness({ linked: false, configured: false })
  const beforeReads = localReads
  const result = await h.run(() => runPeopleSearchTool(context, 'lena', 10, {
    fetchImpl: (async () => { assert.fail('No-IdP directory must not call UOA') }) as PinnedFetch,
  }))
  assert.match(result.outputPreview, /Local Lena/)
  assert.equal(localReads, beforeReads + 1)
})

test('a bound team without UOA credentials refuses admission instead of using local identity', async () => {
  await assert.rejects(harness({ configured: false }), { code: 'AUTHORITY_REVOKED' })
})

for (const status of [403, 503]) test(`live roster refusal (${status}) cannot answer from a local profile`, async () => {
  const h = await harness()
  const beforeReads = localReads
  await assert.rejects(h.run(() => runPeopleSearchTool(context, 'ada', 10,
    rosterDeps([], () => json({ error: 'fixture refusal' }, status)))),
  status === 503 ? UoaOrgRequestUnavailableError : UoaOrgRequestRejectedError)
  assert.equal(localReads, beforeReads)
})

test('changed original team and revoked source stop the people tool before directory I/O', async () => {
  for (const change of ['team', 'revocation'] as const) {
    const h = await harness()
    const urls: string[] = []
    await h.run(async () => {
      if (change === 'team') h.row.teamId = randomUUID()
      else h.revoke()
      await assert.rejects(runPeopleSearchTool(context, 'ada', 10, rosterDeps(urls, () => json(roster()))), TeamScopeError)
    })
    assert.equal(urls.length, 0)
  }
})
