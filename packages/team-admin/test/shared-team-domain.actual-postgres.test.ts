import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { freshTeamAuthority } from '@nessie/runtime'

import { buildAgentEntitlementWhere, listAgentsForUser } from '../src/agent-list.js'
import { buildAccessibleChannelWhere } from '../src/agent-record.js'
import { createProjectForUser, listProjectDirectory, listProjectsForUser,
  listTeamsForOrganization, resolveProjectAccess } from '../src/project-structure.js'
import { readTeamPeople } from '../src/team-people.js'
import { resolveResourceAccess } from '../src/resource-share-authority.js'
import { createResourceShare, ResourceShareLifecycleError } from '../src/resource-shares.js'
import { withSharedTeamFixture } from './shared-team-postgres-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

test('actual restricted PostgreSQL shared Team domain and original-person boundaries', { timeout: 60_000 }, async (t) => {
  await withSharedTeamFixture(async (f) => {
    const viewer = { isOrganizationAdmin: true, organizationId: f.organization.id, userId: f.people[0]!.id }
    const projects: { id: string }[] = []
    for (const team of [0, 1] as const) {
      projects.push(await f.run(team, 0, () => createProjectForUser(f.db, {
        name: 'The same project', organizationId: f.organization.id,
        teamId: f.teams[team]!.id, userId: f.people[0]!.id,
      })))
    }
    await t.test('same-named projects start complete independent boards in two real Teams', async () => {
      for (const team of [0, 1] as const) {
        await f.run(team, 0, async () => {
          assert.deepEqual((await listProjectsForUser(f.db, viewer)).map((row) => row.id), [projects[team]!.id])
          assert.deepEqual((await listTeamsForOrganization(f.db, { organizationId: f.organization.id }))
            .map((row) => ({ id: row.id, projectIds: row.projectIds })),
          [{ id: f.teams[team]!.id, projectIds: [projects[team]!.id] }])
          const board = await f.db.board.findFirstOrThrow({ where: { projectId: projects[team]!.id } })
          assert.equal(board.teamId, f.teams[team]!.id)
          assert.equal(await f.db.boardColumn.count({ where: { boardId: board.id } }), 4)
          assert.equal(await f.db.taskType.count({ where: { boardId: board.id } }), 3)
          assert.equal(await f.db.channel.count({ where: { projectId: projects[team]!.id, slug: 'general' } }), 1)
        })
      }
      assert.notEqual(projects[0]!.id, projects[1]!.id)
    })
    await t.test('guessed sibling ids fail at services and raw restricted SQL', async () => {
      await f.run(0, 0, async () => {
        assert.equal(await resolveProjectAccess(f.db, viewer, projects[1]!.id), 'none')
        assert.deepEqual(await f.db.$queryRaw`SELECT id FROM projects WHERE id=${projects[1]!.id}::uuid`, [])
        await assert.rejects(createProjectForUser(f.db, { name: 'Wrong Team', organizationId: f.organization.id,
          teamId: f.teams[1]!.id, userId: f.people[0]!.id }))
      })
      assert.equal(await f.fixture.project.count({ where: { organizationId: f.organization.id, name: 'Wrong Team' } }), 0)
    })
    await t.test('native project sharing stays inside its Team and legacy offers grant no admission', async () => {
      await f.run(0, 0, async () => {
        const actor = { ...viewer }
        const own = await resolveResourceAccess(f.db, { action: 'read', actor,
          target: { kind: 'project', projectId: projects[0]!.id, sourceOrganizationId: f.organization.id } })
        assert.equal(own.kind, 'native')
        let obsoleteAuthorityCalls = 0
        const sibling = await resolveResourceAccess(f.db, { action: 'read', actor, shareId: projects[0]!.id,
          target: { kind: 'project', projectId: projects[1]!.id, sourceOrganizationId: f.organization.id } }, {
          isSharingEnabled: () => true,
          resolveNativeProjectAccess: async () => { obsoleteAuthorityCalls += 1; return 'full' },
          canModifyNativeProject: async () => { obsoleteAuthorityCalls += 1; return true },
        })
        assert.deepEqual(sibling, { kind: 'denied', reason: 'native_denied' })
        assert.equal(obsoleteAuthorityCalls, 0)
        await assert.rejects(createResourceShare(f.db, { access: 'read', actor: f.actor(),
          projectId: projects[0]!.id, recipientOrganizationId: f.organization.id,
          recipientTeamId: f.teams[1]!.id, scope: 'project' }, {
          isSharingEnabled: () => true, authorizeSourceManager: async () => true,
          authorizeRecipientTeamManager: async () => true, isSharingPolicyEligible: async () => true,
        }), (error: unknown) => error instanceof ResourceShareLifecycleError && error.code === 'denied')
      })
      assert.equal(await f.fixture.resourceShare.count({ where: { sourceOrganizationId: f.organization.id } }), 0)
    })
    await t.test('directory people come only from the live original Team roster', async () => {
      const a = await f.run(0, 0, () => readTeamPeople(f.organization.id))
      const b = await f.run(1, 0, () => readTeamPeople(f.organization.id))
      assert.deepEqual([...a.keys()].sort(), f.people.slice(0, 2).map((person) => person.id).sort())
      assert.equal(b.has(f.people[2]!.id), true)
      const memberProject = await f.run(0, 1, () => createProjectForUser(f.db, {
        name: 'A member project', organizationId: f.organization.id, teamId: f.teams[0]!.id, userId: f.people[1]!.id,
      }))
      assert.equal(await f.run(1, 1, () => resolveProjectAccess(f.db,
        { ...viewer, userId: f.people[1]!.id }, memberProject.id)), 'none')
    })
    await t.test('fresh demotion defeats actor roles, caller admin booleans and async cached predicates', async () => {
      const protectedProject = await f.run(0, 1, () => createProjectForUser(f.db, {
        name: 'Private project management', organizationId: f.organization.id, teamId: f.teams[0]!.id,
        userId: f.people[1]!.id, visibility: 'protected',
      }))
      await f.run(0, 0, async () => {
        assert.equal(await resolveProjectAccess(f.db, viewer, protectedProject.id), 'full')
        await f.fixture.organizationMember.update({ where: { organizationId_userId: {
          organizationId: f.organization.id, userId: f.people[0]!.id,
        } }, data: { role: 'member' } })
        assert.equal((await freshTeamAuthority()).organizationRole, 'member')
        assert.equal(await resolveProjectAccess(f.db, viewer, protectedProject.id), 'limited')
        assert.equal((await listProjectDirectory(f.db, viewer)).some((row) => row.id === protectedProject.id), false)
        const channelWhere = await buildAccessibleChannelWhere(viewer)
        assert.ok(JSON.stringify(channelWhere).includes('public'))
        const unbound = await f.fixture.agent.create({ data: { name: 'Demoted management sentinel',
          organizationId: f.organization.id, teamId: f.teams[0]!.id, isolationState: 'active' } })
        const predicate = await buildAgentEntitlementWhere({ ...viewer, includeUnbound: true })
        assert.equal(await f.db.agent.count({ where: { AND: [predicate], id: unbound.id } }), 0)
      })
      await f.fixture.organizationMember.update({ where: { organizationId_userId: {
        organizationId: f.organization.id, userId: f.people[0]!.id,
      } }, data: { role: 'admin' } })
    })
    await t.test('admin management never grants another original person’s private agent', async () => {
      const hidden = await f.fixture.agent.create({ data: { name: 'Peer private sentinel', visibility: 'private',
        organizationId: f.organization.id, teamId: f.teams[0]!.id, ownerUserId: f.people[1]!.id,
        isolationState: 'active' } })
      assert.equal((await f.run(0, 0, () => listAgentsForUser(f.db, f.people[0]!.id, f.organization.id, true)))
        .some((agent) => agent.id === hidden.id), false)
      assert.equal((await f.run(0, 1, () => listAgentsForUser(f.db, f.people[1]!.id, f.organization.id, true)))
        .some((agent) => agent.id === hidden.id), true)
      assert.equal(await f.run(1, 1, () => f.db.agent.count({ where: { id: hidden.id } })), 0)
    })
    await t.test('late actual rows cannot survive original session revocation or a valid replacement session', async () => {
      const reached = deferred()
      const released = deferred()
      const held = new Proxy(f.db, { get: (target, property, receiver) => {
        if (property !== 'project') return Reflect.get(target, property, receiver)
        return new Proxy(target.project, { get: (delegate, operation, delegateReceiver) => {
          if (operation !== 'findMany') return Reflect.get(delegate, operation, delegateReceiver)
          return async (...args: Parameters<typeof delegate.findMany>) => {
            const rows = await delegate.findMany(...args)
            reached.resolve()
            await released.promise
            return rows
          }
        } })
      } }) as PrismaClient
      const disclosure = f.run(0, 0, () => listProjectsForUser(held, viewer))
      const rejection = assert.rejects(disclosure)
      await Promise.race([reached.promise, disclosure.then(() => {
        throw new Error('The held boundary was not reached.')
      }, (error: unknown) => { throw error })])
      const oldSid = f.sessionFor(0, 0)
      await f.fixture.authSession.update({ where: { id: oldSid }, data: { revokedAt: new Date() } })
      const replacement = await f.makeSession(0, 0)
      assert.notEqual(replacement, oldSid)
      assert.ok(await f.fixture.authSession.findUnique({ where: { id: replacement } }))
      released.resolve()
      await rejection
      assert.equal(await f.run(1, 0, () => f.db.project.count({ where: { id: projects[1]!.id } })), 1)
    })
  })
})
