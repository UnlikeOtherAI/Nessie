import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rm } from 'node:fs/promises'
import Fastify, { type FastifyInstance } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { AuthorizedActionContextSchema, WebsiteChatAppearanceSchema,
  WebsiteChatIntakeSchema, WebsiteChatLimitsSchema } from '@nessie/schemas'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerCustomerCommsWebsiteChatRoutes } from '../src/routes/customer-comms-website-chat.js'
import { registerWebsiteChatPublicRoutes } from '../src/routes/website-chat-public.js'
import { createLifecycleState } from '../src/lifecycle.js'
import { RateLimiter } from '../src/services/rate-limit.js'
import { websiteChatDeps } from './website-chat-admin-fixture.js'
import { withUoaRosterEnvironment } from './support/uoa-session-context-fixture.js'

const seed = async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const crmUserId = randomUUID()
  const subject = `widget-manager-${randomUUID()}`
  const crmSubject = `widget-crm-${randomUUID()}`
  const externalOrgId = `widget-org-${randomUUID()}`
  const externalTeamId = `widget-team-${randomUUID()}`
  const externalOtherTeamId = `widget-other-${randomUUID()}`
  await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
  for (const [id, uoaSub] of [[userId, subject], [crmUserId, crmSubject]] as const) {
    await prisma.user.create({ data: { id, uoaSub } })
    await prisma.organizationPrincipal.create({ data: { organizationId, userId: id, uoaSub } })
  }
  await prisma.productAccountLink.create({ data: { organizationId, userId, productSlug: 'nessie',
    uoaSub: subject, status: 'linked', uoaTokenVersion: 1, activeOrgId: externalOrgId,
    activeTeamId: externalOtherTeamId } })
  const makeTeam = async (externalId: string) => {
    const anchor = await prisma.project.create({ data: { organizationId, name: null } })
    const team = await prisma.team.create({ data: { projectId: anchor.id, externalOrgId,
      externalTeamId: externalId, name: null } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
    return team
  }
  const team = await makeTeam(externalTeamId)
  const otherTeam = await makeTeam(externalOtherTeamId)
  const key = `wc_${randomUUID().replaceAll('-', '').slice(0, 24)}`
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId: team.id,
    provider: 'web', label: 'Website', externalAccountId: key, address: 'www.widget.test', status: 'active',
    grants: { create: { userId, role: 'manager', grantedByUserId: userId } } } })
  await prisma.commsWebsiteChatWidget.create({ data: { endpointId: endpoint.id, organizationId,
    teamId: team.id, key, crmIdentityUserId: crmUserId, appearance: WebsiteChatAppearanceSchema.parse({}),
    intake: WebsiteChatIntakeSchema.parse({}), limits: WebsiteChatLimitsSchema.parse({
      allowedDomains: ['www.widget.test'], autoRepliesPaused: true,
    }) } })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId, teamId: team.id }, actionContext: { requestId: randomUUID(),
      uoaTeamRoles: { [externalTeamId]: 'owner' }, uoaIdentity: { subject, organizationId: externalOrgId,
        teamId: externalOtherTeamId, tokenVersion: 1 } } })
  const state = { actor, teamName: null as string | null, personName: null as string | null,
    hasCrmPerson: true, allowed: true, status: 200, paths: [] as string[],
    onTeamRead: undefined as (() => Promise<void>) | undefined }
  const transport: ResolveLiveEntitlementsDeps = { resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (url, init) => {
      const path = new URL(String(url)).pathname
      state.paths.push(path)
      if (state.status !== 200) return new Response('', { status: state.status })
      const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
      if (assertion) {
        assert.equal(JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()).sub, subject)
      }
      if (path === '/org/me') {
        assert.ok(assertion)
        return Response.json({ org: { org_id: externalOrgId, org_role: 'owner',
          teams: state.allowed ? [externalTeamId] : [], team_roles: { [externalTeamId]: 'owner' } } })
      }
      const teamPath = `/org/organisations/${externalOrgId}/teams/${externalTeamId}`
      if (path === teamPath) {
        await state.onTeamRead?.()
        return Response.json({ id: externalTeamId, orgId: externalOrgId, name: state.teamName,
          members: [{ displayName: 'MUST NOT DISCLOSE' }] })
      }
      assert.equal(path, `${teamPath}/members`)
      assert.ok(assertion, 'only the admitted admin may read the private roster')
      return Response.json({ data: [
        { subject, displayName: null, email: null, avatarImageUrl: null,
          orgRole: 'owner', teamRole: 'owner', status: 'ACTIVE' },
        ...(state.hasCrmPerson ? [{ subject: crmSubject, displayName: state.personName,
          email: null, avatarImageUrl: null, orgRole: 'member', teamRole: 'member', status: 'ACTIVE' }] : []),
      ],
        meta: { hasMore: false, nextCursor: null } })
    } }
  return { prisma, organizationId, userId, crmUserId, team, otherTeam, key, endpoint, actor, state, transport }
}

export const withWebsiteChatBoundFixture = async (run: (f: Awaited<ReturnType<typeof seed>> & {
  admin: FastifyInstance; publicApp: FastifyInstance; errorStacks: string[]
}) => Promise<void>) => withUoaRosterEnvironment(async () => {
  const f = await seed()
  const storagePath = join(tmpdir(), `website-bound-${randomUUID()}`)
  const fileService = createFileService({ prisma: f.prisma, maxUploadBytes: 1024 * 1024,
    storage: getStorage({ provider: 'filesystem', localPath: storagePath }) })
  const deps = { ...websiteChatDeps({ ...f, teamId: f.team.id, projectId: f.team.projectId,
    otherTeamId: f.otherTeam.id, otherProjectId: f.otherTeam.projectId,
    adminId: f.userId, memberId: f.crmUserId, fileService }, f.userId),
    uoaEntitlementDeps: f.transport, requireActorContext: () => f.state.actor }
  const admin = Fastify()
  const errorStacks: string[] = []
  admin.addHook('onError', async (_request, _reply, error) => { errorStacks.push(error.stack ?? error.message) })
  registerApiErrorHandler(admin)
  registerCustomerCommsWebsiteChatRoutes(admin, deps)
  const publicApp = Fastify()
  registerApiErrorHandler(publicApp)
  registerWebsiteChatPublicRoutes(publicApp, { prisma: f.prisma, lifecycle: createLifecycleState(),
    rateLimiter: new RateLimiter(f.prisma), realtimeHub: {
      publishWs: async (_scopes, event) => ({ type: 'event', ...event, ts: new Date().toISOString() }),
    }, uoaEntitlementDeps: f.transport })
  try { await run({ ...f, admin, publicApp, errorStacks }) } finally {
    await admin.close()
    await publicApp.close()
    await f.prisma.commsConversation.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.commsEndpoint.deleteMany({ where: { organizationId: f.organizationId } })
    await f.prisma.organization.delete({ where: { id: f.organizationId } })
    await f.prisma.user.deleteMany({ where: { id: { in: [f.userId, f.crmUserId] } } })
    await f.prisma.$disconnect()
    await rm(storagePath, { recursive: true, force: true })
  }
})
