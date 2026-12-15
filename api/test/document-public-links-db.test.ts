import assert from 'node:assert/strict'
import AdmZip from 'adm-zip'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { loadConfig } from '@nessie/config'
import { applyTransferMove, loadTransferSpaceScope } from '@nessie/knowledge'
import { createFileService, type Storage } from '@nessie/runtime'
import {
  DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS as management, DOCUMENT_PUBLIC_LINK_PATHS as publicPaths,
  DOCUMENT_PUBLIC_LINKS_SETTING_KEY, type AuthorizedActionContext, type DocumentPublicLink,
} from '@nessie/schemas'
import { createDocumentPublicLink, documentPublicAdminOrigin, emailDocumentLinks } from '@nessie/team-admin/document-public-links'
import type { KnowledgePageKind, Prisma } from '@prisma/client'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { documentSharingTools } from '../src/mcp/tools/document-sharing.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerKnowledgePublicLinkRoutes } from '../src/routes/knowledge-public-links.js'
import { registerScopedSettingsRoutes } from '../src/routes/scoped-settings.js'
import { registerSharedDocumentRoutes } from '../src/routes/shared-documents.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { withUoaEnv } from './uoa-auth.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const origin = 'http://localhost:5643'
const adminHost = () => new URL(documentPublicAdminOrigin()!).host
const viewPath = (token: string, host = adminHost()) => publicPaths.api(token, host)
const makeFixture = async (t: TestContext) => {
  const prisma = getPrismaClient()
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  const adminId = randomUUID()
  const memberId = randomUUID()
  const userIds = [ownerId, adminId, memberId]
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await disconnectPrismaClient()
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Fixture organisation' } })
  await prisma.user.createMany({ data: userIds.map(id => ({ id, email: id + '@example.test', displayName: id })) })
  await prisma.organizationMember.createMany({ data: [
    { organizationId, userId: ownerId, role: 'member' },
    { organizationId, userId: adminId, role: 'owner' },
    { organizationId, userId: memberId, role: 'member' },
  ] })
  const project = await prisma.project.create({ data: { organizationId, name: 'Team project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
  const siblingProject = await prisma.project.create({ data: { organizationId, name: 'Sibling project' } })
  const sibling = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'Sibling' } })
  await prisma.teamMember.createMany({ data: userIds.flatMap(userId => [{ teamId: team.id, userId }, { teamId: sibling.id, userId }]) })
  await seedDefaultPolicies(prisma, organizationId, adminId)
  const space = await prisma.knowledgeSpace.create({
    data: { organizationId, projectId: project.id, name: 'My Documents', metadata: { personal: true },
      visibility: 'private', createdBy: ownerId, userId: ownerId },
  })
  const otherSpace = await prisma.knowledgeSpace.create({
    data: { organizationId, projectId: project.id, name: 'Project Documents',
      visibility: 'organization', createdBy: ownerId },
  })
  const siblingSpace = await prisma.knowledgeSpace.create({
    data: { organizationId, projectId: siblingProject.id, name: 'Sibling Documents',
      visibility: 'organization', createdBy: ownerId },
  })
  const makePage = (data: Partial<Prisma.KnowledgePageUncheckedCreateInput> = {}) => prisma.knowledgePage.create({
    data: { organizationId, projectId: project.id, spaceId: space.id, visibility: 'private',
      title: 'Shared document', createdBy: ownerId, ...data },
  })
  const makeVersion = (pageId: string, body: string | null, versionNumber = 1, attachmentId?: string) =>
    prisma.knowledgePageVersion.create({ data: { pageId, versionNumber, body, authorType: 'user', authorId: ownerId,
      attachmentId: attachmentId ?? null } })

  const objects = new Map<string, Buffer>()
  const ranges: Array<{ start: number; end: number } | undefined> = []
  // The real FileService proves the storage range is forwarded with inclusive bounds.
  const storage = { getStream: async (key: string, range?: { start: number; end: number }) => {
    const bytes = objects.get(key)
    if (!bytes) return null
    ranges.push(range)
    return Readable.from([range ? bytes.subarray(range.start, range.end + 1) : bytes])
  } } as Storage
  const makeFile = async (mime: string, bytes: string, knowledgePageId?: string) => {
    const storageKey = randomUUID()
    objects.set(storageKey, Buffer.from(bytes))
    return prisma.attachment.create({ data: { organizationId, filename: 'fixture.bin', mime,
      kind: 'file', sizeBytes: BigInt(Buffer.byteLength(bytes)), storageKey, knowledgePageId: knowledgePageId ?? null } })
  }
  const context = (userId: string, teamId: string, actorType: 'user' | 'agent' = 'user') => ({
    actor: { actorId: userId, actorType, roles: [userId === adminId ? 'owner' : 'member'] },
    tenant: { organizationId, teamId, projectId: teamId === team.id ? project.id : siblingProject.id },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const deps = {
    prisma, fileService: createFileService({ prisma, storage, maxUploadBytes: 1000 }),
    requireActorContext(request: FastifyRequest, reply: FastifyReply) {
      const userId = request.headers['x-fixture-user']
      if (typeof userId !== 'string' || !userIds.includes(userId)) {
        reply.code(401).send()
        return null
      }
      return context(userId, request.headers['x-fixture-team'] === 'sibling' ? sibling.id : team.id,
        request.headers['x-fixture-agent'] ? 'agent' : 'user')
    },
    requireUserActor(actor: AuthorizedActionContext, reply: FastifyReply) {
      if (actor.actor.actorType === 'user') return true
      reply.code(403).send()
      return false
    },
    config: loadConfig(),
    rateLimiter: createRateLimiter(prisma),
    allowedCorsOrigins: new Set([origin]),
    parseHeaderValue: (value: string | undefined) => value,
  } as unknown as Parameters<typeof registerKnowledgePublicLinkRoutes>[1]
  registerKnowledgePublicLinkRoutes(app, deps)
  registerScopedSettingsRoutes(app, deps)
  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, userId = ownerId,
    options: { anotherTeam?: boolean; origin?: string; agent?: boolean } = {}) => app.inject({
    method, url, headers: { origin: options.origin ?? origin, 'x-fixture-user': userId,
      ...(options.anotherTeam ? { 'x-fixture-team': 'sibling' } : {}),
      ...(options.agent ? { 'x-fixture-agent': 'yes' } : {}),
    },
  })
  const policy = (scope: 'organization' | 'team' | 'user', value: string, locked = false, userId = adminId) =>
    app.inject({ method: 'PUT', url: '/api/v1/workflows/settings/scoped/' + DOCUMENT_PUBLIC_LINKS_SETTING_KEY,
      headers: { origin, 'x-fixture-user': userId },
      payload: { scope, value, locked, ...(scope === 'team' ? { teamId: team.id } : {}) } })
  return { prisma, app, deps, organizationId, teamId: team.id, siblingId: sibling.id, ownerId, memberId, adminId,
    otherSpace, siblingSpace, makePage, makeVersion, makeFile, ranges, objects, call, policy, context,
    owner: { organizationId, teamId: team.id, userId: ownerId, actorContext: context(ownerId, team.id) } }
}

const tokenOf = (response: { statusCode: number; body: string; json: <T>() => T }) => {
  assert.equal(response.statusCode, 200, response.body)
  return new URL(response.json<{ data: DocumentPublicLink }>().data.url).pathname.split('/').at(-1)!
}

dbTest('paired document sharing matches browser rights, team scope and policy locks', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  await f.makeVersion(page.id, '# Shared by a person')
  const path = management.page(page.id)
  const created = await f.call('POST', path)
  const token = tokenOf(created)
  const agentCredentialId = randomUUID()
  const mcp = async (name: 'get' | 'set', input: Record<string, unknown>, userId = f.adminId, teamId = f.teamId) => {
    const actorContext = f.context(userId, teamId)
    actorContext.actionContext.agentCredentialId = agentCredentialId
    return documentSharingTools().find(tool => tool.name === `nessie_doc_sharing_${name}`)!.run({
      actorContext, prisma: f.prisma, scopes: ['documents_read', 'documents_write'],
    } as McpToolContext, input) as Promise<Record<string, unknown>>
  }
  const target = { pageId: page.id }
  const readLink = { mode: 'link', ...target }
  const listLinks = { mode: 'list' }
  const revoke = { action: 'revoke', ...target }
  assert.deepEqual(await mcp('get', readLink, f.ownerId), (await f.call('GET', path)).json().data)
  assert.equal((await mcp('get', readLink, f.adminId, f.siblingId)).code, 'DOCUMENT_PUBLIC_LINK_NOT_FOUND')
  assert.equal((await mcp('get', readLink, f.memberId)).code, 'DOCUMENT_PUBLIC_LINK_FORBIDDEN')
  await f.prisma.knowledgePageShare.create({ data: {
    organizationId: f.organizationId, pageId: page.id, spaceId: page.spaceId,
    granteeUserId: f.memberId, grantedByUserId: f.ownerId, access: 'view',
  } })
  assert.deepEqual(await mcp('get', readLink, f.memberId), {
    link: created.json().data, canManage: false, blockedBy: null,
  })
  assert.equal((await mcp('get', listLinks, f.memberId)).code, 'DOCUMENT_PUBLIC_LINK_FORBIDDEN')
  assert.deepEqual(await mcp('get', listLinks, f.adminId, f.siblingId), { links: [] })
  const listed = await mcp('get', listLinks)
  assert.deepEqual(listed, { links: (await f.call('GET', management.list, f.adminId)).json().data })
  assert.ok(!JSON.stringify(listed).includes(token))
  assert.equal((await mcp('set', revoke, f.memberId)).code, 'DOCUMENT_PUBLIC_LINK_FORBIDDEN')
  assert.equal((await f.call('DELETE', path, f.ownerId, { origin: 'https://foreign.test' })).statusCode, 403)
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 200)
  assert.deepEqual(await mcp('set', revoke), { ...target, revoked: true })
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 404)
  assert.deepEqual(await mcp('get', listLinks), { links: [] })
  const audit = await f.prisma.auditLog.findFirstOrThrow({
    where: { organizationId: f.organizationId, action: 'kb.page.public_link_revoked', resourceId: page.id },
  })
  assert.equal(audit.actorId, f.adminId)
  assert.deepEqual(audit.metadata, { spaceId: page.spaceId, agentCredentialId, via: 'mcp_agent_credential' })
  assert.ok(!JSON.stringify(audit.metadata).includes(token))

  const teamPolicy = { mode: 'policy', scope: 'team' }
  const off = { action: 'policy_set', scope: 'organization', value: 'off', locked: true }
  assert.equal((await mcp('get', teamPolicy, f.memberId)).code, 'ORGANIZATION_ADMIN_REQUIRED')
  assert.equal((await mcp('set', off, f.memberId)).code, 'ORGANIZATION_ADMIN_REQUIRED')
  assert.ok('settings' in await mcp('set', off))
  assert.deepEqual(await mcp('get', teamPolicy), { settings: [{
    key: DOCUMENT_PUBLIC_LINKS_SETTING_KEY, value: 'off', setAtScope: 'organization',
    lockedAtScope: 'organization', canEdit: false, lockedHere: false,
  }] })
  assert.equal((await mcp('set', { ...off, scope: 'team', value: 'allowed', locked: false })).code, 'SETTING_LOCKED_ABOVE')
  assert.deepEqual(await mcp('get', readLink, f.ownerId), { link: null, canManage: true, blockedBy: 'policy' })
})

dbTest('document link admission follows the owner, selected team, document kind and locked policy', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  await f.makeVersion(page.id, '# Live document')
  const path = management.page(page.id)
  assert.deepEqual((await f.call('GET', path)).json().data, { link: null, canManage: true, blockedBy: null })
  assert.equal((await f.call('POST', path, f.adminId)).statusCode, 403)
  assert.equal((await f.call('POST', path, f.memberId)).statusCode, 403)
  assert.equal((await f.call('POST', path, f.ownerId, { agent: true })).statusCode, 403)
  assert.equal((await f.call('POST', path, f.ownerId, { origin: 'https://outside.test' })).statusCode, 403)
  assert.deepEqual((await f.call('GET', path, f.ownerId, { anotherTeam: true })).json(),
    (await f.call('GET', management.page(randomUUID()))).json())

  for (const kind of ['folder', 'spreadsheet', 'package'] satisfies KnowledgePageKind[]) {
    const item = await f.makePage({ kind })
    assert.equal((await f.call('GET', management.page(item.id))).json().data.blockedBy, 'kind')
  }
  for (const mutation of [{ sensitivityTier: 'restricted' }, { privateToAgentId: randomUUID() },
    { status: 'archived' }, { deletedAt: new Date() }] as const) {
    await f.prisma.knowledgePage.update({ where: { id: page.id }, data: mutation })
    assert.equal((await f.call('GET', path)).json().data.blockedBy, 'sensitivity')
    assert.equal((await f.call('POST', path)).statusCode, 409)
    await f.prisma.knowledgePage.update({ where: { id: page.id },
      data: { sensitivityTier: 'normal', privateToAgentId: null, status: 'draft', deletedAt: null } })
  }
  assert.equal((await f.policy('user', 'off')).statusCode, 400)
  assert.equal((await f.policy('organization', 'false')).statusCode, 400)
  assert.equal((await f.policy('team', 'off', false, f.memberId)).statusCode, 403)
  const created = await f.call('POST', path)
  assert.equal(created.statusCode, 200, created.body)
  const token = tokenOf(created)
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 200)
  await f.prisma.knowledgeSpace.update({ where: { id: page.spaceId }, data: { userId: f.memberId } })
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 404)
  const previousOwner = (await f.call('GET', management.list, f.adminId)).json().data[0]
  assert.deepEqual([previousOwner.opens, previousOwner.notOpening], [false, 'owner'])
  await f.prisma.knowledgeSpace.update({ where: { id: page.spaceId }, data: { userId: f.ownerId } })
  assert.equal((await f.policy('team', 'allowed')).statusCode, 200)
  assert.equal((await f.policy('organization', 'off', true)).statusCode, 200)
  assert.equal((await f.policy('team', 'allowed')).statusCode, 409)
  assert.equal((await f.call('GET', path)).json().data.blockedBy, 'policy')
  assert.equal((await f.call('POST', path)).statusCode, 403)
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 404)
  const listed = await f.call('GET', management.list, f.adminId)
  assert.deepEqual(listed.json().data.map((row: { pageId: string; opens: boolean; notOpening: string | null }) =>
    [row.pageId, row.opens, row.notOpening]), [[page.id, false, 'policy']])
  assert.deepEqual((await f.call('GET', management.list, f.adminId, { anotherTeam: true })).json().data, [])
  assert.equal((await f.call('GET', management.list, f.memberId)).statusCode, 403)
  assert.equal((await f.policy('organization', 'allowed')).statusCode, 200)
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 200)
  assert.equal((await f.call('DELETE', path, f.adminId)).statusCode, 204)
  assert.equal((await f.call('DELETE', path, f.adminId)).statusCode, 404)
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 404)
  const replacement = await f.call('POST', path)
  assert.notEqual(tokenOf(replacement), token)
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 404)
  assert.equal((await f.app.inject(viewPath(tokenOf(replacement)))).statusCode, 200)
  assert.deepEqual((await f.prisma.auditLog.findMany({ where: { organizationId: f.organizationId, resourceId: page.id },
    orderBy: { createdAt: 'asc' }, select: { action: true, actorId: true } })).map(row => [row.action, row.actorId]), [
    ['kb.page.public_link_created', f.ownerId], ['kb.page.public_link_revoked', f.adminId],
    ['kb.page.public_link_created', f.ownerId],
  ])
})

dbTest('the anonymous view opens only at the owning organisation host or its configured shared origin', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  await f.makeVersion(page.id, 'Organisation document')
  const token = tokenOf(await f.call('POST', management.page(page.id)))
  const externalOrgId = randomUUID()
  const tenantApp = Fastify()
  t.after(() => tenantApp.close())
  registerSharedDocumentRoutes(tenantApp, { ...f.deps, teamHostBaseDomain: 'nessie.test' }, {
    fetchImpl: (async (url: URL) => {
      assert.equal(url.pathname, '/domain/organisations/resolve')
      const slug = url.searchParams.get('org')
      if (slug === 'own' || slug === 'other') {
        return Response.json({ ok: true, org_id: slug === 'own' ? externalOrgId : randomUUID(),
          org_name: 'Host branding', org_slug: slug })
      }
      return Response.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 })
    }) as never,
    resolveHost: (async () => ['93.184.216.34']) as never,
  })

  assert.equal((await tenantApp.inject(viewPath(token))).statusCode, 200, 'an unbound org uses the shared origin')
  await f.prisma.organization.update({ where: { id: f.organizationId }, data: { externalOrgId } })
  // Only the bound host lookup needs UOA configuration. In a UOA deployment
  // the local fixture's unbound people must be denied.
  await withUoaEnv(async () => {
    const opened = await tenantApp.inject(viewPath(token, 'own.nessie.test:443'))
    assert.equal(opened.statusCode, 200, opened.body)
    assert.equal(opened.json().data.organizationName, null)
    const refused = [publicPaths.api(token), viewPath(token), ...['other.nessie.test', 'missing.nessie.test',
      'foreign.example.test', 'own.nessie.test/path', 'own.nessie.test:65536', 'https://own.nessie.test',
      'own.nessie.test\n', 'own..nessie.test'].map(host => viewPath(token, host))]
    for (const url of refused) {
      const response = await tenantApp.inject(url)
      assert.deepEqual([response.statusCode, response.body, response.headers['x-robots-tag'],
        response.headers['cache-control']], [404, '', 'noindex', 'no-store'], url)
    }
    assert.equal((await tenantApp.inject(publicPaths.content(token))).statusCode, 200)
  })
})

dbTest('the unique active-page index arbitrates concurrent creation and audits once', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  await f.makeVersion(page.id, 'Race fixture')
  let count = 0
  const reached = Promise.withResolvers<void>()
  const proceed = Promise.withResolvers<void>()
  const scoped = f.prisma.$extends({ query: { documentPublicLink: { async createMany({ args, query }) {
    if (++count === 2) reached.resolve()
    await proceed.promise
    return query(args)
  } } } }) as unknown as typeof f.prisma
  const attempts = Promise.all([
    createDocumentPublicLink(scoped, f.owner, page.id), createDocumentPublicLink(scoped, f.owner, page.id),
  ])
  try {
    await Promise.race([reached.promise, attempts.then(() => assert.fail('One writer missed the insert barrier'))])
    assert.equal(count, 2)
    assert.equal(await f.prisma.documentPublicLink.count({ where: { pageId: page.id } }), 0)
  } finally {
    proceed.resolve()
  }
  const [first, second] = await attempts
  assert.ok(!('code' in first) && !('code' in second))
  assert.deepEqual(first, second)
  assert.equal(await f.prisma.documentPublicLink.count({ where: { pageId: page.id } }), 1)
  assert.equal(await f.prisma.auditLog.count({ where: { organizationId: f.organizationId,
    action: 'kb.page.public_link_created', resourceId: page.id } }), 1)
})

dbTest('anonymous document bytes, media ranges and picture gates use only the readable version', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  const visible = await f.makeFile('image/png', 'visible', page.id)
  const draft = await f.makeFile('image/png', 'draft', page.id)
  const copied = await f.makeFile('image/png', 'another page', randomUUID())
  const image = (id: string) => '![Picture](/api/attachments/' + id + ')'
  const version = await f.makeVersion(page.id, '# Published\n\n' + image(visible.id) + '\n\n' + image(copied.id))
  await f.prisma.knowledgePage.update({ where: { id: page.id }, data: { publishedVersionId: version.id } })
  const next = await f.makeVersion(page.id, image(draft.id), 2)
  await f.prisma.knowledgePageVersionBasisScope.create({
    data: { versionId: next.id, organizationId: f.organizationId, scopeType: 'user', scopeId: f.ownerId },
  })
  await f.prisma.knowledgePage.update({ where: { id: page.id }, data: { title: 'Hidden draft title' } })
  const token = tokenOf(await f.call('POST', management.page(page.id)))
  const invalid = 'Z'.repeat(43)
  const failures = [viewPath('invalid'), viewPath(invalid), publicPaths.content(invalid),
    publicPaths.attachment(token, draft.id), publicPaths.attachment(token, copied.id),
    publicPaths.attachment(token, 'invalid'), publicPaths.logo(token)]
  for (const path of failures) {
    const response = await f.app.inject(path)
    assert.deepEqual([response.statusCode, response.body, response.headers['x-robots-tag'],
      response.headers['cache-control']], [404, '', 'noindex', 'no-store'], path)
  }
  const view = await f.app.inject(viewPath(token))
  assert.equal(view.json().data.viewer, 'markdown')
  assert.equal(view.json().data.organizationName, 'Fixture organisation')
  const list = await f.call('GET', management.list, f.adminId)
  assert.equal(list.json().data[0].title, view.json().data.title)
  assert.notEqual(list.json().data[0].title, 'Hidden draft title')
  assert.equal(list.json().data[0].opens, true)
  assert.equal(list.json().data[0].notOpening, null)
  const content = await f.app.inject(publicPaths.content(token))
  assert.ok(content.body.includes(publicPaths.attachment(token, visible.id)))
  assert.ok(!content.body.includes(draft.id))
  assert.equal((await f.app.inject(publicPaths.attachment(token, visible.id))).body, 'visible')

  for (const mime of ['video/mp4', 'audio/mpeg', 'text/html']) {
    const file = await f.makeFile(mime, '0123456789')
    const media = await f.makePage({ kind: 'file' })
    await f.makeVersion(media.id, null, 1, file.id)
    const link = tokenOf(await f.call('POST', management.page(media.id)))
    const url = publicPaths.content(link)
    const response = await f.app.inject({ url, headers: { range: 'bytes=2-4' } })
    if (mime === 'text/html') {
      assert.equal(response.statusCode, 200)
      assert.match(response.headers['content-disposition'] as string, /^attachment;/)
      assert.equal(response.headers['content-type'], 'application/octet-stream')
    } else {
      assert.equal(response.statusCode, 206)
      assert.equal(response.headers['content-type'], mime)
      assert.equal(response.headers['content-range'], 'bytes 2-4/10')
      assert.equal(response.headers['content-length'], '3')
      assert.equal(response.body, '234')
      assert.deepEqual(f.ranges.at(-1), { start: 2, end: 4 })
      for (const range of ['bytes=99-', 'bytes=0-1,4-5']) {
        const invalidRange = await f.app.inject({ url, headers: { range } })
        assert.equal(invalidRange.statusCode, 416)
        assert.equal(invalidRange.headers['content-range'], 'bytes */10')
      }
    }
    assert.equal(response.headers['x-content-type-options'], 'nosniff')
    f.objects.delete(file.storageKey)
    assert.equal((await f.app.inject(url)).statusCode, 404)
  }
})

dbTest('the email document adapter distinguishes readiness from permission and can read inside a transaction', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  await f.makeVersion(page.id, 'Email document')
  await f.prisma.knowledgePageShare.create({ data: { organizationId: f.organizationId, pageId: page.id,
    spaceId: page.spaceId, granteeUserId: f.memberId, grantedByUserId: f.ownerId } })
  const pageIds = [page.id]
  const describe = async (userId: string, teamId = f.teamId) =>
    (await emailDocumentLinks.describe(f.prisma, { organizationId: f.organizationId, userId, teamId, pageIds })).get(page.id)?.state
  assert.equal(await describe(f.ownerId), 'willShare')
  assert.equal(await describe(f.memberId), 'cannotShare')
  assert.equal(await describe(f.ownerId, f.siblingId), 'unavailable')
  assert.equal(await f.prisma.documentPublicLink.count({ where: { pageId: page.id } }), 0)
  assert.deepEqual(await emailDocumentLinks.ensureForPerson({ ...f.owner, pageId: page.id, userId: f.memberId }),
    { ok: false, code: 'EMAIL_DOCUMENT_UNAVAILABLE' })
  assert.deepEqual(await emailDocumentLinks.ensureForPerson({ ...f.owner, pageId: page.id, userId: f.memberId,
    actorContext: f.context(f.memberId, f.teamId) }),
    { ok: false, code: 'EMAIL_DOCUMENT_NOT_SHARED', title: page.title })
  const created = await emailDocumentLinks.ensureForPerson({ ...f.owner, pageId: page.id })
  assert.ok(created.ok)
  assert.equal(await describe(f.memberId), 'shared')
  await f.prisma.$transaction(async tx => {
    assert.deepEqual((await emailDocumentLinks.findActive(tx, { ...f.owner, pageIds })).get(page.id), created.target)
    assert.equal((await emailDocumentLinks.findActive(tx, { ...f.owner, teamId: f.siblingId, pageIds })).size, 0)
  })
  assert.equal((await f.policy('organization', 'off')).statusCode, 200)
  assert.equal((await emailDocumentLinks.findActive(f.prisma, { ...f.owner, pageIds })).size, 0)
  assert.equal(await describe(f.ownerId), 'cannotShare')
})

dbTest('a team document can be shared by an editor and stopped by another editor', async t => {
  const f = await makeFixture(t)
  await f.prisma.knowledgeSpace.update({ where: { id: f.otherSpace.id }, data: { writeRestricted: true } })
  const page = await f.makePage({ spaceId: f.otherSpace.id, visibility: 'organization' })
  await f.makeVersion(page.id, 'Team document')
  const path = management.page(page.id)
  const before = await f.call('GET', path, f.memberId)
  assert.equal(before.statusCode, 200)
  assert.equal(before.json().data.canManage, false)
  assert.equal((await f.call('POST', path, f.memberId)).statusCode, 403)
  await f.prisma.knowledgeSpaceMember.create({
    data: { organizationId: f.organizationId, spaceId: f.otherSpace.id, userId: f.memberId },
  })
  const created = await f.call('POST', path, f.memberId)
  assert.equal(created.statusCode, 200, created.body)
  const token = tokenOf(created)
  await f.prisma.teamMember.deleteMany({ where: { teamId: f.teamId, userId: f.memberId } })
  await f.prisma.organizationMember.updateMany({
    where: { organizationId: f.organizationId, userId: f.memberId }, data: { deactivatedAt: new Date() },
  })
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 200)
  assert.equal((await f.call('DELETE', path, f.ownerId)).statusCode, 204)
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 404)
})

dbTest('published links stop opening on protection changes and a team move revokes them permanently', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage({ spaceId: f.otherSpace.id, visibility: 'organization' })
  await f.makeVersion(page.id, 'Move this document')
  const path = management.page(page.id)
  const created = await f.call('POST', path)
  assert.equal(created.statusCode, 200, created.body)
  const token = tokenOf(created)
  const view = () => f.app.inject(viewPath(token))
  for (const change of [{ sensitivityTier: 'sensitive' }, { privateToAgentId: randomUUID() },
    { status: 'archived' }, { deletedAt: new Date() }] as const) {
    assert.equal((await view()).statusCode, 200)
    await f.prisma.knowledgePage.update({ where: { id: page.id }, data: change })
    const refused = await view()
    assert.deepEqual([refused.statusCode, refused.body], [404, ''])
    const listing = await f.call('GET', management.list, f.adminId)
    assert.equal(listing.json().data[0]?.opens, false)
    assert.equal(listing.json().data[0]?.notOpening, 'sensitivity')
    await f.prisma.knowledgePage.update({ where: { id: page.id },
      data: { sensitivityTier: 'normal', privateToAgentId: null, status: 'draft', deletedAt: null } })
  }
  const move = (spaceId: string) => f.prisma.$transaction(async tx => {
    const targetSpace = await loadTransferSpaceScope(tx, f.organizationId, spaceId)
    assert.ok(targetSpace)
    await applyTransferMove(tx, { targetSpace, organizationId: f.organizationId, pageIds: [page.id],
      rootIds: [page.id], parentPageId: null, startPosition: 0, actor: { type: 'user', id: f.ownerId } })
  })
  await move(f.siblingSpace.id)
  assert.equal((await view()).statusCode, 404)
  assert.equal((await f.call('DELETE', path, f.adminId, { anotherTeam: true })).statusCode, 404)
  assert.equal((await emailDocumentLinks.findActive(f.prisma, { organizationId: f.organizationId, pageIds: [page.id] })).size, 0)
  const description = await emailDocumentLinks.describe(f.prisma, { ...f.owner, teamId: f.siblingId,
    actorContext: f.context(f.ownerId, f.siblingId), pageIds: [page.id] })
  assert.equal(description.get(page.id)?.state, 'willShare')
  await move(f.otherSpace.id)
  assert.equal((await view()).statusCode, 404)
  const audit = await f.prisma.auditLog.findFirst({ where: { organizationId: f.organizationId,
    action: 'kb.page.public_link_revoked', resourceId: page.id } })
  assert.equal(audit?.teamId, f.teamId)
  assert.equal(audit?.actorId, f.ownerId)
  assert.notEqual(tokenOf(await f.call('POST', path)), token)
})

dbTest('download limits count only admitted transfers and serialize the last attempt', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  await f.makeVersion(page.id, 'Conference programme')
  const url = management.page(page.id)
  const create = (payload: Record<string, unknown>) => f.app.inject({ method: 'POST', url, payload,
    headers: { origin, 'x-fixture-user': f.ownerId } })
  const token = tokenOf(await create({ mode: 'count' }))
  const download = (id: string) => f.app.inject({ method: 'POST', url: publicPaths.download(id), payload: {} })
  const view = await f.app.inject(viewPath(token))
  assert.equal(view.json().data.viewer, 'download')
  assert.equal((await f.app.inject(publicPaths.content(token))).statusCode, 404)
  assert.equal((await create({ mode: 'everyone' })).statusCode, 409)
  const results = await Promise.all(Array.from({ length: 5 }, () => download(token)))
  const ok = results.filter(result => result.statusCode === 200)
  assert.equal(ok.length, 3)
  assert.match(ok[0]!.headers['content-disposition'] as string, /^attachment;/)
  assert.match(ok[0]!.body, /Conference programme/)
  assert.equal((await f.app.inject(viewPath(token))).statusCode, 404)

  await f.call('DELETE', url)
  assert.equal((await create({ mode: 'until', expiresAt: new Date(0).toISOString() })).statusCode, 400)
  const until = tokenOf(await create({ mode: 'until', expiresAt: new Date(Date.now() + 60000).toISOString() }))
  assert.equal((await download(until)).statusCode, 200)
  await f.prisma.documentPublicLink.update({ where: { token: until }, data: { expiresAt: new Date(0) } })
  assert.equal((await download(until)).statusCode, 404)
  await f.call('DELETE', url)
  const everyone = tokenOf(await create({ mode: 'everyone' }))
  for (let attempt = 0; attempt < 4; attempt++) assert.equal((await download(everyone)).statusCode, 200)
})

dbTest('recipient downloads require inbox proof and expire one hour after first use', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  await f.makeVersion(page.id, 'Recipient copy')
  const link = await createDocumentPublicLink(f.prisma, f.owner, page.id, undefined,
    { mode: 'email', email: 'recipient@example.test', limit: 3 })
  assert.ok('url' in link)
  const token = new URL(link.url).pathname.split('/').at(-1)!
  const download = (code: string) => f.app.inject({
    method: 'POST', url: publicPaths.download(token), payload: { code },
  })
  const view = (await f.app.inject(viewPath(token))).json().data
  assert.deepEqual([view.title, view.downloadAccess], ['', 'email'])
  assert.equal((await download('')).statusCode, 403)
  assert.equal((await f.app.inject(publicPaths.content(token))).statusCode, 404)
  const code = 'fixture-code'
  const row = await f.prisma.documentPublicLink.update({ where: { token }, data: {
    codeHash: createHash('sha256').update(code).digest('hex'), codeExpiresAt: new Date(Date.now() + 60000),
  } })
  assert.deepEqual([row.remainingDownloads, row.firstDownloadAt], [3, null])
  assert.equal((await download(code)).statusCode, 200)
  const first = await f.prisma.documentPublicLink.findUniqueOrThrow({ where: { token } })
  assert.ok(first.firstDownloadAt)
  assert.equal((await download(code)).statusCode, 200)
  const next = await f.prisma.documentPublicLink.findUniqueOrThrow({ where: { token } })
  assert.deepEqual(next.firstDownloadAt, first.firstDownloadAt)
  await f.prisma.documentPublicLink.update({
    where: { token }, data: { firstDownloadAt: new Date(Date.now() - 3600001) },
  })
  assert.equal((await download(code)).statusCode, 404)
})

dbTest('an editable file in the selected agent home downloads its original bytes', async t => {
  const f = await makeFixture(t)
  const agent = await f.prisma.agent.create({ data: { name: 'Writer', role: 'researcher',
    ownerUserId: f.ownerId, organizationId: f.organizationId, teamId: f.teamId } })
  const space = await f.prisma.knowledgeSpace.create({ data: { name: 'Writer files', ownerAgentId: agent.id,
    organizationId: f.organizationId, projectId: f.otherSpace.projectId, visibility: 'private',
    createdBy: f.ownerId, members: { create: { userId: f.ownerId, organizationId: f.organizationId } } } })
  const page = await f.makePage({ spaceId: space.id, kind: 'file' })
  const bytes = '# Notes\r\n\r\nOriginal bytes.'
  const file = await f.makeFile('text/markdown', bytes, page.id)
  await f.makeVersion(page.id, null, 1, file.id)
  const made = await f.app.inject({ method: 'POST', url: management.page(page.id),
    headers: { origin, 'x-fixture-user': f.ownerId }, payload: { mode: 'everyone' } })
  const token = tokenOf(made)
  assert.equal((await f.app.inject({ method: 'POST', url: publicPaths.download(token) })).body, bytes)
  await f.prisma.knowledgePage.update({ where: { id: page.id }, data: { privateToAgentId: agent.id } })
  assert.equal((await f.app.inject({ method: 'POST', url: publicPaths.download(token) })).statusCode, 404)
})

dbTest('an offline document includes its admitted images and no bearer URLs', async t => {
  const f = await makeFixture(t)
  const page = await f.makePage()
  const picture = await f.makeFile('image/png', 'picture-bytes', page.id)
  const other = await f.makeFile('image/png', 'other-bytes', randomUUID())
  await f.makeVersion(page.id, `![Photo](/api/attachments/${picture.id})\n\n![Other](/api/attachments/${other.id})`)
  const created = await createDocumentPublicLink(f.prisma, f.owner, page.id, undefined, { mode: 'count', limit: 1 })
  assert.ok('url' in created)
  const token = new URL(created.url).pathname.split('/').at(-1)!
  const response = await f.app.inject({ method: 'POST', url: publicPaths.download(token), payload: {} })
  assert.equal(response.statusCode, 200)
  const zip = new AdmZip(response.rawPayload)
  const markdown = zip.readAsText('document.md')
  const name = 'images/' + picture.id + '.png'
  assert.ok(markdown.includes(name))
  assert.ok(!markdown.includes(token) && !markdown.includes(other.id))
  assert.equal(zip.readAsText(name), 'picture-bytes')
  assert.deepEqual(zip.getEntries().filter(entry => !entry.isDirectory).map(entry => entry.entryName).sort(),
    ['document.md', name])
  assert.equal((await f.app.inject(publicPaths.attachment(token, picture.id))).statusCode, 404)
})
