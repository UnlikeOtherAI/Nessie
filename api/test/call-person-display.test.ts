import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { groupDmKey, parseChannelId, parseUserId, personDmKey, privateAgentHomeKey,
  type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { HistoricalPeopleReadError, UoaRosterRejectedError, type HistoricalPeopleDeps } from '@nessie/team-admin'
import { CallRecordSchema, type CallRecord } from '../src/contracts/team.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerCallRoutes } from '../src/routes/calls.js'
import type { RouteDeps } from '../src/routes/types.js'
import { callChannelDisplayName, callRecordInclude, mapCallRecord,
  type CallPresentationSource, type CallRecordRow } from '../src/services/call-record.js'
import { projectCallPeople, projectCommittedCallPeople } from '../src/services/call-person-display.js'

const organizationId = randomUUID()
const callerId = randomUUID()
const otherId = randomUUID()
const channelId = randomUUID()
const teamId = randomUUID()
const identity = { subject: 'original-caller', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 4 }
const viewer = { organizationId, userId: callerId, uoaIdentity: identity }
const source: CallPresentationSource = { label: 'Copied DM person', organizationId, type: 'dm',
  dmKey: personDmKey({ organizationId, teamId, userIds: [callerId, otherId] }),
  systemChannelType: null, dashboardId: null, organization: { externalOrgId: identity.organizationId } }
const call = (): CallRecord => ({ id: randomUUID(), channelId: parseChannelId(channelId), channelName: 'Copied DM person',
  startedById: parseUserId(callerId), startedByDisplayName: 'Copied caller', startedAt: '2026-10-15T10:00:00Z',
  ringExpiresAt: '2026-10-15T11:00:00Z', endedAt: null, roomId: 'original-room', revision: 7,
  provider: 'jitsi', meetingUri: 'https://meet.example.test/original-room', status: 'ringing',
  participants: [{ userId: parseUserId(callerId), displayName: 'Copied participant',
    joinedAt: '2026-10-15T10:00:00Z', leftAt: null }],
  invites: [{ userId: parseUserId(otherId), displayName: 'Copied invitee', state: 'ringing', respondedAt: null }],
})
const fake = (local = false): PrismaClient => ({
  call: { findFirst: async () => ({ startedById: callerId, channel: source }) },
  user: { findMany: async ({ where, select }: {
    where: { id: { in: string[] } }; select: Record<string, boolean>
  }) => {
    if (!local) assert.deepEqual(Object.keys(select).sort(), ['id', 'uoaSub'])
    return where.id.in.map(id => ({ id, uoaSub: local ? null : id === callerId ? identity.subject : 'original-invitee',
      displayName: 'Local caller', avatarUrl: null, avatarAttachmentId: null }))
  } },
  productAccountLink: { findUnique: async () => { assert.fail('latest account link is not original proof') } },
}) as unknown as PrismaClient

test('call presentation deduplicates canonical people and preserves every product/action fact', async () => {
  const original = call()
  let calls = 0
  const result = await projectCallPeople(fake(), original, source, viewer, 'read', { readDisplay: async value => {
    assert.deepEqual(value.identity, identity)
    assert.equal(value.externalOrgId, identity.organizationId)
    calls += 1
    return { id: value.subject, name: 'Přejmenovaný člověk', deleted: false }
  } })
  assert.equal(calls, 2)
  assert.equal(result.startedByDisplayName, 'Přejmenovaný člověk')
  assert.equal(result.participants[0]?.displayName, 'Přejmenovaný člověk')
  assert.equal(result.invites[0]?.displayName, 'Přejmenovaný člověk')
  assert.equal(result.channelName, 'Direct Message')
  assert.deepEqual({ ...result, channelName: original.channelName, startedByDisplayName: original.startedByDisplayName,
    participants: original.participants, invites: original.invites }, original)
  assert.equal(original.startedByDisplayName, 'Copied caller')
})

test('null/former/404 call people stay referenced; viewer refusal and outage remain failed reads', async () => {
  for (const name of [null, 'Former member']) {
    const view = await projectCallPeople(fake(), call(), source, viewer, 'read',
      { readDisplay: async value => ({ id: value.subject, name, deleted: name !== null }) })
    assert.equal(view.startedByDisplayName, name)
    assert.equal(view.startedById, callerId)
    assert.equal(view.invites[0]?.userId, otherId)
  }
  const missing = await projectCallPeople(fake(), call(), source, viewer, 'read',
    { readDisplay: async () => { throw new UoaRosterRejectedError('missing target', 404) } })
  assert.equal(missing.startedByDisplayName, null)
  for (const status of [403, 503] as const) {
    await assert.rejects(projectCallPeople(fake(), call(), source, viewer, 'read',
      { readDisplay: async () => { throw new UoaRosterRejectedError('sensitive upstream detail', status) } }),
    (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === status
      && !error.message.includes('sensitive'))
  }
  const forbidden: HistoricalPeopleDeps = { readDisplay: async () => { assert.fail('foreign source') } }
  await assert.rejects(projectCallPeople(fake(), call(), { ...source, organizationId: randomUUID() }, viewer,
    'read', forbidden), (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
})

test('pure call mapping has no profile joins and structurally protects bound DM labels while preserving agents/local rooms', () => {
  assert.equal(Object.hasOwn(callRecordInclude, 'startedBy'), false)
  assert.equal(Object.hasOwn(callRecordInclude.invites, 'include'), false)
  assert.equal(Object.hasOwn(callRecordInclude.participants, 'include'), false)
  const facts = { ...call(), startedAt: new Date(), ringExpiresAt: null, endedAt: null, channel: source,
    participants: [], invites: [] } as unknown as CallRecordRow
  assert.equal(mapCallRecord(facts).startedByDisplayName, null)
  assert.equal(mapCallRecord(facts).channelName, 'Direct Message')
  assert.equal(callChannelDisplayName({ ...source,
    dmKey: groupDmKey({ organizationId, teamId, userIds: [callerId, otherId], agentIds: [] }) }), 'Group')
  assert.equal(callChannelDisplayName({ ...source, label: 'Product agent',
    dmKey: privateAgentHomeKey({ organizationId, ownerUserId: callerId, agentId: randomUUID() }) }), 'Product agent')
  assert.equal(callChannelDisplayName({ ...source, type: 'standard', label: 'Product room' }), 'Product room')
  assert.equal(callChannelDisplayName({ ...source, organization: { externalOrgId: null } }), 'Copied DM person')
})

test('committed call display performs no external profile read; no-IdP display stays local and metadata failure stays neutral', async () => {
  const deps: HistoricalPeopleDeps = { readDisplay: async () => { assert.fail('profile I/O in an acknowledgement') } }
  const ack = await projectCallPeople(fake(), call(), source, viewer, 'committed', deps)
  assert.equal(ack.startedByDisplayName, null)
  await assert.rejects(projectCommittedCallPeople(fake(), call(), { ...viewer, organizationId: randomUUID() }),
    (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
  const local = await projectCallPeople(fake(true), call(), { ...source, organization: { externalOrgId: null } },
    { organizationId, userId: callerId }, 'committed', deps)
  assert.equal(local.startedByDisplayName, 'Local caller')
  const original = call()
  const unavailable = { call: { findFirst: async () => { throw new Error('sensitive database detail') } } } as unknown as PrismaClient
  const previous = console.warn
  const warnings: unknown[][] = []
  console.warn = (...values: unknown[]) => { warnings.push(values) }
  try {
    const neutral = await projectCommittedCallPeople(unavailable, original, viewer)
    assert.equal(neutral.id, original.id)
    assert.equal(neutral.revision, original.revision)
    assert.equal(neutral.meetingUri, original.meetingUri)
    assert.equal(neutral.startedByDisplayName, null)
    assert.equal(neutral.channelName, 'Call')
    assert.equal(JSON.stringify(warnings).includes('sensitive'), false)
  } finally { console.warn = previous }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
for (const bound of [true, false]) {
  dbTest(`real admitted call GET and cancel preserve references/history in ${bound ? 'UOA' : 'no-IdP'} mode`, async () => {
    const prisma = new PrismaClient()
    const app = Fastify()
    const fixtureId = randomUUID()
    const orgId = randomUUID()
    const readerId = randomUUID()
    const inviteeId = randomUUID()
    const dmId = randomUUID()
    const callId = randomUUID()
    let passed = false
    try {
      await prisma.organization.create({ data: { id: orgId, name: `call-people-${fixtureId}`,
        externalOrgId: bound ? fixtureId : null } })
      await prisma.user.createMany({ data: [readerId, inviteeId].map(id => ({ id, email: `${id}@test.local`,
        displayName: 'Legacy caller', uoaSub: bound ? `subject-${id}` : null })) })
      const project = await prisma.project.create({ data: { organizationId: orgId, name: 'Project' } })
      const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team reference' } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      await prisma.channel.create({ data: { id: dmId, organizationId: orgId, projectId: project.id, teamId: team.id,
        type: 'dm', visibility: 'private', label: 'Legacy DM caller',
        dmKey: personDmKey({ organizationId: orgId, teamId: team.id, userIds: [readerId, inviteeId] }),
        members: { create: [readerId, inviteeId].map(userId => ({ userId })) } } })
      const saved = await prisma.call.create({ data: { id: callId, channelId: dmId, startedById: readerId,
        provider: 'jitsi', meetingUri: 'https://meet.example.test/original-room', revision: 7,
        ringExpiresAt: new Date(Date.now() + 60_000), invites: { create: { userId: inviteeId } },
        participants: { create: { userId: readerId } } }, include: callRecordInclude })
      assert.equal(Object.hasOwn(saved, 'startedBy'), false)
      assert.equal(Object.hasOwn(saved.invites[0]!, 'user'), false)
      const proof = { ...identity, subject: `subject-${readerId}`, organizationId: fixtureId }
      let heldProof: UoaSessionIdentity | undefined = bound ? proof : undefined
      let admitted = true
      let reads = 0
      let phase: 'current' | 'null' | 'former' | 'missing' | 'refused' | 'outage' = 'current'
      const display: HistoricalPeopleDeps = { readDisplay: async value => {
        assert.ok(bound, 'a genuine no-IdP call never reads UOA profiles')
        assert.deepEqual(value.identity, proof)
        assert.equal(value.externalOrgId, fixtureId)
        reads += 1
        if (phase === 'missing') throw new UoaRosterRejectedError('missing target', 404)
        if (phase === 'refused') throw new UoaRosterRejectedError('sensitive person refusal', 403)
        if (phase === 'outage') throw new Error('sensitive provider unavailable')
        return { id: value.subject, name: phase === 'null' ? null
          : phase === 'former' ? 'Former member' : 'Přejmenovaný člověk', deleted: phase === 'former' }
      } }
      const context = (): AuthorizedActionContext => ({ actor: { actorId: readerId, actorType: 'user', roles: ['member'] },
        tenant: { organizationId: orgId, projectId: project.id, teamId: team.id },
        actionContext: { requestId: fixtureId, uoaIdentity: heldProof } })
      const visible = async (userId: string, organizationId: string, channelId: string, selectedTeamId: string) =>
        admitted ? prisma.channel.findFirst({ where: { id: channelId, organizationId, teamId: selectedTeamId,
          members: { some: { userId } } } }) : null
      registerApiErrorHandler(app)
      registerCallRoutes(app, { prisma, authSecret: 'call-person-fixture', encryptionKeyRing: 'call-person-fixture',
        realtimeHub: { publishWs: async () => undefined }, requireActorContext: context,
        getVisibleChannel: visible, getChannelIfMember: visible, callPersonDisplay: display,
      } as unknown as RouteDeps & { callPersonDisplay: HistoricalPeopleDeps })
      const read = () => app.inject({ url: `/api/channels/${dmId}/call` })
      admitted = false
      assert.equal((await read()).statusCode, 404)
      assert.equal(reads, 0)
      admitted = true
      let response = await read()
      assert.equal(response.statusCode, 200, response.body)
      const initial = CallRecordSchema.parse(response.json().data)
      assert.equal(initial.startedByDisplayName, bound ? 'Přejmenovaný člověk' : 'Legacy caller')
      assert.equal(initial.channelName, bound ? 'Direct Message' : 'Legacy DM caller')
      assert.equal(initial.startedById, readerId)
      assert.equal(initial.revision, 7)
      assert.equal(initial.invites[0]?.userId, inviteeId)
      if (bound) {
        for (const state of ['null', 'former', 'missing', 'refused', 'outage'] as const) {
          phase = state
          response = await read()
          assert.equal(response.statusCode, state === 'refused' ? 403 : state === 'outage' ? 503 : 200)
          if (response.statusCode === 200) {
            assert.equal(response.json().data.startedByDisplayName, state === 'former' ? 'Former member' : null)
            assert.equal(response.json().data.id, callId)
          } else assert.equal(response.body.includes('sensitive'), false)
        }
        heldProof = { ...proof, subject: 'replaced-viewer' }
        const before = reads
        assert.equal((await read()).statusCode, 403)
        assert.equal(reads, before)
        heldProof = proof
        phase = 'current'
        assert.equal((await read()).statusCode, 200)
      }
      const beforeAck = reads
      phase = 'outage'
      const cancelled = await app.inject({ method: 'POST', url: `/api/calls/${callId}/cancel`, payload: {} })
      assert.equal(cancelled.statusCode, 200, cancelled.body)
      assert.equal(cancelled.json().data.startedByDisplayName, bound ? null : 'Legacy caller')
      assert.equal(cancelled.json().data.id, callId)
      assert.equal(cancelled.json().data.status, 'cancelled')
      assert.equal(reads, beforeAck)
      const retained = await prisma.call.findUniqueOrThrow({ where: { id: callId } })
      assert.equal(retained.startedById, readerId)
      assert.equal(retained.startedAt.toISOString(), saved.startedAt.toISOString())
      assert.equal(retained.meetingUri, saved.meetingUri)
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: readerId } })).displayName, 'Legacy caller')
      assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: dmId } })).label, 'Legacy DM caller')
      passed = true
    } finally {
      try {
        await app.close()
        if (passed) {
          await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'callId' = ${callId}`
          await prisma.organization.delete({ where: { id: orgId } })
          await prisma.user.deleteMany({ where: { id: { in: [readerId, inviteeId] } } })
        } else console.warn('Failed call people fixture retained', { fixtureId, organizationId: orgId,
          channelId: dmId, callId, viewerId: readerId, inviteeId })
      } finally { await prisma.$disconnect() }
    }
  })
}
