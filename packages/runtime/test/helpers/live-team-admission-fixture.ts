import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'

import type { UoaSessionIdentity } from '@nessie/schemas'

import {
  createTeamSessionAdmitter as createPackageTeamSessionAdmitter,
  withTeamAuthority as withPackageTeamAuthority,
  type TeamAuthorityRecord,
} from '@nessie/runtime'
import {
  createTeamSessionAdmitter as createSourceTeamSessionAdmitter,
  withTeamAuthority as withSourceTeamAuthority,
} from '../../src/index.js'

type AdmissionRuntime = {
  createTeamSessionAdmitter: typeof createPackageTeamSessionAdmitter
  withTeamAuthority: typeof withPackageTeamAuthority
}

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = {
  authBaseUrl: 'https://uoa.admission.invalid', clientSecret: 'fixture-only-client-secret',
  configUrl: 'https://nessie.admission.invalid/config', kid: 'fixture', sourceDomain: 'nessie.admission.invalid',
  privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
}

type LiveTeamAdmissionFixtureOptions = {
  organizationId?: string
  teamId?: string
  principalId?: string
  organizationRole?: string
  teamRole?: string
  uoaIdentity?: UoaSessionIdentity
}

/** Genuine original admission; provider/source fakes make role and revocation changes deterministic. */
const createLiveTeamAdmissionFixture = async (
  runtime: AdmissionRuntime,
  uoa = false,
  options: LiveTeamAdmissionFixtureOptions = {},
) => {
  const row: TeamAuthorityRecord = {
    organizationId: options.organizationId ?? randomUUID(),
    teamId: options.teamId ?? randomUUID(),
    principalKind: 'user',
    principalId: options.principalId ?? randomUUID(),
    subjectVersion: '2', authorityKind: 'human_session', authorityRef: randomUUID(), authorityFence: '3',
    evidenceDigest: 'a'.repeat(64), sourceMode: 'interactive', expiresAt: Date.now() + 60_000,
    externalOrganizationId: uoa ? options.uoaIdentity?.organizationId ?? 'fixture-org' : null,
    externalTeamId: uoa ? options.uoaIdentity?.teamId ?? 'fixture-team-a' : null,
    uoaSubject: uoa ? options.uoaIdentity?.subject ?? 'fixture-subject' : null,
    uoaTokenVersion: uoa ? options.uoaIdentity?.tokenVersion ?? 5 : null,
    localOrganizationRole: uoa ? null : options.organizationRole ?? 'owner',
    localTeamRole: uoa ? null : options.teamRole ?? 'member',
  }
  let role = options.organizationRole ?? 'owner'
  let revoked = false
  let unavailable = false
  let selectedTeam = row.teamId
  const proof = Object.freeze({ originalSession: randomUUID() })
  const admitter = runtime.createTeamSessionAdmitter({
    uoaConfigured: uoa,
    ...(uoa ? { settings, resolveHost: async () => ['8.8.8.8'] as never,
      fetchImpl: (async () => {
        if (unavailable) return new Response('', { status: 503 })
        return new Response(JSON.stringify({ org: {
          org_id: row.externalOrganizationId, org_role: role,
          teams: [row.externalTeamId, 'fixture-team-b'],
          team_roles: { [row.externalTeamId!]: options.teamRole ?? 'member', 'fixture-team-b': 'admin' },
        } }), { status: 200 })
      }) as never } : {}),
    resolveAuthority: async (value: typeof proof) => {
      assert.equal(value, proof)
      return revoked ? null : { ...row, teamId: selectedTeam,
        localOrganizationRole: uoa ? null : role,
        authorityFence: selectedTeam === row.teamId ? row.authorityFence : '4' }
    },
  })
  const original = await admitter.authorize(proof)
  return {
    row, original,
    run: <T>(body: () => T): T => runtime.withTeamAuthority(original, body),
    setRole: (value: string) => { role = value },
    revoke: () => { revoked = true },
    setUnavailable: () => { unavailable = true },
    switchTeam: () => { selectedTeam = randomUUID() },
    actor: { organizationId: row.organizationId, userId: row.principalId },
    context: { actionContext: { requestId: randomUUID() },
      actor: { actorType: 'user' as const, actorId: row.principalId, roles: ['owner'] },
      tenant: { organizationId: row.organizationId } },
  }
}

/** Package consumers and their tests must share @nessie/runtime's built authority context. */
export const liveTeamAdmissionFixture = (
  uoa = false,
  options: LiveTeamAdmissionFixtureOptions = {},
) => createLiveTeamAdmissionFixture({
  createTeamSessionAdmitter: createPackageTeamSessionAdmitter,
  withTeamAuthority: withPackageTeamAuthority,
}, uoa, options)

/** Runtime's source-level tests must enter the same authority context as their source imports. */
export const liveTeamAdmissionFixtureForSource = (
  uoa = false,
  options: LiveTeamAdmissionFixtureOptions = {},
) => createLiveTeamAdmissionFixture({
  createTeamSessionAdmitter: createSourceTeamSessionAdmitter,
  withTeamAuthority: withSourceTeamAuthority,
}, uoa, options)
