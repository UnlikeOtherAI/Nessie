import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { sweepExecutorOwnerGrants } from './executor-owner-grant-sweep.js'

const RING = 'executor-owner-grant-sweep-unit'
const settings = { authBaseUrl: 'https://uoa.test', clientSecret: 'fixture', configUrl: 'https://nessie.test/config',
  sourceDomain: 'nessie.test' }
const RETIRED = '00000000-0000-4000-8000-0000000000a1'
const LIVE = '00000000-0000-4000-8000-0000000000b1'
const REFUSED = '00000000-0000-4000-8000-0000000000c1'
const AWAY = '00000000-0000-4000-8000-0000000000d1'

const grantRow = (id: string, handle: string) => ({ id, kind: 'agent_grant', agentGrantRequestId: id, revokedAt: null,
  expiresAt: new Date(Date.now() + 86_400_000), teamId: 'team',
  ...encryptWithKeyRing(toEncryptionKeyRing(RING), 'uoa.assurance', handle) })

/**
 * A database whose two selections answer as the SQL would: the revoked computer's grant is retired,
 * and of the live computers only those heard from recently are due. `AWAY` has not heartbeated, so
 * the due query never returns it; the test proves the sweep never renews what it was not given.
 */
const harness = (answers: Record<string, number>) => {
  const rows = new Map([RETIRED, LIVE, REFUSED, AWAY].map(id => [id, grantRow(id, `handle-${id}`)]))
  const revoked: string[] = [], moved: Array<{ id: string; expiresAt: Date }> = []
  const uoa: Array<{ path: string; body: Record<string, unknown> }> = []
  // Every other model revocation reaches answers empty; only revoked custody ids are recorded.
  const anyModel = new Proxy({}, { get: (_target, method) => async (args?: { where?: { id?: { in?: unknown } } }) => {
    if (method === 'findMany') return []
    if (String(method).startsWith('find')) return null
    const ids = args?.where?.id?.in
    if (method === 'updateMany' && Array.isArray(ids)) revoked.push(...ids.map(String))
    return { count: 0 }
  } })
  const tx = new Proxy({}, { get: (_target, model) => model === '$queryRaw' || model === '$executeRaw'
    ? async () => [] : anyModel })
  const prisma = {
    $queryRaw: async (query: { strings?: string[] }) => (query.strings ?? []).join('?').includes('removed_at IS NOT NULL')
      ? [{ id: RETIRED }] : [{ id: LIVE }, { id: REFUSED }],
    uoaAssuranceCredential: {
      findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
      updateMany: async ({ where, data }: { where: { id: string }; data: { revokedAt?: Date; expiresAt?: Date } }) => {
        if (data.revokedAt) revoked.push(where.id)
        if (data.expiresAt) moved.push({ id: where.id, expiresAt: data.expiresAt })
        return { count: 1 }
      },
    },
    $transaction: async (work: (client: unknown) => Promise<unknown>) => work(tx),
  } as unknown as PrismaClient
  // Shaped as the pinned transport's own fetch; only the body is read.
  const fetchImpl = async (url: URL, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    uoa.push({ path: url.pathname, body })
    const id = decodeURIComponent(url.pathname.split('/')[3] ?? '').replace(/^handle-/u, '')
    const status = answers[id] ?? 200
    if (status !== 200) return new Response('{}', { status })
    const deadline = new Date(Date.now() + 90 * 86_400_000).toISOString()
    return new Response(JSON.stringify(url.pathname.endsWith('/revoke') ? {} : { idle_expires_at: deadline,
      expires_at: deadline, org: { org_id: 'org', org_role: 'member', teams: ['team'], team_roles: { team: 'member' } } }),
    { status: 200 })
  }
  return { prisma, revoked, moved, uoa, request: { fetchImpl, resolveHost: async () => ['93.184.216.34'] } }
}

test('a recently heard computer\'s grant is touched; a refused one ends; a revoked computer\'s grant is revoked', async () => {
  const h = harness({ [REFUSED]: 403 })
  const result = await sweepExecutorOwnerGrants(h.prisma, { encryptionKeyRing: RING, settings, request: h.request,
    slots: 1 })
  assert.deepEqual(result, { retired: 1, renewed: 1, ended: 1 })
  assert.ok(h.uoa.some(call => call.path === `/auth/agent-grants/handle-${RETIRED}/revoke`), 'revoked in UOA too')
  const renewal = h.uoa.find(call => call.path === `/auth/agent-grants/handle-${LIVE}/renew`)
  assert.equal(renewal?.body.touch, true, 'the computer\'s own use slides the idle deadline')
  assert.equal(h.moved.length, 1)
  assert.equal(h.moved[0]!.id, LIVE)
  assert.ok(h.revoked.includes(RETIRED))
  assert.ok(h.revoked.includes(REFUSED), 'a grant UOA refused is revoked with what was captured from it')
  assert.equal(h.uoa.some(call => call.path.includes(AWAY)), false, 'a computer not heard from is never touched')
})

test('an unavailable UOA keeps the grant for the next pass; without UOA settings only local retirement runs', async () => {
  const h = harness({ [LIVE]: 503, [REFUSED]: 429 })
  assert.deepEqual(await sweepExecutorOwnerGrants(h.prisma, { encryptionKeyRing: RING, settings, request: h.request,
    slots: 1 }), { retired: 1, renewed: 0, ended: 0 })
  assert.equal(h.revoked.includes(LIVE) || h.revoked.includes(REFUSED), false)
  const local = harness({})
  assert.deepEqual(await sweepExecutorOwnerGrants(local.prisma, { encryptionKeyRing: RING, settings: null }),
    { retired: 1, renewed: 0, ended: 0 })
  assert.deepEqual(local.uoa, [])
})
