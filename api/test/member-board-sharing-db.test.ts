import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import {
  prepareActorHumanAuthority,
  type HumanAuthorityDecision,
  type HumanAuthorityReceipt,
  type HumanAuthorityScope,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext, type ProjectRecord } from '@nessie/schemas'
import { beforeBoardLock, duringMove } from '../../packages/team-admin/test/blocked-comment.js'
import { revokeResourceShare, updateBoard } from '@nessie/team-admin'
import {
  cleanupResourceShare,
  loadResourceShareActors,
  resourceShareDependencies,
  seedResourceShare,
} from '../../packages/team-admin/test/resource-shares-db-fixture.js'
import { registerBoardSharingRoutes } from '../src/routes/board-sharing.js'
import { registerSharedBoardRoutes } from '../src/routes/shared-boards.js'
import { sharedProjectTeam, withProjectSharedTeams } from '../src/services/project-shared-teams.js'
import type { RouteDeps } from '../src/routes/types.js'

const memberDecision = async (scope: HumanAuthorityScope, role = 'member'): Promise<HumanAuthorityDecision> => ({
  status: 'allowed',
  recheckBy: null,
  entitlements: {
    kind: 'uoa',
    userId: scope.userId,
    organizationId: scope.organizationId,
    organizationRole: 'member',
    teamIds: [scope.teamId],
    teamRoles: { [scope.uoaIdentity?.teamId ?? scope.teamId]: role },
  },
})

const asTeamMember = async (actor: AuthorizedActionContext, teamId: string, role = 'member') => {
  const admitted = await prepareActorHumanAuthority(
    Object.assign((scope: HumanAuthorityScope) => memberDecision(scope, role), {
      prepare: async (scope: HumanAuthorityScope) => ({
        decision: await memberDecision(scope, role),
        receipt: {} as HumanAuthorityReceipt,
      }),
      consume: (_db: unknown, scope: HumanAuthorityScope) => memberDecision(scope, role),
    }),
    AuthorizedActionContextSchema.parse({ ...actor, tenant: { ...actor.tenant, teamId } }),
  )
  assert.ok(admitted.actorContext)
  return admitted.actorContext
}

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest(
  'members share a live board across organisations, change its mode and revoke it from the source',
  async (t) => {
    const prisma = new PrismaClient()
    const s = await seedResourceShare(prisma)
    const app = Fastify()
    t.after(async () => {
      await app.close()
      await cleanupResourceShare(prisma, s)
      await prisma.$disconnect()
    })
    const actors = await loadResourceShareActors(prisma, s)
    const source = await asTeamMember(actors.source, s.sourceTeamId)
    const recipient = await asTeamMember(actors.recipient, s.recipientTeamId)
    await prisma.project.update({ where: { id: s.sourceProjectId }, data: { visibility: 'public' } })
    const column = await prisma.boardColumn.create({
      data: {
        boardId: s.boardId,
        organizationId: s.sourceOrganizationId,
        name: 'To do',
        category: 'todo',
        position: 0,
      },
    })
    const next = await prisma.boardColumn.create({
      data: {
        boardId: s.boardId,
        organizationId: s.sourceOrganizationId,
        name: 'Doing',
        category: 'in_progress',
        position: 1,
      },
    })
    let actor = source
    const deps = {
      prisma,
      requireActorContext: () => actor,
      requireUserActor: () => true,
      realtimeHub: { publishWs: async () => {} },
    } as unknown as RouteDeps
    const target = recipient.actionContext.uoaIdentity!
    const entry = { organizationId: target.organizationId, teamId: target.teamId, label: 'Other team' }
    let destinationMembership = true
    let destinationGuest = false
    registerBoardSharingRoutes(app, deps, async () => ({
      entries: destinationMembership ? [{ ...entry, ...(destinationGuest ? { standing: 'guest' as const } : {}) }] : [],
      pendingInvites: [],
    }))
    registerSharedBoardRoutes(app, deps)
    const settings = `/api/v1/tasks/projects/${s.sourceProjectId}/boards/${s.boardId}/sharing`
    const setAccess = (access: string | null, previousAccess: string | null, teamId = target.teamId) =>
      app.inject({
        method: 'PUT',
        url: settings,
        payload: { organizationId: entry.organizationId, teamId, access, previousAccess },
      })
    for (const mode of ['comment', 'contribute', 'write']) {
      assert.equal((await setAccess(mode, null)).statusCode, 403)
    }
    assert.equal((await setAccess('read', null, 'not-a-membership')).statusCode, 403)
    destinationGuest = true
    assert.deepEqual((await app.inject({ url: settings })).json().data.teams, [])
    assert.equal((await setAccess('read', null)).statusCode, 403)
    destinationGuest = false
    const granted = await setAccess('read', null)
    assert.equal(granted.statusCode, 200, granted.body)
    // The project now carries the other team's id and picture, and only for its own team's members.
    const sharedTeams = async (teamId = s.sourceTeamId, userId = s.sourceUserId) =>
      (await withProjectSharedTeams(prisma, { teamId, userId }, [{ id: s.sourceProjectId } as ProjectRecord]))[0]!.sharedTeams
    assert.deepEqual(await sharedTeams(), [sharedProjectTeam(target.teamId)])
    assert.deepEqual(await sharedTeams(s.recipientTeamId), [])
    actor = await asTeamMember(actors.source, s.sourceTeamId, 'guest')
    assert.equal((await app.inject({ url: settings })).statusCode, 403)
    assert.equal((await setAccess(null, 'read')).statusCode, 403)
    actor = await asTeamMember(actors.recipient, s.recipientTeamId, 'guest')
    assert.equal((await app.inject({ url: '/api/v1/tasks/shared-boards' })).statusCode, 403)
    actor = recipient
    const list = async () => {
      const response = await app.inject({ url: '/api/v1/tasks/shared-boards' })
      assert.equal(response.statusCode, 200, response.body)
      return response
    }
    const [board] = (await list()).json().data
    assert.deepEqual(board.sourceTeam, sharedProjectTeam(source.actionContext.uoaIdentity!.teamId))
    await assert.rejects(
      revokeResourceShare(
        prisma,
        { shareId: board.id, expectedRevision: 1, actor },
        resourceShareDependencies(),
      ),
      { code: 'not_found' },
    )
    const url = `/api/v1/tasks/shared-boards/${board.id}`
    const ticket = {
      title: 'Launch checklist',
      detail: 'Check the copy',
      priority: 'medium',
      columnId: column.id,
    }
    const write = (payload: object) => app.inject({ method: 'POST', url, payload })
    assert.equal((await write(ticket)).statusCode, 403)
    assert.equal((await setAccess('write', 'read')).statusCode, 404)
    actor = source
    await prisma.projectMember.create({ data: { projectId: s.sourceProjectId, userId: s.sourceUserId } })
    assert.equal((await setAccess('write', 'read')).statusCode, 200)
    actor = recipient
    assert.equal((await setAccess('read', 'write')).statusCode, 404)
    const competing = <T>(blocker: 'sharing' | 'writer' | 'verification', start: () => Promise<T>) =>
      beforeBoardLock(prisma, s.sourceProjectId, s.boardId, blocker, start)
    const created = await competing('sharing', async () => write(ticket))
    assert.equal(created.statusCode, 200, created.body)
    const opened = await app.inject({ url })
    assert.equal(opened.statusCode, 200, opened.body)
    const [card] = opened.json().data.tasks
    assert.equal(card.id, created.json().data.id)
    assert.match(card.key, /^[A-Z][A-Z0-9]+-\d+$/)
    const edit = {
      ...ticket,
      columnId: next.id,
      title: 'Approved',
      ticket: { id: card.id, updatedAt: card.updatedAt },
    }
    assert.equal((await competing('sharing', async () => write(edit))).statusCode, 200)
    assert.equal((await write(edit)).statusCode, 409)
    const stored = await prisma.task.findUniqueOrThrow({ where: { id: card.id } })
    assert.equal(stored.title, 'Approved')
    assert.equal(stored.status, 'in_progress')
    assert.equal(stored.boardId, s.boardId)
    actor = source
    const contribute = await competing('verification', async () => setAccess('contribute', 'write'))
    assert.equal(contribute.statusCode, 200)
    actor = recipient
    const own = await write({ ...ticket, title: 'Receiving team ticket' })
    assert.equal(own.statusCode, 200, own.body)
    const ownId = own.json().data.id
    const getOwn = async () => (await app.inject({ url })).json().data.tasks
      .find((item: { id: string }) => item.id === ownId)
    const editOwn = async () => write({ ...ticket, ticket: { id: ownId, updatedAt: (await getOwn()).updatedAt } })
    const comments = `${url}/tickets/${ownId}/comments`
    const comment = () => app.inject({ method: 'POST', url: comments, payload: { body: 'Handoff note' } })
    assert.equal((await getOwn()).viewerCanEdit, true)
    assert.equal((await duringMove(prisma, ownId, s.sourceProjectId, editOwn)).statusCode, 200)
    const unrelated = { ...edit, ticket: { id: card.id, updatedAt: stored.updatedAt.toISOString() } }
    assert.equal((await write(unrelated)).statusCode, 409)
    for (const assigneeUserId of [s.sourceUserId, null]) {
      await prisma.task.update({ where: { id: ownId }, data: { assigneeUserId } })
      assert.equal((await getOwn()).viewerCanEdit, false)
      assert.equal((await editOwn()).statusCode, 409)
      assert.equal((await comment()).statusCode, 200)
    }
    actor = source
    for (const blocker of ['writer', 'verification'] as const) {
      const renamed = await competing(blocker, () => updateBoard(prisma, s.sourceProjectId, s.boardId,
        { name: 'Launch board ' + blocker }))
      assert.ok(!('error' in renamed))
    }
    const changed = await competing('writer', async () => setAccess('comment', 'contribute'))
    assert.equal(changed.statusCode, 200)
    actor = recipient
    assert.equal((await write(ticket)).statusCode, 403)
    assert.equal((await editOwn()).statusCode, 403)
    const concurrent = await duringMove(prisma, ownId, s.sourceProjectId, async () => comment())
    assert.equal(concurrent.statusCode, 200, concurrent.body)
    const read = await duringMove(prisma, ownId, s.sourceProjectId, async () => app.inject({ url: comments }))
    assert.equal(read.statusCode, 200, read.body)
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${ownId}::uuid FOR SHARE`
      assert.equal((await app.inject({ url: comments })).statusCode, 200, 'readers can overlap')
    })
    assert.equal((await competing('writer', async () => app.inject({ url: comments }))).statusCode, 200)
    assert.equal((await competing('sharing', async () => comment())).statusCode, 200)
    const discussion = (await app.inject({ url: comments })).json().data
    assert.equal(discussion.total, 4)
    assert.equal(discussion.comments[0].body, 'Handoff note')
    const outside = await prisma.task.create({
      data: { organizationId: s.recipientOrganizationId, teamId: s.recipientTeamId },
    })
    const outsideUrl = `${url}/tickets/${outside.id}/comments`
    assert.equal((await app.inject({ url: outsideUrl })).statusCode, 404)
    assert.equal((await app.inject({ method: 'POST', url: outsideUrl, payload: { body: 'Hello' } })).statusCode, 404)
    const downgraded = await duringMove(prisma, ownId, s.sourceProjectId, async () => comment(), async () => {
      actor = source
      assert.equal((await setAccess('read', 'comment')).statusCode, 200)
      actor = recipient
    })
    assert.equal(downgraded.statusCode, 403)
    assert.equal((await app.inject({ url: comments })).json().data.total, discussion.total)
    assert.equal((await comment()).statusCode, 403)
    assert.equal((await app.inject({ url: comments })).statusCode, 200)
    assert.equal((await write(ticket)).statusCode, 403)
    actor = source
    destinationMembership = false
    assert.equal((await setAccess('write', 'read')).statusCode, 403)
    assert.equal((await setAccess(null, 'read')).statusCode, 200)
    actor = recipient
    assert.equal((await comment()).statusCode, 404)
    assert.equal((await app.inject({ url: comments })).statusCode, 404)
    assert.deepEqual((await list()).json().data, [])
    assert.deepEqual(await sharedTeams(), [])
    assert.equal((await app.inject({ url })).statusCode, 404)
    assert.equal((await write(ticket)).statusCode, 404)
  },
)
