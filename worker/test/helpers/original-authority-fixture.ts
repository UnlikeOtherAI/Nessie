import { randomBytes, randomUUID } from 'node:crypto'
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

import { withWorkerClaim, type FreshClaimAuthority } from '../../src/authority/claim-context.js'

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

const transactionFacts = { database: 'fixture', database_oid: '1', backend_pid: '2', full_xid: '3' }

/**
 * Installs the control-transport simulation for the whole file: a fixture
 * signing key, a dummy control URL and a Pool mock that answers only the
 * framing queries plus the fixed `security.<class>_<operation>` calls the
 * responder covers. Call once at module scope.
 */
export const installOriginalAuthorityEnvironment = (respond: ControlResponder = () => undefined): void => {
  let temporaryDirectory: string
  const previousEnvironment = { ...process.env }
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('check_closed_catalogue')) return { rows: [{ safe: true }] }
    if (sql.includes('public.digest')) return { rows: [{ digest: 'a'.repeat(64) }] }
    if (sql.includes('pg_current_xact_id')) return { rows: [transactionFacts] }
    const operation = sql.match(/^SELECT security\.([a-z_]+)\(/)?.[1]
    if (operation) {
      const input = JSON.parse(String(values[0])) as Record<string, unknown>
      const value = respond(operation, input)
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
  /** Installs only the original team authority (admitted scope included). */
  runWithAuthority: <T>(body: () => Promise<T>) => Promise<T>
  /** Installs the worker claim as well, refreshing the original proof. */
  run: <T>(body: () => Promise<T>) => Promise<T>
}

export const createOriginalAuthorityFixture = async (
  overrides: Partial<TeamAuthorityRecord> = {},
): Promise<OriginalAuthorityFixture> => {
  const row: TeamAuthorityRecord = {
    organizationId: randomUUID(), teamId: randomUUID(), principalKind: 'user', principalId: randomUUID(),
    subjectVersion: '1', authorityKind: 'job_claim', authorityRef: randomUUID(),
    authorityFence: 'f'.repeat(64), evidenceDigest: 'e'.repeat(64),
    externalOrganizationId: null, externalTeamId: null, uoaSubject: null, uoaTokenVersion: null,
    localOrganizationRole: 'member', localTeamRole: 'member', sourceMode: 'configured',
    expiresAt: Date.now() + 60_000, ...overrides,
  }
  const deps = {
    settings: null, uoaConfigured: false,
    resolveAuthority: async () => row,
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
  return {
    admission,
    organizationId: row.organizationId,
    teamId: row.teamId,
    principalId: row.principalId,
    runWithAuthority: (body) => withTeamAuthority(admission, body),
    run: (body) => withWorkerClaim(claim, () => claim.runWithFreshClaimAuthority(body)),
  }
}
