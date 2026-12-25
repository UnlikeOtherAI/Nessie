import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UserAlertRecord } from '@nessie/schemas'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt,
  type PinnedFetch, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerAlertRoutes } from '../src/routes/alerts.js'
import type { RouteDeps } from '../src/routes/types.js'
import { parseInvitationAlertDisplay, projectInvitationAlertDisplay } from '../src/services/invitation-alert-display.js'
import { InvitationAlertDisplayError } from '../src/services/invitation-alert-display.js'

const organizationId = randomUUID()
const userId = randomUUID()
const teamId = randomUUID()
const identity = { organizationId: 'original-recipient-org', subject: 'original-recipient',
  teamId: 'original-recipient-team', tokenVersion: 7 }
const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: ['member'] },
  tenant: { organizationId, teamId }, actionContext: { requestId: 'invitation-display', uoaIdentity: identity } }
const settings: UoaDelegatedIdentitySettings = { authBaseUrl: 'https://uoa.example.test',
  sourceDomain: 'nessie.example.test', configUrl: 'https://nessie.example.test/uoa/config.jwt',
  clientSecret: 'fixture-only-secret', kid: 'fixture-only-key',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem', type: 'pkcs8',
  }).toString() }
const metadata = { inviteId: 'original-invitation', organizationId: 'inviting-org', teamId: 'inviting-team',
  teamName: 'Copied team', orgName: 'Copied org', invitedBy: 'Copied inviter', expiresAt: '2027-01-01T00:00:00Z' }
const alert: UserAlertRecord = { id: randomUUID(), kind: 'team_invitation', metadata,
  messageId: null, rootMessageId: null, threadId: null, channelId: null, channelLabel: null, projectId: null,
  taskId: null, taskSetId: null, knowledgePageId: null, triggerId: null, boardSourceId: null,
  workflowRunId: null, callId: null, actorUserId: null, actorAgentId: null, actorDisplayName: null,
  readAt: null, createdAt: '2026-10-15T09:00:00Z' }
const current = { inviteId: metadata.inviteId, orgId: metadata.organizationId, teamId: metadata.teamId,
  teamName: 'Current team', orgName: 'Current org', invitedBy: 'Current inviter' }
const body = (invites: unknown = [current]) => ({ ok: true,
  org: { org_id: identity.organizationId, pending_invites: invites } })
const unavailable = (error: unknown) => error instanceof InvitationAlertDisplayError && error.statusCode === 503
const fake = (local = false, sub = identity.subject): PrismaClient => ({
  organization: { findUnique: async () => ({ externalOrgId: local ? null : identity.organizationId }) },
  user: { findUnique: async ({ select }: { select: Record<string, boolean> }) => {
    assert.deepEqual(select, { uoaSub: true })
    return { uoaSub: local ? null : sub }
  } },
  // No standing lookup is needed for unrelated announcement alerts in this fixture.
  productAccountLink: { findUnique: async () => null },
  organizationMember: { findFirst: async () => ({ id: 'local-membership' }) },
  guestSetup: { count: async () => 0 },
  teamSectionRule: { findMany: async () => [] },
  teamMember: { findMany: async () => [{ teamId }] },
  announcementDelivery: { findMany: async () => [] },
}) as unknown as PrismaClient
const transport = (payload: unknown, status = 200) => {
  let calls = 0
  const fetchImpl: PinnedFetch = async (url, init) => {
    calls += 1
    assert.equal(new URL(String(url)).pathname, '/org/me')
    const proof = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
    assert.ok(proof)
    const claims = JSON.parse(Buffer.from(proof.split('.')[1]!, 'base64url').toString()) as {
      sub: string; tv: number; active: { orgId: string; teamId: string }
    }
    assert.equal(claims.sub, identity.subject)
    assert.equal(claims.tv, identity.tokenVersion)
    assert.deepEqual(claims.active, { orgId: identity.organizationId, teamId: identity.teamId })
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
  }
  return { deps: { settings, fetchImpl, resolveHost: async () => ['93.184.216.34'] }, calls: () => calls,
    setStatus: (next: number) => { status = next } }
}

test('one original-recipient read replaces copied labels and retains all stable action/history facts', async () => {
  const wire = transport(body())
  const projected = await projectInvitationAlertDisplay(fake(), actor, [alert, alert], wire.deps)
  assert.equal(wire.calls(), 1)
  assert.deepEqual(projected[0], { ...alert, metadata: { ...metadata,
    teamName: current.teamName, orgName: current.orgName, invitedBy: current.invitedBy } })
  assert.equal(alert.metadata?.invitedBy, 'Copied inviter')
})

test('concurrent invitation projections coalesce only the read in flight and read again after settlement', async () => {
  const wire = transport(body())
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  let reads = 0
  const deps = { ...wire.deps, fetchImpl: (async (url, init) => {
    reads += 1
    await held
    return wire.deps.fetchImpl(url, init)
  }) as PinnedFetch }
  const pending = [projectInvitationAlertDisplay(fake(), actor, [alert], deps),
    projectInvitationAlertDisplay(fake(), actor, [alert], deps)]
  try {
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(reads, 1)
  } finally { release() }
  for (const result of await Promise.all(pending)) assert.equal(result[0]?.metadata?.teamName, current.teamName)
  await projectInvitationAlertDisplay(fake(), actor, [alert], deps)
  assert.equal(reads, 2)
})

test('canonical null and a verified empty list retain metadata IDs, rows and action references', async () => {
  for (const payload of [body([{ ...current, teamName: null, orgName: null, invitedBy: null }]), body([])]) {
    const [projected] = await projectInvitationAlertDisplay(fake(), actor, [alert], transport(payload).deps)
    assert.deepEqual(projected?.metadata, { ...metadata, teamName: null, orgName: null, invitedBy: null })
    assert.equal(projected?.id, alert.id)
    assert.equal(projected?.createdAt, alert.createdAt)
  }
})

test('missing, partial, malformed, duplicate and foreign-context lists are unavailable instead of empty', () => {
  const payloads = [{}, { ok: true }, body(null), body({}), body([current, {}]),
    body([current, current]), { ...body(), ok: false },
    { ok: true, org: { org_id: 'other-org', pending_invites: [] } },
    { ok: true, org: { org_id: identity.organizationId } }]
  for (const payload of payloads) assert.throws(() => parseInvitationAlertDisplay(payload, identity.organizationId),
    unavailable)
})

test('a matching invite ID with conflicting original target fails the entire projection', async () => {
  await assert.rejects(projectInvitationAlertDisplay(fake(), actor, [alert],
    transport(body([{ ...current, orgId: 'unrelated-org' }])).deps), unavailable)
})

test('missing or substituted original recipient proof fails before any HTTP request', async () => {
  const wire = transport(body())
  for (const uoaIdentity of [undefined, { ...identity, organizationId: 'other-org' },
    { ...identity, subject: 'another-person' }]) {
    await assert.rejects(projectInvitationAlertDisplay(fake(), { ...actor,
      actionContext: { ...actor.actionContext, uoaIdentity } }, [alert], wire.deps),
    (error: unknown) => error instanceof InvitationAlertDisplayError && error.statusCode === 403)
  }
  assert.equal(wire.calls(), 0)
})

test('recipient refusal and dependency outage are explicit sanitized errors with no copied fallback', async () => {
  for (const status of [401, 403, 503]) {
    await assert.rejects(projectInvitationAlertDisplay(fake(), actor, [alert],
      transport({ code: 'sensitive-provider-detail' }, status).deps),
    (error: unknown) => error instanceof InvitationAlertDisplayError
      && error.statusCode === (status === 503 ? 503 : 403) && !error.message.includes('sensitive'))
  }
})

test('genuine local invitations and pages without invitations make no recipient HTTP read', async () => {
  const wire = transport(body())
  const localActor = { ...actor, actionContext: { requestId: 'local-invitation' } }
  assert.deepEqual(await projectInvitationAlertDisplay(fake(true), localActor, [alert], wire.deps), [alert])
  assert.deepEqual(await projectInvitationAlertDisplay({} as PrismaClient, actor, [], wire.deps), [])
  assert.equal(wire.calls(), 0)
})

test('registered alerts GET preserves row/paging/action references, including missing stored labels', async () => {
  const app = Fastify()
  const raw = { ...alert, organizationId, userId, createdAt: new Date(alert.createdAt),
    metadata: { inviteId: metadata.inviteId, organizationId: metadata.organizationId, teamId: metadata.teamId,
      expiresAt: metadata.expiresAt } }
  const source = body([])
  const wire = transport(source)
  type Scoped = { organizationId?: string; userId?: string; AND?: Scoped[] }
  // Every read is pinned to the recipient: the page window directly, its visible rows through the predicate.
  const scope = (where: Scoped) => {
    // The kind query uses the recipient directly. Windows and visibility nest it under AND.
    const predicate = where.AND?.[0] ?? where
    const first = predicate.organizationId === undefined ? predicate.AND?.[0] : predicate
    assert.equal(first?.organizationId, organizationId)
    assert.equal(first?.userId, userId)
  }
  const prisma = { ...fake(), userAlert: {
    groupBy: async ({ where }: { where: Scoped }) => { scope(where); return [{ kind: raw.kind }] },
    count: async ({ where }: { where: Parameters<typeof scope>[0] }) => { scope(where); return 1 },
    findMany: async ({ where }: { where: Parameters<typeof scope>[0] }) => { scope(where); return [raw] },
  } } as unknown as PrismaClient
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
    entitlements: { kind: 'uoa' as const, organizationId, userId, organizationRole: 'member',
      teamIds: [teamId], teamRoles: { [identity.teamId]: 'member' } } }
  const admission = Object.assign(async () => allowed, {
    prepare: async () => ({ decision: allowed, receipt: {} as HumanAuthorityReceipt }),
    consume: async () => allowed,
  }) as HumanAuthorityAdmission
  const admittedActor = (await prepareActorHumanAuthority(admission, actor)).actorContext!
  registerApiErrorHandler(app)
  registerAlertRoutes(app, { prisma, requireActorContext: () => admittedActor } as unknown as RouteDeps, wire.deps)
  try {
    const response = await app.inject({ method: 'GET', url: '/api/v1/messaging/alerts?includeTotal=true' })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    const result = response.json<{ data: UserAlertRecord[]; meta: { total: number } }>()
    assert.equal(result.data.length, 1)
    assert.equal(result.meta.total, 1)
    assert.equal(result.data[0]?.id, alert.id)
    assert.deepEqual(result.data[0]?.metadata, { ...metadata, teamName: null, orgName: null, invitedBy: null })
    assert.equal(wire.calls(), 1)
    assert.equal(raw.metadata.inviteId, metadata.inviteId)
    for (const status of [403, 503]) {
      wire.setStatus(status)
      const failed = await app.inject({ method: 'GET', url: '/api/v1/messaging/alerts' })
      assert.equal(failed.statusCode, status, failed.body)
      assert.equal(failed.headers['cache-control'], 'private, no-store')
      assert.equal(failed.json<{ data?: unknown }>().data, undefined)
      assert.equal(failed.body.includes('Copied'), false)
    }
    wire.setStatus(200)
    source.org.pending_invites = [{}]
    const partial = await app.inject({ method: 'GET', url: '/api/v1/messaging/alerts' })
    assert.equal(partial.statusCode, 503, partial.body)
    assert.equal(partial.headers['cache-control'], 'private, no-store')
    source.org.pending_invites = []
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/messaging/alerts' })).statusCode, 200)
  } finally { await app.close() }
})
