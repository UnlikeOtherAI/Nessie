import { AsyncLocalStorage } from 'node:async_hooks'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, mock } from 'node:test'

import { Pool } from 'pg'

import { disconnectControlPools } from '@nessie/db'
import {
  createTeamJobAdmitter, createTeamSessionAdmitter, freshTeamAuthority, withTeamAuthority,
  type TeamAdmission, type TeamAuthorityRecord,
} from '@nessie/runtime'

import { withWorkerClaim, type FreshClaimAuthority } from '../authority/claim-context.js'
import { installOriginalMcpExecutionPrismaTransport, withOriginalMcpExecutionFixture,
  withOriginalPushNotificationFixture, type OriginalMcpExecutionFixture,
  type PushNotificationFixture } from './original-mcp-execution.test-support.js'

/**
 * The synthetic original admission unit tests run under, in the composition
 * pa-people-search-roster.test.ts established: genuine admissions and fixed
 * signed control RPCs still run — only SQL responses are simulated, and any
 * operation the test did not declare fails loudly. This is never a product
 * bypass: every guard still verifies the signed scope on every operation.
 */
export type ControlResponder = (
  operation: string,
  input: Record<string, unknown>,
) => unknown

const controlResponders = new AsyncLocalStorage<ControlResponder>()

export const withOriginalAuthorityControlResponder = <T>(
  respond: ControlResponder,
  body: () => Promise<T>,
): Promise<T> => controlResponders.run(respond, body)

const transactionFacts = { database: 'fixture', database_oid: '1', backend_pid: '2', full_xid: '3' }

/**
 * Installs the control-transport simulation for the whole file: a fixture
 * signing key, a dummy control URL and a Pool mock that answers only the
 * framing queries plus the fixed `security.<class>_<operation>` calls the
 * responder covers. Call once at module scope.
 */
export const installOriginalAuthorityEnvironment = (respond: ControlResponder = () => undefined): void => {
  installOriginalMcpExecutionPrismaTransport()
  let temporaryDirectory: string
  const previousEnvironment = { ...process.env }
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('check_closed_catalogue')) return { rows: [{ safe: true }] }
    if (sql.includes('public.digest')) return { rows: [{ digest: 'a'.repeat(64) }] }
    if (sql.includes('pg_current_xact_id')) return { rows: [transactionFacts] }
    const operation = sql.match(/^SELECT security\.([a-z_]+)\(/)?.[1]
    if (operation) {
      const input = JSON.parse(String(values[0])) as Record<string, unknown>
      const value = (controlResponders.getStore() ?? respond)(operation, input)
      if (value === undefined) throw new Error(`Undeclared fixture control operation: ${operation}`)
      return { rows: [{ value }] }
    }
    if (sql.startsWith('BEGIN') || sql.startsWith('SELECT set_config') || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }
    throw new Error(`Unexpected fixture control query: ${sql}`)
  }
  before(async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'nessie-scope-key-'))
    const signingFile = join(temporaryDirectory, 'signing.key')
    await writeFile(signingFile, randomBytes(32).toString('hex'), { mode: 0o600 })
    Object.assign(process.env, {
      // Prisma still needs a syntactically valid runtime URL before the test
      // transport intercepts every SQL operation. This endpoint is never
      // contacted by the unit fixture.
      DATABASE_URL: 'postgresql://fixture.invalid/fixture',
      AUTH_CONTROL_DATABASE_URL: 'postgres://fixture.invalid/fixture',
      POLICY_CONTROL_DATABASE_URL: 'postgres://fixture.invalid/fixture',
      DESCRIPTOR_CONTROL_DATABASE_URL: 'postgres://fixture.invalid/fixture',
      DISPATCH_CONTROL_DATABASE_URL: 'postgres://fixture.invalid/fixture',
      NESSIE_SCOPE_SIGNING_KEY_FILE: signingFile,
      NESSIE_SCOPE_SIGNING_KEY_ID: 'fixture',
      NESSIE_SCOPE_AUDIENCE: 'fixture',
    })
    delete process.env.UOA_DOMAIN
    delete process.env.UOA_CONFIG_URL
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
}

export type OriginalAuthorityFixture = {
  admission: TeamAdmission
  organizationId: string
  teamId: string
  principalId: string
  /** Revokes the exact issuer row so the next fresh claim cannot be refreshed. */
  revokeAuthority: () => void
  /** Removes this subject's exact Team from the live UOA authority response. */
  revokeUoaMembership: () => void
  /** Installs only the original team authority (admitted scope included). */
  runWithAuthority: <T>(body: () => Promise<T>) => Promise<T>
  /** Installs the worker claim as well, refreshing the original proof. */
  run: <T>(body: () => Promise<T>) => Promise<T>
}

export const createOriginalAuthorityFixture = async (
  overrides: Partial<TeamAuthorityRecord> = {},
  liveUoa?: { subject: string; organizationId: string; teamId: string; tokenVersion: number },
): Promise<OriginalAuthorityFixture> => {
  const uoaIdentity = liveUoa
  let authorityRevoked = false
  let uoaMembershipActive = true
  const uoaPair = uoaIdentity ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : null
  const uoaSettings = uoaPair ? {
    authBaseUrl: 'https://auth.example.com', clientSecret: 'unit-test-client-secret',
    configUrl: 'https://auth.example.com/config',
    kid: 'unit-test-key', privateKeyPem: uoaPair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    sourceDomain: 'nessie.example.com',
  } : null
  const row: TeamAuthorityRecord = {
    organizationId: randomUUID(), teamId: randomUUID(), principalKind: 'user', principalId: randomUUID(),
    subjectVersion: '1', authorityKind: 'job_claim', authorityRef: randomUUID(),
    authorityFence: 'f'.repeat(64), evidenceDigest: 'e'.repeat(64),
    externalOrganizationId: uoaIdentity?.organizationId ?? null,
    externalTeamId: uoaIdentity?.teamId ?? null,
    uoaSubject: uoaIdentity?.subject ?? null,
    uoaTokenVersion: uoaIdentity?.tokenVersion ?? null,
    localOrganizationRole: 'member', localTeamRole: 'member', sourceMode: 'configured',
    expiresAt: Date.now() + 60_000, ...overrides,
  }
  const deps = {
    settings: uoaSettings, uoaConfigured: Boolean(uoaIdentity),
    ...(uoaIdentity ? {
      fetchImpl: async (url: URL) => new Response(JSON.stringify(url.pathname === '/org/me'
        ? { org: { org_id: uoaIdentity.organizationId,
          org_role: overrides.localOrganizationRole ?? 'member',
          teams: uoaMembershipActive ? [uoaIdentity.teamId] : [],
          team_roles: uoaMembershipActive
            ? { [uoaIdentity.teamId]: overrides.localTeamRole ?? 'member' } : {} } }
        : url.pathname.endsWith('/members')
          ? { data: [{ subject: uoaIdentity.subject, teamId: uoaIdentity.teamId,
            teamRole: 'member', displayName: 'Ondrej' }] }
          : { id: uoaIdentity.teamId, orgId: uoaIdentity.organizationId, name: 'Sales' }),
      { status: 200, headers: { 'content-type': 'application/json' } }),
      resolveHost: async () => ['8.8.8.8'],
    } : {}),
    resolveAuthority: async () => authorityRevoked ? null : row,
  }
  const admission = row.authorityKind === 'job_claim'
    ? await createTeamJobAdmitter({ ...deps, confirmLiveAuthority: async () => true })
      .authorize(Object.freeze({ receipt: randomUUID() }))
    : await createTeamSessionAdmitter(deps).authorize(Object.freeze({ session: randomUUID() }))
  const claim: FreshClaimAuthority = {
    runWithFreshClaimAuthority: async <T>(body: () => Promise<T>): Promise<T> => {
      const fresh = await withTeamAuthority(admission, freshTeamAuthority)
      return withTeamAuthority(fresh, body)
    },
  }
  const runWithFixtureEnvironment = async <T>(body: () => Promise<T>): Promise<T> => {
    const names = ['UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID',
      'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'UOA_BASE_URL'] as const
    const previous = new Map(names.map((name) => [name, process.env[name]]))
    if (uoaSettings && uoaPair) Object.assign(process.env, {
      UOA_DOMAIN: uoaSettings.sourceDomain,
      UOA_CONFIG_URL: uoaSettings.configUrl,
      UOA_CONFIG_JWT_KID: uoaSettings.kid,
      UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(uoaSettings.privateKeyPem).toString('base64'),
      UOA_CLIENT_SECRET: uoaSettings.clientSecret,
      UOA_BASE_URL: uoaSettings.authBaseUrl,
    })
    try { return await body() } finally {
      for (const name of names) {
        const value = previous.get(name)
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  }
  return {
    admission,
    organizationId: row.organizationId,
    teamId: row.teamId,
    principalId: row.principalId,
    revokeAuthority: () => { authorityRevoked = true },
    revokeUoaMembership: () => { uoaMembershipActive = false },
    runWithAuthority: (body) => runWithFixtureEnvironment(() => withTeamAuthority(admission, body)),
    run: (body) => runWithFixtureEnvironment(() =>
      withWorkerClaim(claim, () => claim.runWithFreshClaimAuthority(body))),
  }
}

type OriginalAuthorityTestContext = {
  actorContext: {
    actor: { actorId: string; actorType: 'agent' | 'service' | 'user' }
    actionContext?: { effectiveUserId?: string | null; uoaIdentity?: {
      subject: string; organizationId: string; teamId: string; tokenVersion: number | null
    } }
    tenant: { organizationId: string; teamId?: string | null }
  }
  channel: { organizationId: string; teamId?: string | null }
}

/** Explicitly admits one unit operation using the test's own team and caller tuple. */
export const runWithOriginalWorkerClaim = async <T>(
  context: OriginalAuthorityTestContext,
  body: () => Promise<T>,
  respond?: ControlResponder,
  originalExecution?: OriginalMcpExecutionFixture,
): Promise<T> => {
  const run = await createOriginalWorkerClaimRunner(context, originalExecution, respond)
  return run(body)
}

/** Push unit flow retains its declared literal push.dispatch source and original author job claim. */
export const runWithOriginalPushDispatchClaim = async <T>(
  context: OriginalAuthorityTestContext,
  source: PushNotificationFixture,
  body: () => Promise<T>,
  respond?: ControlResponder,
): Promise<T> => {
  const run = await createOriginalWorkerClaimRunner(context, undefined, respond)
  return withOriginalPushNotificationFixture(source, () => run(body))
}

/** Create one reusable test admission for a complete build/dispatch/recheck flow. */
export const createOriginalWorkerClaimRunner = async (
  context: OriginalAuthorityTestContext,
  originalExecution?: OriginalMcpExecutionFixture,
  respond?: ControlResponder,
): Promise<<T>(body: () => Promise<T>) => Promise<T>> => {
  const organizationId = context.channel.organizationId
  const teamId = context.channel.teamId ?? context.actorContext.tenant.teamId
  if (!teamId || context.actorContext.tenant.organizationId !== organizationId) {
    throw new Error('The unit fixture must provide one matching original organization and team.')
  }
  const actor = context.actorContext.actor
  const effectiveUserId = context.actorContext.actionContext?.effectiveUserId
  const principalId = effectiveUserId ?? actor.actorId
  const principalKind = effectiveUserId ? 'user' : actor.actorType
  const identity = context.actorContext.actionContext?.uoaIdentity
  const liveUoa = identity && identity.tokenVersion !== null
    ? { subject: identity.subject, organizationId: identity.organizationId,
      teamId: identity.teamId, tokenVersion: identity.tokenVersion }
    : undefined
  const fixture = await createOriginalAuthorityFixture({ organizationId, teamId, principalKind, principalId,
    ...(principalKind === 'service' ? { sourceMode: 'mechanical', localOrganizationRole: null, localTeamRole: null } : {}) }, liveUoa)
  return <T>(body: () => Promise<T>): Promise<T> => {
    const withExecution = () => originalExecution
      ? withOriginalMcpExecutionFixture(originalExecution, () => fixture.run(body))
      : fixture.run(body)
    return respond ? withOriginalAuthorityControlResponder(respond, withExecution) : withExecution()
  }
}
