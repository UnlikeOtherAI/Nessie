import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, mock } from 'node:test'

import { disconnectControlPools } from '@nessie/db'
import { Pool } from 'pg'

import { currentTeamAuthority } from '../../src/team-authority-context.js'
import { liveTeamAdmissionFixtureForSource } from './live-team-admission-fixture.js'

export const disclosureIds = {
  organization: '70000000-0000-4000-8000-000000000001',
  otherOrganization: '70000000-0000-4000-8000-000000000002',
  team: '70000000-0000-4000-8000-000000000003',
  reader: '70000000-0000-4000-8000-000000000004',
  peer: '70000000-0000-4000-8000-000000000005',
  author: '70000000-0000-4000-8000-000000000006',
  granter: '70000000-0000-4000-8000-000000000007',
  otherAuthor: '70000000-0000-4000-8000-000000000008',
} as const

type Original = Awaited<ReturnType<typeof liveTeamAdmissionFixtureForSource>>
const directory = new AsyncLocalStorage<Original>()

/** Fixed declared local-directory SQL transport; admission and control framing remain real. */
export const installDisclosureUnitDirectory = (): void => {
  const previous = { ...process.env }
  let temporaryDirectory: string
  const query = async (sql: string, values: unknown[] = []) => {
    const original = directory.getStore()
    assert.ok(original, 'A fixed original disclosure fixture must own every control read.')
    assert.equal(currentTeamAuthority(), original.original)
    if (sql.includes('check_closed_catalogue')) return { rows: [{ safe: true }] }
    if (sql.includes('public.digest')) return { rows: [{ digest: 'a'.repeat(64) }] }
    if (sql.includes('pg_current_xact_id')) {
      return { rows: [{ database: 'disclosure-unit', database_oid: '1', backend_pid: '2', full_xid: '3' }] }
    }
    if (sql === 'SELECT security.auth_get_local_directory_profile($1::jsonb) AS value') {
      const input = JSON.parse(String(values[0])) as Record<string, unknown>
      assert.equal(input['purpose'], 'current_team_roster')
      // The directory grants no scope: it lists only explicitly declared people
      // inside the original selected Team. The absent peer is deliberately excluded.
      const members = [original.row.principalId, disclosureIds.author, disclosureIds.granter, disclosureIds.otherAuthor]
      return { rows: [{ value: { members: [...new Set(members)].map((userId) => ({
        userId, displayName: 'Fixture member', email: null, organizationRole: null, teamRole: 'member',
      })) } }] }
    }
    if (sql.startsWith('BEGIN ') || sql.startsWith('SELECT set_config') || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }
    throw new Error('An undeclared disclosure unit control operation was attempted.')
  }
  before(async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'nessie-disclosure-unit-'))
    const signingFile = join(temporaryDirectory, 'signing.key')
    await writeFile(signingFile, randomBytes(32).toString('hex'), { mode: 0o600 })
    Object.assign(process.env, {
      AUTH_CONTROL_DATABASE_URL: 'postgresql://fixture.invalid/disclosure-unit',
      NESSIE_SCOPE_SIGNING_KEY_FILE: signingFile,
      NESSIE_SCOPE_SIGNING_KEY_ID: 'disclosure-unit', NESSIE_SCOPE_AUDIENCE: 'disclosure-unit',
    })
    mock.method(Pool.prototype, 'query', query)
    mock.method(Pool.prototype, 'connect', async () => ({ query, release: () => undefined }))
  })
  after(async () => {
    await disconnectControlPools()
    mock.restoreAll()
    await rm(temporaryDirectory, { recursive: true, force: true })
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]
    Object.assign(process.env, previous)
  })
}

/** Caller is fixed by this case, independently of any query, viewer or grant selectors. */
export const originalDisclosureFixture = async (principalId: string = disclosureIds.reader) => {
  const original = await liveTeamAdmissionFixtureForSource(false, {
    organizationId: disclosureIds.organization, teamId: disclosureIds.team, principalId,
  })
  return { ...original, run: <T>(body: () => Promise<T>) => directory.run(original, () => original.run(body)) }
}
