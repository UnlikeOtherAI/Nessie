import assert from 'node:assert/strict'
import test from 'node:test'
import { createProjectForUser, ProjectCreationAccessError } from '@nessie/team-admin'
import { suite, orgId, anchorProjectId, teamId, creatorUserId, peerUserId, outsiderUserId,
  orgAdminUserId, newcomerUserId, actorFor, call, withApp, createProjectWithPeer, isProjectMember,
} from './project-equal-rights-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// ─── Rule 1 ─────────────────────────────────────────────────────────────────

dbTest('a plain organisation member creates a project and is its first member', async () => {
  await withApp(async (app, prisma) => {
    const created = await call(app, creatorUserId, 'POST', '/api/projects', {
      name: `Member made ${suite}`,
      teamId,
    })
    assert.equal(created.statusCode, 201, created.body)
    const projectId = (created.json() as { data: { id: string } }).data.id
    const members = await prisma.projectMember.findMany({ where: { projectId }, select: { userId: true } })
    assert.deepEqual(members, [{ userId: creatorUserId }])
  })
})

// ─── Rule 2 ─────────────────────────────────────────────────────────────────

dbTest('any project member renames it, manages its members and deletes it', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)

    const renamed = await call(app, peerUserId, 'PATCH', `/api/projects/${projectId}`, {
      name: `Renamed by a viewer ${suite}`,
    })
    assert.equal(renamed.statusCode, 200, renamed.body)

    const added = await call(app, peerUserId, 'POST', `/api/projects/${projectId}/members`, {
      userId: newcomerUserId,
    })
    assert.equal(added.statusCode, 201, added.body)
    assert.equal(await isProjectMember(prisma, projectId, newcomerUserId), true)

    // The creator holds no privilege over the people they let in.
    const evicted = await call(
      app,
      newcomerUserId,
      'DELETE',
      `/api/projects/${projectId}/members/${creatorUserId}`,
    )
    assert.equal(evicted.statusCode, 200, evicted.body)
    assert.equal(await isProjectMember(prisma, projectId, creatorUserId), false)

    const deleted = await call(app, peerUserId, 'DELETE', `/api/projects/${projectId}`)
    assert.equal(deleted.statusCode, 200, deleted.body)
    // A soft delete: the row stays for a future restore, and every read hides it.
    const kept = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    assert.notEqual(kept.deletedAt, null)
  })
})

// ─── Rule 3 ─────────────────────────────────────────────────────────────────

/**
 * Reading a project and changing it are now different entitlements, and this is
 * the test that holds them apart.
 *
 * A project is created `public`, so every organisation member may READ it —
 * the deliberate widening in the visibility spec. `canModifyProject` was NOT
 * widened with it: it is still membership, or an organisation owner/admin. If
 * the two are ever collapsed back together, the write assertions below fail
 * while the read ones still pass, which is exactly the signal wanted.
 */
dbTest('a member outside a public project may read it and may not change it', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)

    const read = await call(app, outsiderUserId, 'GET', `/api/projects/${projectId}`)
    assert.equal(read.statusCode, 200, read.body)
    const entry = (read.json() as { data: { access: string; visibility: string } }).data
    // `full`, not `limited`: public means browsable without joining, so there
    // is nothing to withhold from somebody who may already list it.
    assert.equal(entry.access, 'full')
    assert.equal(entry.visibility, 'public')

    const writes = await Promise.all([
      call(app, outsiderUserId, 'PATCH', `/api/projects/${projectId}`, { name: 'Hijacked' }),
      call(app, outsiderUserId, 'POST', `/api/projects/${projectId}/members`, { userId: outsiderUserId }),
      call(app, outsiderUserId, 'DELETE', `/api/projects/${projectId}/members/${peerUserId}`),
      call(app, outsiderUserId, 'DELETE', `/api/projects/${projectId}`),
    ])
    assert.deepEqual(writes.map((response) => response.statusCode), [404, 404, 404, 404])

    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    assert.equal(project.name, `Rights ${suite}`)
    assert.equal(await isProjectMember(prisma, projectId, outsiderUserId), false)
    assert.equal(await isProjectMember(prisma, projectId, peerUserId), true)
  })
})

// The other half: closing the project takes it away from the same outsider
// entirely — not a 403, and not a listing they cannot open.
dbTest('a member outside a PROTECTED project can neither see nor change it', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)
    await prisma.project.update({ where: { id: projectId }, data: { visibility: 'protected' } })

    // Opening it by direct URL gives the simplified overview — protected is
    // discoverable, not invisible (decision 4) — while every write is refused
    // with the same 404 a missing project gives.
    const read = await call(app, outsiderUserId, 'GET', `/api/projects/${projectId}`)
    assert.equal(read.statusCode, 200, read.body)
    const overview = (read.json() as { data: Record<string, unknown> }).data
    assert.equal(overview.access, 'limited')
    assert.equal(overview.visibility, 'protected')
    assert.equal('project' in overview, false, 'the limited overview carries no record')

    const responses = await Promise.all([
      call(app, outsiderUserId, 'PATCH', `/api/projects/${projectId}`, { name: 'Hijacked' }),
      call(app, outsiderUserId, 'POST', `/api/projects/${projectId}/members`, { userId: outsiderUserId }),
      call(app, outsiderUserId, 'DELETE', `/api/projects/${projectId}/members/${peerUserId}`),
      call(app, outsiderUserId, 'DELETE', `/api/projects/${projectId}`),
    ])
    assert.deepEqual(responses.map((response) => response.statusCode), [404, 404, 404, 404])

    // It stays out of both browse listings, which is the other half of the rule.
    const listed = await call(app, outsiderUserId, 'GET', '/api/projects')
    const ids = (listed.json() as { data: Array<{ id: string }> }).data.map((row) => row.id)
    assert.equal(ids.includes(projectId), false)

    const directory = await call(app, outsiderUserId, 'GET', '/api/projects/directory')
    const directoryIds = (directory.json() as { data: Array<{ id: string }> }).data
      .map((row) => row.id)
    assert.equal(directoryIds.includes(projectId), false)
  })
})

dbTest('an organisation admin outside the project sees it and changes it', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)

    const listed = await call(app, orgAdminUserId, 'GET', '/api/projects')
    const ids = (listed.json() as { data: Array<{ id: string }> }).data.map((row) => row.id)
    assert.equal(ids.includes(projectId), true, 'an admin lists a project they are not in')
    assert.equal((await call(app, orgAdminUserId, 'GET', `/api/projects/${projectId}`)).statusCode, 200)

    const renamed = await call(app, orgAdminUserId, 'PATCH', `/api/projects/${projectId}`, {
      name: `Renamed by an admin ${suite}`,
    })
    assert.equal(renamed.statusCode, 200, renamed.body)

    const added = await call(app, orgAdminUserId, 'POST', `/api/projects/${projectId}/members`, {
      userId: newcomerUserId,
    })
    assert.equal(added.statusCode, 201, added.body)
    assert.equal(await isProjectMember(prisma, projectId, orgAdminUserId), false)
  })
})

// ─── Project membership is Nessie-owned ─────────────────────────────────────

dbTest('bound project creation requires the exact original receipt and rechecks revocation before writing', async () => {
  await withApp(async (_app, prisma, authority) => {
    assert.ok(authority)
    const prepared = await authority.prepare(actorFor(creatorUserId, authority))
    assert.ok(prepared.actorContext)
    const input = { name: `Refused ${suite}`, organizationId: orgId, selectedTeamId: teamId,
      teamId, userId: creatorUserId }
    const denied = (error: unknown) => error instanceof ProjectCreationAccessError && error.status === 'denied'
    await assert.rejects(createProjectForUser(prisma, input), denied)
    await assert.rejects(createProjectForUser(prisma,
      { ...input, sourceActor: JSON.parse(JSON.stringify(prepared.actorContext)) }),
    (error: unknown) => error instanceof ProjectCreationAccessError && error.status === 'unavailable')
    await assert.rejects(createProjectForUser(prisma,
      { ...input, userId: peerUserId, sourceActor: prepared.actorContext }), denied)
    const credentialId = prepared.actorContext.actionContext.uoaIdentity?.assuranceCredentialId
    assert.ok(credentialId)
    await prisma.uoaAssuranceCredential.update({ where: { id: credentialId }, data: { revokedAt: new Date() } })
    await assert.rejects(createProjectForUser(prisma, { ...input, sourceActor: prepared.actorContext }), denied)
    assert.equal(await prisma.project.count({ where: { organizationId: orgId, id: { not: anchorProjectId } } }), 0)
  }, true)
})

dbTest('in a UOA-bound organisation a project member still manages its members', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)

    const added = await call(app, peerUserId, 'POST', `/api/projects/${projectId}/members`, {
      userId: newcomerUserId,
    })
    assert.equal(added.statusCode, 201, added.body)
    assert.equal(await isProjectMember(prisma, projectId, newcomerUserId), true)

    const removed = await call(
      app,
      peerUserId,
      'DELETE',
      `/api/projects/${projectId}/members/${newcomerUserId}`,
    )
    assert.equal(removed.statusCode, 200, removed.body)
    assert.equal(await isProjectMember(prisma, projectId, newcomerUserId), false)
  }, true)
})

dbTest('the anchor project of a UOA-bound team cannot acquire local membership copies', async () => {
  await withApp(async (app, prisma) => {
    const added = await call(app, orgAdminUserId, 'POST', `/api/projects/${anchorProjectId}/members`, {
      userId: creatorUserId,
    })
    assert.equal(added.statusCode, 409, added.body)
    assert.equal(added.json().error.code, 'TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO')

    const removed = await call(
      app,
      orgAdminUserId,
      'DELETE',
      `/api/projects/${anchorProjectId}/members/${creatorUserId}`,
    )
    assert.equal(removed.statusCode, 409, removed.body)
    assert.equal(await isProjectMember(prisma, anchorProjectId, creatorUserId), false)
    assert.equal(await isProjectMember(prisma, anchorProjectId, orgAdminUserId), false)
  }, true)
})

dbTest('a deactivated organisation member cannot be added to a project', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)
    await prisma.organizationMember.updateMany({
      where: { organizationId: orgId, userId: newcomerUserId },
      data: { deactivatedAt: new Date() },
    })
    const added = await call(app, peerUserId, 'POST', `/api/projects/${projectId}/members`, {
      userId: newcomerUserId,
    })
    assert.equal(added.statusCode, 404, added.body)
    assert.equal(await isProjectMember(prisma, projectId, newcomerUserId), false)
  })
})

// ─── Deleting is a soft delete ──────────────────────────────────────────────

dbTest('a deleted project is kept, with its channels, and hidden from every read', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)
    const channel = await prisma.channel.create({
      data: {
        label: `room-${suite}`,
        organizationId: orgId,
        projectId,
        slug: `room-${suite}`,
        teamId,
        visibility: 'public',
        members: { create: [{ role: 'owner', userId: creatorUserId }] },
      },
    })

    const deleted = await call(app, creatorUserId, 'DELETE', `/api/projects/${projectId}`)
    assert.equal(deleted.statusCode, 200, deleted.body)

    const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    assert.notEqual(project.deletedAt, null)
    const room = await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })
    assert.notEqual(room.deletedAt, null)
    assert.notEqual(room.archivedAt, null)
    assert.equal(await prisma.board.count({ where: { projectId } }) > 0, true, 'boards are kept')
    assert.equal(await isProjectMember(prisma, projectId, creatorUserId), true, 'members are kept')

    for (const userId of [creatorUserId, orgAdminUserId]) {
      const listed = await call(app, userId, 'GET', '/api/projects')
      const ids = (listed.json() as { data: Array<{ id: string }> }).data.map((row) => row.id)
      assert.equal(ids.includes(projectId), false, userId)
      assert.equal((await call(app, userId, 'GET', `/api/projects/${projectId}`)).statusCode, 404)
      const directory = await call(app, userId, 'GET', '/api/projects/directory')
      const directoryIds = (directory.json() as { data: Array<{ id: string }> }).data.map((row) => row.id)
      assert.equal(directoryIds.includes(projectId), false, userId)
    }
    assert.equal(
      (await call(app, creatorUserId, 'PATCH', `/api/projects/${projectId}`, { name: 'Back again' })).statusCode,
      404,
    )
    assert.equal((await call(app, creatorUserId, 'DELETE', `/api/projects/${projectId}`)).statusCode, 404)
  })
})

// ─── What a person outside a project may see ────────────────────────────────

const WITHHELD_PROJECT_FIELDS = [
  'avatarAttachmentId',
  'avatarEmoji',
  'boards',
  'channelCount',
  'channels',
  'createdAt',
  'fields',
  'iterations',
  'memberCount',
  'organizationId',
  'project',
  'settings',
  'sources',
  'tasks',
  'teamCount',
  'viewerIsMember',
  'watchers',
]

dbTest('an outsider lists a project with only its name, description and members', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)
    const described = await call(app, creatorUserId, 'PATCH', `/api/projects/${projectId}`, {
      description: 'Where the launch gets planned',
    })
    assert.equal(described.statusCode, 200, described.body)

    const directory = await call(app, outsiderUserId, 'GET', '/api/projects/directory')
    assert.equal(directory.statusCode, 200, directory.body)
    const entry = (directory.json() as { data: Array<Record<string, unknown>> }).data
      .find((row) => row.id === projectId)
    assert.ok(entry, 'an outsider can find the project')
    // The whole key set, deliberately: a field added to the record without a
    // decision must fail here rather than reach an outsider. `visibility` is on
    // the list because the lock marker is derived from it client-side — the
    // wire carries no separate `locked` field.
    assert.deepEqual(
      Object.keys(entry).sort(),
      ['access', 'description', 'id', 'members', 'name', 'visibility'],
    )
    assert.equal(entry.access, 'limited')
    assert.equal(entry.visibility, 'public')
    assert.equal(entry.description, 'Where the launch gets planned')
    for (const field of WITHHELD_PROJECT_FIELDS) {
      assert.equal(field in entry, false, `limited view carries no ${field}`)
    }
    const members = entry.members as Array<Record<string, unknown>>
    assert.deepEqual(
      members.map((member) => member.userId).sort(),
      [creatorUserId, peerUserId].sort(),
    )
    for (const member of members) {
      assert.deepEqual(Object.keys(member).sort(), ['avatarAttachmentId', 'avatarUrl', 'displayName', 'userId'])
    }

    // The single read gives the same outsider the `limited` arm rather than a
    // 404, because this project is public: they may know it exists and who is
    // in it. Closing it is what takes it away — covered above.
    const single = await call(app, outsiderUserId, 'GET', `/api/projects/${projectId}`)
    assert.equal(single.statusCode, 200, single.body)
    assert.equal((single.json() as { data: { access: string } }).data.access, 'full')
  })
})

dbTest('a member and an organisation admin get the full record in the directory', async () => {
  await withApp(async (app, prisma) => {
    const projectId = await createProjectWithPeer(app, prisma)
    for (const [userId, viewerIsMember] of [[peerUserId, true], [orgAdminUserId, false]] as const) {
      const directory = await call(app, userId, 'GET', '/api/projects/directory')
      const entry = (directory.json() as { data: Array<Record<string, unknown>> }).data
        .find((row) => row.id === projectId)
      assert.equal(entry?.access, 'full', userId)
      assert.equal(entry?.viewerIsMember, viewerIsMember, userId)
      assert.equal((entry?.project as { id: string }).id, projectId)
    }
  })
})
