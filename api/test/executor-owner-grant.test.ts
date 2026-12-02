import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { attachExecutorOwnerGrant } from '../src/services/executor-owner-grant.js'
import type { AgentGrantDeps } from '../src/services/mcp-agent/agent-connection-grant.js'

// The grant exchange against a synthetic UOA and an in-memory store. The real migrated
// route flow runs in executor-original-custody-routes-postgres.test.ts.
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
  kid: 'test', clientSecret: 'fixture', privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ type: 'pkcs8', format: 'pem' }).toString() }
const EXECUTOR = '00000000-0000-4000-8000-0000000000e1'
const SESSION = '00000000-0000-4000-8000-0000000000a1'
const identity = { subject: 'owner', organizationId: 'org', teamId: 'team', tokenVersion: 2,
  assuranceCredentialId: SESSION }

type Row = { id: string; kind: string; revokedAt: Date | null; expiresAt: Date; agentGrantRequestId?: string | null
  ciphertext?: string; iv?: string; authTag?: string }

const harness = (options: { status?: number; onIssue?: (state: { executor: Record<string, unknown> }) => void } = {}) => {
  const state = { executor: { id: EXECUTOR, pairingUoaIdentity: identity as unknown, scopeKind: 'private',
    removedAt: null as Date | null, status: 'online' } as Record<string, unknown> }
  const rows = new Map<string, Row>([[SESSION, { id: SESSION, kind: 'session', revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000) }]])
  const calls: Array<{ path: string; body: Record<string, unknown> }> = []
  const custody = {
    findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
    findMany: async ({ where }: { where: { id: { in: string[] }; kind: string } }) =>
      [...rows.values()].filter(row => where.id.in.includes(row.id) && row.kind === where.kind),
    create: async ({ data }: { data: Row }) => { rows.set(data.id, { ...data, revokedAt: null }); return data },
    updateMany: async ({ where, data }: { where: { id: string }; data: { revokedAt: Date } }) => {
      const row = rows.get(where.id)
      if (row && !row.revokedAt) row.revokedAt = data.revokedAt
      return { count: row ? 1 : 0 }
    },
  }
  const executor = {
    findUnique: async () => ({ ...state.executor }),
    update: async ({ data }: { data: Record<string, unknown> }) => Object.assign(state.executor, data),
  }
  const prisma = { executor, uoaAssuranceCredential: custody,
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work({ executor, uoaAssuranceCredential: custody,
      $executeRaw: async () => 0 }) } as unknown as PrismaClient
  const fetchImpl = async (url: URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    calls.push({ path: url.pathname, body })
    if (url.pathname.endsWith('/revoke')) return new Response('{}', { status: 200 })
    options.onIssue?.(state)
    if (options.status) return new Response('{}', { status: options.status })
    const deadline = new Date(Date.now() + 90 * 86_400_000).toISOString()
    return new Response(JSON.stringify({ grant_handle: `handle-${randomUUID()}`, idle_expires_at: deadline,
      expires_at: deadline }), { status: 200 })
  }
  const deps: AgentGrantDeps = { encryptionKeyRing: 'executor-owner-grant-unit', settings,
    assuranceResolver: async () => 'live-session-proof', apiPublicUrl: 'https://api.nessie.test',
    request: { fetchImpl, resolveHost: async () => ['93.184.216.34'] } }
  return { state, rows, calls, prisma, deps }
}

const ownerCustody = (state: { executor: Record<string, unknown> }) =>
  (state.executor.pairingUoaIdentity as { assuranceCredentialId?: string }).assuranceCredentialId

test('a live owner sign-in is exchanged for the computer\'s own grant, named for the computer', async () => {
  const h = harness()
  assert.equal(await attachExecutorOwnerGrant(h.prisma, h.deps, EXECUTOR), true)
  const grantId = ownerCustody(h.state)!
  assert.notEqual(grantId, SESSION)
  assert.equal(h.rows.get(grantId)?.kind, 'agent_grant')
  assert.deepEqual({ ...(h.state.executor.pairingUoaIdentity as object), assuranceCredentialId: SESSION }, identity,
    'the same person, organisation, team and token epoch')
  assert.equal(h.calls[0]?.path, '/auth/agent-grants')
  assert.equal(h.calls[0]?.body.connection_id, EXECUTOR)
  assert.equal(await attachExecutorOwnerGrant(h.prisma, h.deps, EXECUTOR), false, 'a computer holding a grant keeps it')
  assert.equal(h.calls.length, 1)
})

test('without a grant the computer keeps its sign-in proof and the caller never fails', async () => {
  const noUrl = harness()
  assert.equal(await attachExecutorOwnerGrant(noUrl.prisma, { ...noUrl.deps, apiPublicUrl: null }, EXECUTOR), false)
  assert.equal(noUrl.calls.length, 0)
  const refused = harness({ status: 403 })
  assert.equal(await attachExecutorOwnerGrant(refused.prisma, refused.deps, EXECUTOR), false)
  assert.equal(ownerCustody(refused.state), SESSION)
  const down = harness({ status: 503 })
  assert.equal(await attachExecutorOwnerGrant(down.prisma, down.deps, EXECUTOR), false, 'an outage is not thrown')
  assert.equal(ownerCustody(down.state), SESSION)
  const shared = harness()
  shared.state.executor.scopeKind = 'project'
  assert.equal(await attachExecutorOwnerGrant(shared.prisma, shared.deps, EXECUTOR), false, 'only a private computer')
  const spent = harness()
  spent.rows.get(SESSION)!.expiresAt = new Date(Date.now() - 1)
  assert.equal(await attachExecutorOwnerGrant(spent.prisma, spent.deps, EXECUTOR), false, 'only from a live sign-in')
  assert.equal(spent.calls.length, 0)
})

test('a computer revoked while the grant was issued never holds it, and UOA is told', async () => {
  const h = harness({ onIssue: state => { state.executor.status = 'revoked' } })
  assert.equal(await attachExecutorOwnerGrant(h.prisma, h.deps, EXECUTOR), false)
  assert.equal(ownerCustody(h.state), SESSION)
  const issued = [...h.rows.values()].find(row => row.kind === 'agent_grant')
  assert.ok(issued?.revokedAt, 'the issued grant is revoked locally')
  assert.ok(h.calls.some(call => call.path.endsWith('/revoke')), 'and in UOA')
})

test('a Confirm revokes the grant the computer held before', async () => {
  const h = harness()
  const previous = randomUUID()
  h.rows.set(previous, { id: previous, kind: 'agent_grant', agentGrantRequestId: randomUUID(), revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    ...encryptWithKeyRing(toEncryptionKeyRing('executor-owner-grant-unit'), 'uoa.assurance', 'old-handle') })
  assert.equal(await attachExecutorOwnerGrant(h.prisma, h.deps, EXECUTOR,
    { replaces: { ...identity, assuranceCredentialId: previous } }), true)
  assert.ok(h.rows.get(previous)?.revokedAt)
  assert.ok(h.calls.some(call => call.path === '/auth/agent-grants/old-handle/revoke'))
})
