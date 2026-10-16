import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { getChannelIfMember } from '@nessie/runtime'
import { CurrentIncomingCallsSchema } from '@nessie/schemas'
import { getCurrentIncomingCalls } from '../src/services/calls.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('current invitations match independent existing membership reads without history or per-invite queries', async (t) => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let queryCount = 0
  let counting = false
  let drained: (() => void) | undefined
  prisma.$on('query', (event) => {
    if (event.query === 'SELECT 700007') drained?.()
    else if (counting) queryCount += 1
  })
  const measure = async <T>(read: () => Promise<T>) => {
    queryCount = 0
    counting = true
    const result = await read()
    const barrier = new Promise<void>((resolve) => { drained = resolve })
    await prisma.$queryRaw`SELECT 700007`
    await barrier
    counting = false
    return { result, queries: queryCount }
  }
  const org = await prisma.organization.create({ data: { name: `PERF07 calls ${randomUUID()}` } })
  const other = await prisma.organization.create({ data: { name: `PERF07 other ${randomUUID()}` } })
  const caller = await prisma.user.create({ data: { displayName: 'Local caller', email: `${randomUUID()}@local.test` } })
  const reader = await prisma.user.create({ data: { displayName: 'Local invitee', email: `${randomUUID()}@local.test` } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'current calls' } })
  const siblingProject = await prisma.project.create({ data: { organizationId: org.id, name: 'sibling calls' } })
  const otherProject = await prisma.project.create({ data: { organizationId: other.id, name: 'other calls' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'selected' } })
  const otherTeam = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'other selected' } })
  const foreignTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'foreign' } })
  t.after(async () => {
    try {
      await prisma.project.updateMany({ where: { organizationId: { in: [org.id, other.id] } }, data: { teamId: null } })
      await prisma.organization.deleteMany({ where: { id: { in: [org.id, other.id] } } })
      await prisma.team.deleteMany({ where: { id: { in: [team.id, otherTeam.id, foreignTeam.id] } } })
      await prisma.user.deleteMany({ where: { id: { in: [caller.id, reader.id] } } })
    } finally { await prisma.$disconnect() }
  })
  for (const [projectId, teamId] of [[project.id, team.id], [siblingProject.id, otherTeam.id],
    [otherProject.id, foreignTeam.id]] as const) {
    await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  }
  const candidates: { id: string; channelId: string; current: boolean }[] = []
  const create = async (options: { joined?: boolean; teamId?: string; organizationId?: string;
    deleted?: boolean; expired?: boolean; status?: string; inviteState?: string } = {}) => {
    const foreign = options.organizationId === other.id
    const channel = await prisma.channel.create({ data: {
      organizationId: options.organizationId ?? org.id, teamId: options.teamId ?? team.id,
      projectId: foreign ? otherProject.id : options.teamId === otherTeam.id ? siblingProject.id : project.id,
      label: `call ${candidates.length}`, slug: `call-${candidates.length}`, visibility: 'public',
      ...(options.deleted ? { deletedAt: new Date() } : {}),
      members: { create: options.joined === false ? [] : [{ userId: reader.id }] },
    } })
    const call = await prisma.call.create({ data: { channelId: channel.id, startedById: caller.id,
      provider: 'jitsi', meetingUri: 'https://meet.example.test/current', revision: 4,
      status: options.status ?? 'ringing', ringExpiresAt: new Date(Date.now() + (options.expired ? -60_000 : 60_000)),
      invites: { create: [{ userId: reader.id, state: options.inviteState ?? 'ringing' }] } } })
    candidates.push({ id: call.id, channelId: channel.id, current: !options.expired
      && !['ended', 'missed'].includes(options.status ?? '') && (options.inviteState ?? 'ringing') === 'ringing' })
  }
  await create()
  await create({ status: 'active' })
  await create({ joined: false })
  await create({ teamId: otherTeam.id })
  await create({ organizationId: other.id, teamId: foreignTeam.id })
  await create({ deleted: true })
  await create({ expired: true })
  await create({ inviteState: 'accepted' })
  await create({ status: 'ended' })
  const expected: string[] = []
  for (const call of candidates) {
    if (call.current && await getChannelIfMember(prisma, reader.id, org.id, call.channelId, team.id)) {
      expected.push(call.id)
    }
  }
  const measured = await measure(() => getCurrentIncomingCalls(prisma, {
    userId: reader.id, organizationId: org.id, teamId: team.id,
  }))
  const current = CurrentIncomingCallsSchema.parse(measured.result)
  const smallQueries = measured.queries
  assert.deepEqual(current.map((call) => call.callId).sort(), expected.sort())
  assert.equal(current.length, 2)
  assert.ok(smallQueries <= 3, `one relational read has at most two fixed relation loads, got ${smallQueries}`)
  await prisma.call.createMany({ data: Array.from({ length: 200 }, () => ({
    channelId: candidates[0]!.channelId, startedById: caller.id, status: 'ended', revision: 1,
    meetingUri: 'https://meet.example.test/history', ringExpiresAt: new Date(0),
  })) })
  const large = await measure(() => getCurrentIncomingCalls(prisma, {
    userId: reader.id, organizationId: org.id, teamId: team.id,
  }))
  assert.equal(large.result.length, 2)
  assert.equal(large.queries, smallQueries, 'completed history cannot add per-row membership/profile lookups')
})
