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
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { revokeResourceShare } from '@nessie/team-admin'
import {
  cleanupResourceShare,
  loadResourceShareActors,
  resourceShareDependencies,
  seedResourceShare,
} from '../../packages/team-admin/test/resource-shares-db-fixture.js'
import { registerBoardSharingRoutes } from '../src/routes/board-sharing.js'
import { registerSharedBoardRoutes } from '../src/routes/shared-boards.js'
import type { RouteDeps } from '../src/routes/types.js'

const memberDecision = async (scope: HumanAuthorityScope): Promise<HumanAuthorityDecision> => ({
  status: 'allowed',
  recheckBy: null,
  entitlements: {
    kind: 'uoa',
    userId: scope.userId,
    organizationId: scope.organizationId,
    organizationRole: 'member',
    teamIds: [scope.teamId],
    teamRoles: { [scope.teamId]: 'member' },
  },
})

const asTeamMember = async (actor: AuthorizedActionContext, teamId: string) => {
  const admitted = await prepareActorHumanAuthority(
    Object.assign(memberDecision, {
      prepare: async (scope: HumanAuthorityScope) => ({
        decision: await memberDecision(scope),
        receipt: {} as HumanAuthorityReceipt,
      }),
      consume: (_db: unknown, scope: HumanAuthorityScope) => memberDecision(scope),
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
    registerBoardSharingRoutes(app, deps, async () => ({
      entries: destinationMembership ? [entry] : [],
      pendingInvites: [],
    }))
    registerSharedBoardRoutes(app, deps)
    const settings = `/api/projects/${s.sourceProjectId}/boards/${s.boardId}/sharing`
    const setAccess = (access: string | null, previousAccess: string | null, teamId = target.teamId) =>
      app.inject({
        method: 'PUT',
        url: settings,
        payload: { organizationId: entry.organizationId, teamId, access, previousAccess },
      })
    assert.equal((await setAccess('write', null)).statusCode, 403)
    assert.equal((await setAccess('read', null, 'not-a-membership')).statusCode, 403)
    const granted = await setAccess('read', null)
    assert.equal(granted.statusCode, 200, granted.body)
    actor = recipient
    const list = () => app.inject({ url: '/api/shared-boards' })
    const [board] = (await list()).json().data
    await assert.rejects(
      revokeResourceShare(
        prisma,
        { shareId: board.id, expectedRevision: 1, actor },
        resourceShareDependencies(),
      ),
      { code: 'not_found' },
    )
    const url = `/api/shared-boards/${board.id}`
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
    const created = await write(ticket)
    assert.equal(created.statusCode, 200, created.body)
    const opened = await app.inject({ url })
    assert.equal(opened.statusCode, 200, opened.body)
    const [card] = opened.json().data.tasks
    assert.equal(card.id, created.json().data.id)
    const edit = {
      ...ticket,
      columnId: next.id,
      title: 'Approved',
      ticket: { id: card.id, updatedAt: card.updatedAt },
    }
    assert.equal((await write(edit)).statusCode, 200)
    assert.equal((await write(edit)).statusCode, 409)
    const stored = await prisma.task.findUniqueOrThrow({ where: { id: card.id } })
    assert.equal(stored.title, 'Approved')
    assert.equal(stored.status, 'in_progress')
    assert.equal(stored.boardId, s.boardId)
    actor = source
    assert.equal((await setAccess('read', 'write')).statusCode, 200)
    actor = recipient
    assert.equal((await write(ticket)).statusCode, 403)
    actor = source
    destinationMembership = false
    assert.equal((await setAccess('write', 'read')).statusCode, 403)
    assert.equal((await setAccess(null, 'read')).statusCode, 200)
    actor = recipient
    assert.deepEqual((await list()).json().data, [])
    assert.equal((await app.inject({ url })).statusCode, 404)
    assert.equal((await write(ticket)).statusCode, 404)
  },
)
