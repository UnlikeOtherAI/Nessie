import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveUoaPersonStandIn, uoaPersonStandInStore, type UoaPersonStandInStore } from '../src/uoa-person-stand-in.js'

const SAVED = '00000000-0000-4000-8000-0000000000a1'
const GRANT = '00000000-0000-4000-8000-0000000000b1'
const OPEN = '00000000-0000-4000-8000-0000000000c1'
const LOCAL = { organizationId: '00000000-0000-4000-8000-000000000001',
  teamId: '00000000-0000-4000-8000-000000000002', userId: '00000000-0000-4000-8000-000000000003' }
const saved = { subject: 'owner', organizationId: 'org', teamId: 'team', tokenVersion: 4, assuranceCredentialId: SAVED }
const day = 86_400_000

type Custody = { id: string; kind: string; allTeams?: boolean; subject: string; organizationId: string; teamId: string
  tokenVersion: number; revokedAt: Date | null; expiresAt: Date }
const custody = (id: string, overrides: Partial<Custody> = {}): Custody => ({ id, kind: 'session', subject: 'owner',
  organizationId: 'org', teamId: 'team', tokenVersion: 4, revokedAt: null, expiresAt: new Date(Date.now() + day),
  ...overrides })

/** Just enough of the application's client: custody rows, the owner's computers and one open sign-in family. */
const store = (rows: { custody: Custody[]; computers?: unknown[]; openProof?: Custody }) => ({
  uoaAssuranceCredential: {
    findUnique: async ({ where }: { where: { id: string } }) => rows.custody.find(row => row.id === where.id) ?? null,
    findFirst: async ({ where }: { where: { id: { in: string[] }; kind: string; tokenVersion: number } }) =>
      rows.custody.find(row => where.id.in.includes(row.id) && row.kind === where.kind && !row.allTeams
        && row.tokenVersion === where.tokenVersion && !row.revokedAt && row.expiresAt.getTime() > Date.now()) ?? null,
    findMany: async () => rows.openProof ? [rows.openProof] : [],
  },
  executor: { findMany: async () => rows.computers ?? [] },
  organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
  team: { findFirst: async () => ({ externalOrgId: 'org', externalTeamId: 'team' }) },
  user: { findUnique: async () => ({ uoaSub: 'owner' }) },
  uoaSessionCredential: { findMany: async () => rows.openProof
    ? [{ familyId: 'family', assuranceCredentialId: rows.openProof.id, lastLocalToken: { sessionId: 'session' } }] : [] },
  authSession: { findMany: async () => [] },
}) as unknown as UoaPersonStandInStore

const computer = (assuranceCredentialId: string, tokenVersion = 4) => ({ pairingUoaIdentity: { ...saved,
  tokenVersion, assuranceCredentialId } })

test('a live saved proof is used as it is', async () => {
  const db = Object.assign(store({ custody: [custody(SAVED)] }),
    { executor: { findMany: async () => { throw new Error('No stand-in search') } } }) as unknown as UoaPersonStandInStore
  assert.deepEqual(await resolveUoaPersonStandIn(db, { ...LOCAL, uoaIdentity: saved }), saved)
})

test('a lapsed saved proof is stood in for by the person\'s computer grant, then an open sign-in, same epoch only', async () => {
  const expired = custody(SAVED, { expiresAt: new Date(Date.now() - 1) })
  const grant = custody(GRANT, { kind: 'agent_grant', expiresAt: new Date(Date.now() + 90 * day) })
  const open = custody(OPEN)
  const scope = { ...LOCAL, uoaIdentity: saved }
  assert.equal((await resolveUoaPersonStandIn(store({ custody: [expired, grant, open], computers: [computer(GRANT)],
    openProof: open }), scope)).assuranceCredentialId, GRANT, 'the computer grant first')
  assert.equal((await resolveUoaPersonStandIn(store({ custody: [grant, open], computers: [computer(GRANT)],
    openProof: open }), scope)).assuranceCredentialId, GRANT, 'an erased saved proof too')
  const revokedGrant = { ...grant, revokedAt: new Date() }
  assert.equal((await resolveUoaPersonStandIn(store({ custody: [expired, revokedGrant, open],
    computers: [computer(GRANT)], openProof: open }), scope)).assuranceCredentialId, OPEN, 'then an open sign-in')
  const revokedSaved = custody(SAVED, { revokedAt: new Date() })
  assert.equal((await resolveUoaPersonStandIn(store({ custody: [revokedSaved, open], openProof: open }), scope))
    .assuranceCredentialId, OPEN, 'a revoked single sign-in is not the person')
  const newerEpoch = { ...grant, tokenVersion: 5 }
  const newerOpen = { ...open, tokenVersion: 5 }
  assert.deepEqual(await resolveUoaPersonStandIn(store({ custody: [expired, newerEpoch, newerOpen],
    computers: [computer(GRANT, 5)], openProof: newerOpen }), scope), saved,
  'another token epoch never stands in, so a sign-out everywhere still ends the work')
  const otherTeam = { ...open, teamId: 'another-team' }
  assert.deepEqual(await resolveUoaPersonStandIn(store({ custody: [expired, otherTeam], openProof: otherTeam }), scope),
    saved, 'nor another team')
  assert.deepEqual(await resolveUoaPersonStandIn(store({ custody: [expired] }), scope), saved,
    'with no stand-in the saved proof is returned for admission to refuse')
})

test('only an application client with every model a stand-in reads can look one up', () => {
  const full = store({ custody: [] })
  assert.equal(uoaPersonStandInStore(full), full)
  assert.equal(uoaPersonStandInStore({ uoaAssuranceCredential: {}, $queryRaw: async () => [] }), null)
  assert.equal(uoaPersonStandInStore(undefined), null)
})
