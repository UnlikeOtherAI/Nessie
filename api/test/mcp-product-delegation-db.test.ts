import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'
import { UoaOrgRequestRejectedError, type UoaDeepTestComplianceClient } from '@nessie/runtime'
import Fastify from 'fastify'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { consumeProductRequest } from '../src/services/product-delegation/receipts.js'
import { createProductDelegationService } from '../src/services/product-delegation/service.js'
import type { UoaRequestAuthorization } from '../src/services/uoa-request-authorization.js'
import { inWorld, type World } from './support/deeptest-review-world.js'
import {
  AUDIENCE, keyServer, proofsFor, registry, rpc, UOA_ISSUER, type Person, type Tampering,
} from './support/product-delegation.js'

// Team names are asked of UnlikeOtherAI, which does not answer here.
process.env.UOA_BASE_URL = UOA_ISSUER

type Answer = Record<string, unknown> & { code?: string; error?: unknown }

/** The real gate and the real endpoint over a real database; only UnlikeOtherAI and DeepTest are stand-ins. */
const deepTestCalls = async (w: World, prisma: PrismaClient) => {
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: w.actor.tenant.organizationId } })
  const team = await prisma.team.update({ where: { id: w.actor.tenant.teamId as string },
    data: { externalOrgId: organization.externalOrgId } })
  const person: Person = { subject: w.user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 1 }
  const state = {
    authority: { status: 'allowed', role: 'member', teamRoles: { [person.teamId]: 'member' },
      externalTeamIds: [person.teamId] } as UoaRequestAuthorization,
    identity: 'verified' as 'none' | 'refused' | 'verified',
  }
  const identityAnswer = () => {
    if (state.identity === 'refused') throw new UoaOrgRequestRejectedError('[uoa] refused (401)', 401)
    return { state: state.identity }
  }
  const compliance = {
    getKycStatus: async () => ({ self: identityAnswer(), users: [] }),
    getOrgContract: async () => ({ viewer_kyc: identityAnswer(), agreement: { state: 'signed' } }),
  } as unknown as UoaDeepTestComplianceClient
  const authorizeUoa = async () => state.authority
  const config = { mode: 'selfHosted', api: { publicUrl: AUDIENCE, mcpAliasOrigins: [], rateLimit: {} } }
  const app = Fastify()
  registerGlobalAuthHook(app, {
    authenticateRequest: (async () => null) as never, config: config as never, prisma, rateLimiter: {} as never,
    productDelegation: createProductDelegationService(prisma, {
      authorize: authorizeUoa, fetchKeys: keyServer().fetchKeys, registry, uoaIssuer: UOA_ISSUER }),
  })
  registerMcpEndpointRoutes(app, {
    ...createRequestHelpers(prisma, undefined, compliance), authorizeUoa, authSecret: 'synthetic-auth-secret', config,
    deepTestClient: w.deps.deepTestClient, encryptionKeyRing: w.deps.encryptionKeyRing,
    personDisplays: w.deps.personDisplays, prisma, uoaDeepTestCompliance: compliance,
  } as unknown as RouteDeps)
  // The transport owns the raw response, so it needs a real socket.
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const post = async (headers: Record<string, string>, body: unknown) => {
    const response = await fetch(`${origin}/mcp`, { method: 'POST', body: JSON.stringify(body),
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', connection: 'close',
        ...headers } })
    return { status: response.status, text: await response.text() }
  }
  const call = async (name: string, args: Record<string, unknown> = {}, change: Tampering = {}): Promise<Answer> => {
    const request = { name, arguments: args }
    const { status, text } = await post(await proofsFor(person, request, change), rpc(request))
    if (status !== 200) return { status, ...JSON.parse(text).error }
    const data = text.split('\n').find((line) => line.startsWith('data: '))!.slice(6)
    return JSON.parse(JSON.parse(data).result.content[0].text)
  }
  return { app, call, organization, person, state, team }
}

const linked = (name: string, run: (w: World, d: Awaited<ReturnType<typeof deepTestCalls>>, prisma: PrismaClient) => Promise<void>) =>
  inWorld(name, async (w, prisma) => {
    const d = await deepTestCalls(w, prisma)
    // An ordinary member of the team, so that nothing is open to them as an administrator.
    await prisma.organizationMember.updateMany({ where: { userId: w.user.id }, data: { role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: d.team.id, userId: w.user.id } })
    await prisma.projectMember.create({ data: { projectId: w.project.id, userId: w.user.id } })
    try {
      await run(w, d, prisma)
    } finally {
      await d.app.close()
    }
  })

linked('DeepTest reads boards and makes a ticket as the person, and the audit log names DeepTest', async (w, d, prisma) => {
  const projectId = w.project.id
  const teams = await d.call('nessie_team_list')
  assert.deepEqual((teams.teams as { id: string }[]).map(({ id }) => id), [d.person.teamId], 'the one team of the pass')
  const { boards } = await d.call('nessie_board_list', { projectId }) as unknown as { boards: { id: string }[] }
  assert.deepEqual(boards.map(({ id }) => id), [w.board.id])
  assert.equal(await prisma.auditLog.count({ where: { organizationId: d.organization.id, action: 'product.tool_called' } }), 0,
    'reading is not a change')

  const made = await d.call('nessie_task_create', { teamId: d.person.teamId, projectId, boardId: w.board.id,
    title: 'Únik přihlašovacích údajů', detail: 'Nález z DeepTestu.' })
  const task = made.task as { id: string }
  assert.ok(task?.id, JSON.stringify(made))
  const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id } })
  assert.deepEqual([row.projectId, row.createdByUserId], [projectId, w.user.id])
  const [entry, ...others] = await prisma.auditLog.findMany({
    where: { organizationId: d.organization.id, action: 'product.tool_called' } })
  assert.equal(others.length, 0)
  assert.deepEqual([entry!.actorId, entry!.outcome, entry!.resourceId], [w.user.id, 'success', 'nessie_task_create'])
  assert.deepEqual(entry!.metadata, { projectId, ticketIds: [task.id], product: 'deeptest', via: 'product_delegation' })

  const read = await d.call('nessie_task_get', { taskId: task.id })
  assert.match(JSON.stringify(read), /Únik přihlašovacích údajů/)
  const found = await d.call('nessie_task_search', { projectId, text: 'přihlašovacích' })
  assert.match(JSON.stringify(found), new RegExp(task.id))
})

linked('the call stays inside the team of the pass and the projects of the person', async (w, d, prisma) => {
  const elsewhere = await prisma.project.create({ data: { name: 'Next door', organizationId: d.organization.id, channelRoot: true } })
  const sibling = await prisma.team.create({ data: { name: 'Sibling', projectId: elsewhere.id,
    externalOrgId: d.organization.externalOrgId, externalTeamId: 'sibling-team' } })
  await prisma.teamMember.create({ data: { teamId: sibling.id, userId: w.user.id } })
  const theirs = await prisma.project.create({ data: { name: 'Theirs', organizationId: d.organization.id, teamId: sibling.id } })
  await prisma.projectMember.create({ data: { projectId: theirs.id, userId: w.user.id } })
  const closed = await prisma.project.create({ data: { name: 'Closed', organizationId: d.organization.id, teamId: d.team.id } })

  assert.equal((await d.call('nessie_board_list', { projectId: theirs.id, teamId: 'sibling-team' })).code, 'TEAM_NOT_CONNECTED')
  for (const projectId of [theirs.id, closed.id]) {
    assert.ok((await d.call('nessie_board_list', { projectId })).error, 'another team’s or a closed project')
    assert.ok((await d.call('nessie_task_create', { projectId, title: 'Not here' })).error)
  }
  assert.equal(await prisma.task.count({ where: { organizationId: d.organization.id } }), 0)
  const refused = await prisma.auditLog.findMany({ where: { organizationId: d.organization.id, action: 'product.tool_called' } })
  assert.deepEqual(refused.map(({ outcome }) => outcome), ['denied', 'denied'])
  assert.ok(refused.every(({ metadata }) => (metadata as { product: string }).product === 'deeptest'))
})

linked('a removed person changes nothing, and no account or team is made for a stranger', async (w, d, prisma) => {
  d.state.authority = { status: 'forbidden' }
  const removed = await d.call('nessie_task_create', { projectId: w.project.id, title: 'Too late' })
  assert.deepEqual([removed.status, removed.code], [403, 'PRODUCT_TEAM_ACCESS_DENIED'])
  const before = await Promise.all([prisma.user.count({ where: { uoaSub: 'nobody-here' } }),
    prisma.team.count({ where: { externalTeamId: 'no-such-team' } })])
  d.person.teamId = 'no-such-team'
  assert.equal((await d.call('nessie_team_list')).code, 'PRODUCT_TEAM_UNKNOWN')
  d.person.subject = 'nobody-here'
  assert.equal((await d.call('nessie_team_list')).code, 'PRODUCT_PERSON_UNKNOWN')
  assert.deepEqual(before, [0, 0])
  assert.deepEqual(await Promise.all([prisma.user.count({ where: { uoaSub: 'nobody-here' } }),
    prisma.team.count({ where: { externalTeamId: 'no-such-team' } })]), [0, 0])
  assert.equal(await prisma.task.count({ where: { organizationId: d.organization.id } }), 0)
})

linked('a security project opens to DeepTest only for a member whose identity is confirmed', async (w, d, prisma) => {
  await w.start()
  const projectId = w.project.id
  await prisma.project.update({ where: { id: projectId }, data: { isSecurityProject: true } })
  const list = async () => {
    const answer = await d.call('nessie_code_review_project_list')
    return { ids: (answer.security as { id: string }[]).map(({ id }) => id), locked: answer.locked,
      unavailable: (answer.securityUnavailable as { code?: string } | undefined)?.code }
  }
  const attempts = async () => {
    const answers = [
      await d.call('nessie_code_review_finding_get', { projectId, findingId: 'a' }),
      await d.call('nessie_code_review_findings_import', { projectId, findingIds: ['a'], groupBy: 'none' }),
      await d.call('nessie_board_list', { projectId }),
      await d.call('nessie_task_create', { projectId, title: 'Past the check' }),
    ]
    assert.ok(answers.every(({ error }) => error !== undefined), JSON.stringify(answers))
    assert.equal((await w.tasks()).length, 0)
    return answers.map(({ code }) => code)
  }

  d.state.identity = 'none'
  assert.deepEqual((await list()).ids, [])
  assert.equal((await list()).locked, true, 'they are told to confirm who they are')
  await attempts()
  d.state.identity = 'refused'
  assert.deepEqual(await list(), { ids: [], locked: undefined, unavailable: 'SECURITY_IDENTITY_UNCONFIRMED' })
  assert.equal((await attempts())[0], 'SECURITY_IDENTITY_UNCONFIRMED')

  d.state.identity = 'verified'
  assert.deepEqual((await list()).ids, [projectId])
  const made = await d.call('nessie_code_review_findings_import', { projectId, findingIds: ['a'], groupBy: 'none', boardId: w.board.id })
  const [ticket, ...more] = made.tickets as { taskId: string }[]
  assert.deepEqual([made.made, more.length], [1, 0])
  const again = await d.call('nessie_code_review_findings_import', { projectId, findingIds: ['a'], groupBy: 'none', boardId: w.board.id })
  assert.equal(again.made, 0, 'a finding never gets a second ticket')
  const read = await d.call('nessie_code_review_finding_get', { projectId, findingId: 'a' })
  assert.equal((read.finding as { ticket: { id: string } }).ticket.id, ticket!.taskId)
  const [last] = await prisma.auditLog.findMany({ take: 1, orderBy: { createdAt: 'asc' }, where: {
    organizationId: d.organization.id, action: 'product.tool_called', outcome: 'success' } })
  assert.deepEqual((last!.metadata as { ticketIds: string[] }).ticketIds, [ticket!.taskId])

  await prisma.projectMember.deleteMany({ where: { projectId, userId: w.user.id } })
  assert.deepEqual((await list()).ids, [], 'a verified colleague who is not on the project hears nothing of it')
  assert.equal((await d.call('nessie_code_review_finding_get', { projectId, findingId: 'a' })).code, 'SECURITY_PROJECT_NOT_FOUND')
})

inWorld('replicas racing for one signed call let exactly one through, and old receipts go', async (_w, prisma) => {
  const product = `race-${process.pid}-${Date.now()}`
  const now = new Date()
  const take = (requestId: string, at = now) =>
    consumeProductRequest(prisma, { now: at, product, requestId, usableUntil: new Date(at.getTime() + 120_000) })
  try {
    assert.deepEqual((await Promise.all(Array.from({ length: 8 }, () => take('one')))).filter(Boolean), [true])
    assert.equal(await take('two'), true)
    assert.equal(await take('one', new Date(now.getTime() + 150_000)), false, 'kept while the signature could still pass')
    assert.equal(await take('three', new Date(now.getTime() + 600_000)), true)
    const kept = await prisma.productDelegationReceipt.findMany({ where: { product } })
    assert.equal(kept.length, 1)
    assert.ok(!JSON.stringify(kept).includes('three'), 'only a hash of the request id is stored')
  } finally {
    await prisma.productDelegationReceipt.deleteMany({ where: { product } })
  }
})
