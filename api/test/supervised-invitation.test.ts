import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  applySupervisedInvitationInTransaction,
  applySupervisedInvitationsOnEntry,
  readMemberSupervision,
  readSupervisedInvitations,
  recordSupervisedInvitation,
  UoaRosterUnavailableError,
} from '@nessie/team-admin'

import { sendTeamInvitation, SupervisedInvitationRefusedError } from '../src/services/supervised-team-invitation.js'
import type { PinnedFetch } from '@nessie/runtime'

import {
  actorContextFor, forbidUpstream, json, makeApp, rosterDeps, withUoaEnv, type StubCall,
} from './uoa-team-members-fixture.js'

/**
 * UOA as these calls reach it with no person's assertion: the send, its
 * read-back and the joining person's invitation read are the service's own
 * calls (the route adds the admin's assertion; the entry check never has one).
 */
const plainDeps = (calls: StubCall[], respond: (call: StubCall) => Response) => ({
  fetchImpl: (async (url: URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers as HeadersInit)
    const call: StubCall = {
      url: url.toString(), method: init?.method ?? 'GET', hasAccessToken: headers.has('x-uoa-access-token'),
      subjectAssertion: headers.get('x-uoa-subject-assertion') ?? undefined,
      ...(typeof init?.body === 'string' ? { body: init.body } : {}),
    }
    calls.push(call)
    return respond(call)
  }) as PinnedFetch,
  resolveHost: async () => ['93.184.216.34'],
})

/**
 * Inviting somebody as a supervised member (docs/standards/member-supervision.md
 * → "Inviting a supervised member"). The refusals are proved before anything
 * reaches UnlikeOtherAI; the marker is proved against a real database: kept by
 * invitation id, applied by the People switch's own writer and audit when the
 * invited person joins, and applied exactly once.
 */

test('a supervised invitation is a team admin\'s, and never for an admin role', async () => {
  await withUoaEnv(async () => {
    const asMember = await makeApp(actorContextFor(['member']), forbidUpstream('a member may not invite a supervised member'))
    try {
      const response = await asMember.inject({ method: 'POST', url: '/api/v1/identity/team/invitations',
        payload: { email: 'child@acme.test', supervision: { ageBand: '8-9' } } })
      assert.equal(response.statusCode, 403)
      assert.equal(response.json().error.code, 'ORGANIZATION_ADMIN_REQUIRED')
    } finally {
      await asMember.close()
    }
    const asAdmin = await makeApp(actorContextFor(['admin']), forbidUpstream('an admin invitation is never supervised'))
    try {
      const response = await asAdmin.inject({ method: 'POST', url: '/api/v1/identity/team/invitations',
        payload: { email: 'parent@acme.test', teamRole: 'admin', supervision: { ageBand: null } } })
      assert.equal(response.statusCode, 400)
      assert.equal(response.json().error.code, 'SUPERVISED_ADMIN_INVITATION')
      const owner = await asAdmin.inject({ method: 'POST', url: '/api/v1/identity/team/invitations',
        payload: { email: 'parent@acme.test', teamRole: 'owner', supervision: {} } })
      assert.equal(owner.statusCode, 400)
    } finally {
      await asAdmin.close()
    }
  })
})

test('an ordinary invitation sends no supervision to UnlikeOtherAI and reads no markers', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(actorContextFor(['admin']), rosterDeps(calls, () => json({ status: 'ok' })))
    try {
      const response = await app.inject({ method: 'POST', url: '/api/v1/identity/team/invitations',
        payload: { email: 'gran@acme.test' } })
      assert.equal(response.statusCode, 200)
      assert.equal(calls.length, 1)
      assert.doesNotMatch(calls[0]?.body ?? '', /supervision/)
    } finally {
      await app.close()
    }
  })
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a supervised invitation marks its person when they join, once', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `si-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `si-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `si-${suffix}`, projectId: project.id } })
  const person = async (name: string, role: 'admin' | 'member') => {
    const user = await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role } })
    return user.id
  }
  const parent = await person('parent', 'admin')
  const child = await person('child', 'member')
  const grownUp = await person('grown-up', 'member')
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [parent, child, grownUp] } } })
    await prisma.$disconnect()
  })
  const scope = { organizationId: organization.id, teamId: team.id }
  const uoaTeam = { externalOrgId: `org_${suffix}`, externalTeamId: `team_${suffix}` }
  const marks = () => prisma.auditLog.findMany({
    where: { organizationId: organization.id, action: 'member.supervision.marked' },
    select: { actorId: true, resourceId: true, metadata: true },
  })
  const parentActor = {
    actor: { actorId: parent, actorType: 'user', roles: ['admin'] },
    tenant: scope,
    actionContext: { requestId: `si-${suffix}` },
  } as unknown as AuthorizedActionContext

  await t.test('sending keeps the marker by UOA\'s invitation id and nothing else of the invitation', async () => {
    await withUoaEnv(async () => {
      const calls: StubCall[] = []
      const deps = plainDeps(calls, (call) => call.method === 'GET'
        ? json({ data: [
          { inviteId: 'inv_old', email: 'kid@acme.test', status: 'expired', lastSentAt: '2026-11-01T09:00:00.000Z' },
          { inviteId: `inv_${suffix}`, email: 'Kid@Acme.test', status: 'pending', lastSentAt: '2026-11-18T09:00:00.000Z' },
        ], meta: { hasMore: false }, permissions: { createInvitation: true, viewPendingInvitations: true } })
        : json({ status: 'ok' }))
      const sent = await sendTeamInvitation(prisma, { ...uoaTeam, ...scope },
        { email: 'kid@acme.test', name: 'Tom', supervision: { ageBand: '10-12' } }, parentActor, deps)
      assert.deepEqual(sent, { ok: true })
      // UOA was sent its own invitation, without the part Nessie keeps.
      assert.doesNotMatch(calls[0]?.body ?? '', /supervision|ageBand/)
      const markers = await readSupervisedInvitations(prisma, team.id)
      assert.deepEqual([...markers.keys()], [`inv_${suffix}`])
      assert.equal(markers.get(`inv_${suffix}`)?.ageBand, '10-12')
      assert.equal(markers.get(`inv_${suffix}`)?.invitedByUserId, parent)
      const row = await prisma.scopedSetting.findFirst({ where: { teamId: team.id, key: 'member.supervisionInvitations' } })
      assert.doesNotMatch(JSON.stringify(row?.value), /acme|Tom/i)
    })
  })

  await t.test('an address UOA lets in without an invitation is refused, not left unsupervised', async () => {
    await withUoaEnv(async () => {
      const deps = plainDeps([], (call) => call.method === 'GET'
        ? json({ data: [], meta: { hasMore: false }, permissions: {} }) : json({ status: 'ok' }))
      await assert.rejects(sendTeamInvitation(prisma, { ...uoaTeam, ...scope },
        { email: 'already@acme.test', supervision: {} }, parentActor, deps),
      (error: unknown) => error instanceof SupervisedInvitationRefusedError
        && error.refusal.code === 'SUPERVISED_INVITATION_NOT_CREATED')
    })
  })

  await t.test('somebody else joining is not marked, and a finished invitation\'s marker is dropped', async () => {
    await prisma.$transaction((tx) => recordSupervisedInvitation(tx, {
      ...scope, inviteId: 'inv_withdrawn', ageBand: null, invitedByUserId: parent }))
    await withUoaEnv(async () => {
      const deps = plainDeps([], (call) => json(call.url.includes('inv_withdrawn')
        ? { id: 'inv_withdrawn', status: 'revoked' }
        : { id: `inv_${suffix}`, status: 'pending' }))
      const entered = await applySupervisedInvitationsOnEntry(prisma,
        { ...scope, userId: grownUp, uoaSub: 'usr_grown_up', uoaTeam }, deps)
      assert.equal(entered.applied, null)
    })
    assert.equal(await readMemberSupervision(prisma, { ...scope, userId: grownUp }), null)
    assert.deepEqual([...(await readSupervisedInvitations(prisma, team.id)).keys()], [`inv_${suffix}`])
  })

  await t.test('the invited child is supervised as they enter, by the People switch\'s writer and audit, once', async () => {
    await withUoaEnv(async () => {
      const calls: StubCall[] = []
      const deps = plainDeps(calls, () => json({ id: `inv_${suffix}`, status: 'accepted', acceptedUserId: 'usr_child' }))
      const first = await applySupervisedInvitationsOnEntry(prisma,
        { ...scope, userId: child, uoaSub: 'usr_child', uoaTeam }, deps)
      assert.equal(first.applied, `inv_${suffix}`)
      // The joining child manages nothing: the read is the domain's own, with no subject assertion.
      assert.equal(calls[0]?.subjectAssertion, undefined)
      const second = await applySupervisedInvitationsOnEntry(prisma,
        { ...scope, userId: child, uoaSub: 'usr_child', uoaTeam }, deps)
      assert.equal(second.applied, null)
    })
    assert.deepEqual(await readMemberSupervision(prisma, { ...scope, userId: child }), { ageBand: '10-12' })
    const audit = await marks()
    assert.equal(audit.length, 1)
    assert.equal(audit[0]?.actorId, parent)
    assert.equal(audit[0]?.resourceId, child)
    assert.equal((audit[0]?.metadata as { invitationId?: string }).invitationId, `inv_${suffix}`)
    assert.equal((await readSupervisedInvitations(prisma, team.id)).size, 0)
  })

  await t.test('the acceptance route\'s own application is idempotent with the entry check', async () => {
    await prisma.$transaction((tx) => recordSupervisedInvitation(tx, {
      ...scope, inviteId: 'inv_again', ageBand: '6-7', invitedByUserId: parent }))
    // A mark that arrives by invitation takes its person out of the team's protected projects too.
    const parents = await prisma.project.create({ data: { name: `si-parents-${suffix}`, organizationId: organization.id,
      teamId: team.id, visibility: 'protected' } })
    await prisma.projectMember.create({ data: { projectId: parents.id, role: 'member', userId: grownUp } })
    const once = await prisma.$transaction((tx) => applySupervisedInvitationInTransaction(tx, {
      ...scope, userId: grownUp, inviteId: 'inv_again', requestId: `si-${suffix}` }))
    const twice = await prisma.$transaction((tx) => applySupervisedInvitationInTransaction(tx, {
      ...scope, userId: grownUp, inviteId: 'inv_again', requestId: `si-${suffix}` }))
    assert.deepEqual([once, twice], [true, false])
    const grownUpMarks = (await marks()).filter((row) => row.resourceId === grownUp)
    assert.equal(grownUpMarks.length, 1)
    assert.equal(await prisma.projectMember.count({ where: { projectId: parents.id, userId: grownUp } }), 0)
    assert.deepEqual((grownUpMarks[0]?.metadata as { removedFromProtectedProjectIds?: string[] })
      .removedFromProtectedProjectIds, [parents.id])
  })

  await t.test('wrapped { data } and { invitation } payloads apply supervision, while unparseable 200 fails closed and preserves markers', async () => {
    const childWrappedData = await person('child-wrapped-data', 'member')
    const childWrappedInvite = await person('child-wrapped-invite', 'member')
    const childHistoryFallback = await person('child-history-fallback', 'member')
    t.after(async () => {
      await prisma.user.deleteMany({ where: { id: { in: [childWrappedData, childWrappedInvite, childHistoryFallback] } } })
    })

    await prisma.$transaction(async (tx) => {
      await recordSupervisedInvitation(tx, { ...scope, inviteId: 'inv_fail_closed', ageBand: '8-9', invitedByUserId: parent })
    })

    await withUoaEnv(async () => {
      for (const badPayload of [
        {},
        { ok: true },
        { data: { id: 'inv_fail_closed', status: 'accepted' } },
        { data: { id: 'inv_fail_closed', status: 'unexpected_status' } },
      ]) {
        await assert.rejects(
          applySupervisedInvitationsOnEntry(
            prisma,
            { ...scope, userId: childWrappedData, uoaSub: 'usr_wrapped_data', uoaTeam },
            plainDeps([], () => json(badPayload)),
          ),
          UoaRosterUnavailableError,
        )
        assert.equal(await readMemberSupervision(prisma, { ...scope, userId: childWrappedData }), null)
        assert.equal((await readSupervisedInvitations(prisma, team.id)).has('inv_fail_closed'), true)
      }

      // Wrapped { data: { ... } } marks the joining person supervised and consumes the marker.
      const appliedData = await applySupervisedInvitationsOnEntry(
        prisma,
        { ...scope, userId: childWrappedData, uoaSub: 'usr_wrapped_data', uoaTeam },
        plainDeps([], () => json({
          data: { id: 'inv_fail_closed', status: 'accepted', acceptedUserId: 'usr_wrapped_data' },
        })),
      )
      assert.equal(appliedData.applied, 'inv_fail_closed')
      assert.deepEqual(await readMemberSupervision(prisma, { ...scope, userId: childWrappedData }), { ageBand: '8-9' })
      assert.equal((await readSupervisedInvitations(prisma, team.id)).size, 0)

      // Wrapped { invitation: { ... } } with snake_case subject marks the joining person supervised.
      await prisma.$transaction((tx) => recordSupervisedInvitation(tx, {
        ...scope, inviteId: 'inv_wrapped_obj', ageBand: '13-15', invitedByUserId: parent,
      }))
      const appliedInvite = await applySupervisedInvitationsOnEntry(
        prisma,
        { ...scope, userId: childWrappedInvite, uoaSub: 'usr_wrapped_invite', uoaTeam },
        plainDeps([], () => json({
          invitation: { inviteId: 'inv_wrapped_obj', status: 'ACCEPTED', accepted_user_id: 'usr_wrapped_invite' },
        })),
      )
      assert.equal(appliedInvite.applied, 'inv_wrapped_obj')
      assert.deepEqual(await readMemberSupervision(prisma, { ...scope, userId: childWrappedInvite }), { ageBand: '13-15' })

      // 404 on single-item GET falls back to complete team history rather than deleting the marker.
      await prisma.$transaction((tx) => recordSupervisedInvitation(tx, {
        ...scope, inviteId: 'inv_history_fallback', ageBand: '10-12', invitedByUserId: parent,
      }))
      const appliedHistory = await applySupervisedInvitationsOnEntry(
        prisma,
        { ...scope, userId: childHistoryFallback, uoaSub: 'usr_history_child', uoaTeam },
        plainDeps([], (call) => call.url.includes('/invitations/inv_history_fallback')
          ? json({ code: 'NOT_FOUND' }, 404)
          : json({
              data: [{ id: 'inv_history_fallback', acceptedAt: '2026-12-20T12:00:00.000Z', acceptedUserId: 'usr_history_child' }],
            })),
      )
      assert.equal(appliedHistory.applied, 'inv_history_fallback')
      assert.deepEqual(await readMemberSupervision(prisma, { ...scope, userId: childHistoryFallback }), { ageBand: '10-12' })
    })
  })
})
