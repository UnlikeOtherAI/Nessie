import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { beforeBoardLock } from '../../packages/team-admin/test/blocked-comment.js'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { checkTicketLiveVerification } from '@nessie/team-admin'
import { confirmRevisionContract, registerTicketLiveVerificationRoutes } from '../src/routes/ticket-live-verification.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('settings accept only the deployed API revision contract', async () => {
  const origin = 'https://api.example.test'
  await assert.rejects(() => confirmRevisionContract(origin, async () => new Response('web shell')))
  await assert.rejects(() => confirmRevisionContract(origin, async () => new Response('', { status: 503,
    headers: { 'x-nessie-source-revision': 'a'.repeat(40) } })))
  await confirmRevisionContract(origin, async url => {
    assert.equal(String(url), `${origin}/api/health`)
    return new Response('', { headers: { 'x-nessie-source-revision': 'a'.repeat(40) } })
  })
})

dbTest('project settings and deployed sandbox endpoint cannot nominate or mutate another team', async () => {
  const db = new PrismaClient()
  const app = Fastify()
  const org = await db.organization.create({ data: { name: 'Live verification settings' } })
  const user = await db.user.create({ data: { displayName: 'Tester' } })
  const challengeKeys: string[] = []
  const beforeRevision = process.env.NESSIE_SOURCE_REVISION
  const revision = '1'.repeat(40)
  process.env.NESSIE_SOURCE_REVISION = revision
  try {
    await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
    const home = async (name: string) => {
      const project = await db.project.create({ data: { organizationId: org.id, name } })
      const team = await db.team.create({ data: { projectId: project.id, name } })
      await db.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      await db.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
      const board = await db.board.create({ data: {
        projectId: project.id, organizationId: org.id, name: 'Scratch', position: 0,
      } })
      return { project, team, board }
    }
    const mine = await home('Delivery')
    const other = await home('Other team')
    app.addHook('onRequest', async request => {
      if (request.headers['x-fixture-session'] === 'yes') request.authenticatedWith = 'session'
    })
    const authority = createLocalHumanAuthorityFixture(db)
    const requireActorContext = authority.install(app, () => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
      tenant: { organizationId: org.id, teamId: mine.team.id },
      actionContext: { requestId: randomUUID() },
    }))
    // Deliberately admit the org owner at the project modifier door. The
    // selected team must still be enforced by the target and redemption queries.
    let expireTransaction = false
    let expiredAttempts = 0
    const routeDb = new Proxy(db, { get(client, property) {
      if (property === '$transaction' && expireTransaction) return async () => {
        expiredAttempts++
        throw Object.assign(new Error('Transaction expired'), { code: 'P2028' })
      }
      return Reflect.get(client, property)
    } })
    registerTicketLiveVerificationRoutes(app, {
      prisma: routeDb, requireActorContext, requireUserActor: () => true,
      requireProjectModifier: async () => true,
      taskVisibilityFor: async () => ({ teamId: mine.team.id, actorUserId: user.id, accessibleProjectIds: [mine.project.id] }),
      personDisplays: authority.personDisplays,
    } as unknown as RouteDeps, async url => {
      if (url === 'https://public.example.test') throw new Error('No revision header')
      return new URL(url)
    }, (prisma, input) => checkTicketLiveVerification(prisma, {
      ...input,
      transport: async () => new Response('The deployment is ready', { headers: { 'x-nessie-source-revision': revision } }),
    }))

    const url = `/api/v1/tasks/projects/${mine.project.id}/live-verification`
    const target = { url: 'https://live.example.test', forgejoRepository: 'https://forgejo.example.test/team/project',
      sandbox: { projectId: mine.project.id, boardId: mine.board.id } }
    const put = (target: unknown, headers = { 'x-fixture-session': 'yes' }) => app.inject({ method: 'PUT', url, headers, payload: { target } })
    assert.equal((await put(target, { 'x-fixture-session': 'no' })).statusCode, 403)
    assert.equal((await put({ url: 'https://public.example.test' })).statusCode, 400)
    await db.teamMember.update({ where: { teamId_userId: { teamId: mine.team.id, userId: user.id } }, data: { role: 'member' } })
    assert.equal((await put(target)).statusCode, 403)
    await db.teamMember.update({ where: { teamId_userId: { teamId: mine.team.id, userId: user.id } }, data: { role: 'admin' } })
    assert.equal((await put(target)).statusCode, 200)
    assert.equal((await put({ ...target, url: 'https://username:password@live.example.test' })).statusCode, 400)
    const wrong = { ...target, sandbox: { projectId: other.project.id, boardId: other.board.id } }
    assert.equal((await put(wrong)).statusCode, 400)
    assert.deepEqual((await app.inject({ method: 'GET', url })).json().data, { required: true, target, canManage: false })

    const ticket = await db.task.create({ data: { organizationId: org.id, projectId: mine.project.id,
      title: 'Acceptance', status: 'review' } })
    const foreignTicket = await db.task.create({ data: { organizationId: org.id, projectId: other.project.id,
      title: 'Foreign', status: 'review' } })
    const merge = { action: 'record_merge', pullRequestUrl: 'https://forgejo.example.test/team/project/pulls/34', mergedSha: revision }
    const record = (id: string, headers?: Record<string, string>) => app.inject({ method: 'PUT',
      url: `/api/v1/tasks/${id}/live-verification/authority`, headers, payload: merge,
    })
    assert.equal((await record(ticket.id)).statusCode, 403)
    assert.equal((await record(foreignTicket.id, { 'x-fixture-session': 'yes' })).statusCode, 404)
    assert.equal((await record(ticket.id, { 'x-fixture-session': 'yes' })).statusCode, 200)
    const proofPath = `/api/v1/tasks/${ticket.id}/live-verification`
    const receipt = (await app.inject({ method: 'GET', url: proofPath })).json().data.authority.merge
    assert.equal(receipt.recordedByUserId, user.id)
    assert.equal(receipt.mergedSha, revision)
    await assert.rejects(db.task.update({ where: { id: ticket.id }, data: { status: 'done' } }), /LIVE_VERIFICATION_REQUIRED/)
    const started = await db.task.create({ data: { organizationId: org.id, projectId: mine.project.id,
      title: 'Started by the signed-in person', status: 'review' } })
    const agent = await db.agent.create({ data: { name: 'Writer', organizationId: org.id, teamId: mine.team.id } })
    const channel = await db.channel.create({ data: { label: 'Delivery', organizationId: org.id,
      projectId: mine.project.id, teamId: mine.team.id, slug: randomUUID() } })
    const thread = await db.thread.create({ data: { channelId: channel.id } })
    await db.agentTicketWork.create({ data: { taskId: started.id, organizationId: org.id, projectId: mine.project.id,
      agentId: agent.id, threadId: thread.id, startedByUserId: user.id, status: 'active' } })
    assert.equal((await record(started.id, { 'x-fixture-session': 'yes' })).statusCode, 200)
    const observed = await db.taskEval.create({ data: { taskId: started.id, organizationId: org.id, title: 'Delivery options',
      sequence: 0, liveVerification: { method: 'observed_flow', mutates: false } } })
    const recheck = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/v1/tasks/${started.id}/live-verification/check`,
      headers: { 'x-fixture-session': 'yes' }, payload })
    const empty = await recheck({ observations: [] })
    assert.equal(empty.statusCode, 200, empty.body)
    assert.deepEqual(empty.json().data, { state: 'awaiting_verification' })
    const selfReviewed = await recheck({ expectedDeployedSha: revision,
      observations: [{ evalId: observed.id, outcome: 'passed', detail: 'Looked at the delivery options.' }] })
    assert.equal(selfReviewed.statusCode, 403, selfReviewed.body)

    const evalRow = await db.taskEval.create({ data: { taskId: ticket.id, organizationId: org.id,
      title: 'Scratch ticket', sequence: 0, liveVerification: { method: 'sandbox_ticket' } } })
    const current = await db.task.findUniqueOrThrow({ where: { id: ticket.id } })
    const project = await db.project.findUniqueOrThrow({ where: { id: mine.project.id } })
    const reserve = async (teamId: string) => {
      const key = randomBytes(32).toString('base64url')
      const scratchId = randomUUID()
      const keyHash = createHash('sha256').update(key).digest('hex')
      challengeKeys.push(keyHash)
      await db.liveVerificationChallenge.create({ data: {
        keyHash, taskId: ticket.id, evalId: evalRow.id,
        projectId: project.id, teamId, scratchId, expiresAt: new Date(Date.now() + 60_000), deployedSha: revision,
        targetRevision: project.liveVerificationTargetRevision, evalRevision: current.liveVerificationRevision,
      } })
      return { key, scratchId }
    }
    const fire = (key: string) => app.inject({
      method: 'POST', url: '/api/v1/tasks/live-verification/sandbox-ticket', headers: { authorization: `Bearer ${key}` },
    })
    const foreign = await reserve(other.team.id)
    assert.equal((await fire(foreign.key)).statusCode, 404)
    assert.equal(await db.task.count({ where: { id: foreign.scratchId } }), 0)
    const authorized = await reserve(mine.team.id)
    const results = await beforeBoardLock(db, mine.project.id, mine.board.id, 'verification',
      () => Promise.all([fire(authorized.key), fire(authorized.key)]))
    assert.deepEqual(results.map(response => response.statusCode), [204, 204])
    const scratch = await db.task.findUniqueOrThrow({ where: { id: authorized.scratchId } })
    assert.equal(scratch.boardId, mine.board.id)
    assert.ok(scratch.archivedAt)

    // Recheck with no tester or observations through the real route. Each check must mint its own key.
    const responses: number[] = []
    const automatic = () => checkTicketLiveVerification(db, {
      taskId: ticket.id,
      transport: async (endpoint, options) => {
        const headers = new Headers({ 'x-nessie-source-revision': revision })
        if (String(endpoint).endsWith('/api/health')) return new Response('healthy', { headers })
        const key = new Headers(options?.headers).get('authorization')!.slice('Bearer '.length)
        challengeKeys.push(createHash('sha256').update(key).digest('hex'))
        const response = responses.length ? await fire(key) : await db.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${ticket.id}::uuid FOR NO KEY UPDATE`
          return await fire(key)
        }, { timeout: 15_000 })
        responses.push(response.statusCode)
        if (response.headers['x-nessie-sandbox']) headers.set('x-nessie-sandbox', String(response.headers['x-nessie-sandbox']))
        return new Response(null, { status: response.statusCode, headers })
      },
    })
    const comments = () => db.taskComment.count({ where: { taskId: ticket.id } })
    const before = await comments()
    assert.equal(await automatic(), 'awaiting_verification')
    assert.equal(await comments(), before)
    assert.equal((await db.task.findUniqueOrThrow({ where: { id: ticket.id } })).status, 'review')
    await assert.rejects(db.task.update({ where: { id: ticket.id }, data: { status: 'done' } }), /LIVE_VERIFICATION_REQUIRED/)
    expireTransaction = true
    try {
      assert.equal(await automatic(), 'awaiting_verification')
      assert.equal(expiredAttempts, 4)
      assert.equal(await comments(), before)
      assert.equal((await db.task.findUniqueOrThrow({ where: { id: ticket.id } })).status, 'review')
    } finally {
      expireTransaction = false
    }
    assert.equal(await automatic(), 'verified')
    assert.deepEqual(responses, [423, 423, 204])

    await db.task.update({ where: { id: ticket.id }, data: { status: 'in_progress', liveVerification: {
      state: 'failed', projectId: project.id, mergeAttestationId: receipt.id, deployedSha: revision, mergedSha: revision,
      targetRevision: project.liveVerificationTargetRevision, evalRevision: current.liveVerificationRevision,
    } } })
    const retest = await reserve(mine.team.id)
    assert.equal((await fire(retest.key)).statusCode, 204, 'a failed sandbox attempt is retryable in In progress')

    await db.task.update({ where: { id: ticket.id }, data: { liveVerification: {
      state: 'verified', projectId: project.id, workId: randomUUID(), deployedSha: revision, mergedSha: revision,
      targetRevision: project.liveVerificationTargetRevision, evalRevision: current.liveVerificationRevision,
    } } })
    await db.board.update({ where: { id: mine.board.id }, data: { archivedAt: new Date() } })
    await assert.rejects(db.task.update({ where: { id: ticket.id }, data: { status: 'done' } }), /LIVE_VERIFICATION_REQUIRED/)
    assert.equal((await put(null)).statusCode, 200)
    assert.deepEqual((await app.inject({ method: 'GET', url })).json().data, { required: true, target: null, canManage: false })
    assert.equal((await app.inject({ method: 'GET', url: `/api/v1/tasks/${ticket.id}/live-verification` })).json().data.state, 'target_required')
    await assert.rejects(
      db.task.update({ where: { id: ticket.id }, data: { status: 'done' } }),
      /LIVE_VERIFICATION_REQUIRED/,
    )
  } finally {
    if (beforeRevision === undefined) delete process.env.NESSIE_SOURCE_REVISION
    else process.env.NESSIE_SOURCE_REVISION = beforeRevision
    await app.close()
    await db.liveVerificationChallenge.deleteMany({ where: { keyHash: { in: challengeKeys } } })
    await db.organization.delete({ where: { id: org.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.$disconnect()
  }
})
