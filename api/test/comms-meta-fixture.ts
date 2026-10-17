import { randomInt, randomUUID } from 'node:crypto'

import Fastify, { type FastifyInstance } from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { MetaAppConfig, MetaGraphClient, MetaPage } from '@nessie/comms-meta'
import { AT_REST_SECRET_PURPOSE, sealSecret, type EncryptionKeyRing } from '@nessie/runtime'

import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import type { CommsMetaRuntime } from '../src/routes/comms/meta-runtime.js'
import type { RouteDeps } from '../src/routes/types.js'
import { actor } from './comms-fixture.js'
import { seedLocalOrganizationPrincipals } from './support/local-principals.js'

/*
 * A connected Facebook Page and its Instagram account as Clients channels, for
 * the API route suites. The Graph client is plain functions recording their
 * calls; nothing reaches Meta.
 */

export const META_ENCRYPTION: EncryptionKeyRing = {
  activeVersion: 'ci-test',
  keys: { 'ci-test': 'comms-meta-api-test-root' },
}

export const ADMIN_ORIGIN = 'https://app.example.test'

export const META_APP: MetaAppConfig = {
  appId: '4242',
  appSecret: 'meta-app-secret-for-tests',
  webhookVerifyToken: 'meta-verify-token-for-tests',
  loginConfigId: null,
  graphVersion: 'v26.0',
  humanAgentTag: false,
}

export const graphId = (): string => `${randomInt(100_000_000, 999_999_999)}${randomInt(100_000, 999_999)}`

export type MetaFixture = {
  prisma: PrismaClient
  organizationId: string
  teamId: string
  memberId: string
  outsiderId: string
  connectionId: string
  pageId: string
  instagramAccountId: string
  pageToken: string
  facebookEndpointId: string
  instagramEndpointId: string
}

/** One more organisation with an admin in one team, cleaned up with the fixture. */
export type OtherOrganization = { organizationId: string; teamId: string; adminId: string }

export const withMetaFixture = async (
  run: (fixture: MetaFixture, addOrganization: () => Promise<OtherOrganization>) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organizations: string[] = []
  const users: string[] = []
  const addUser = async (label: string) => {
    const user = await prisma.user.create({
      data: { email: `meta-${label}-${randomUUID()}@example.test`, displayName: `Meta ${label}` },
    })
    users.push(user.id)
    return user
  }
  const addOrganization = async (): Promise<OtherOrganization> => {
    const admin = await addUser('admin')
    const organization = await prisma.organization.create({ data: { name: `Meta ${randomUUID()}` } })
    organizations.push(organization.id)
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, userId: admin.id, role: 'admin' },
    })
    await seedLocalOrganizationPrincipals(prisma, organization.id, [admin.id])
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Support' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Support' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: admin.id } })
    return { organizationId: organization.id, teamId: team.id, adminId: admin.id }
  }
  try {
    const home = await addOrganization()
    const outsider = await addUser('outsider')
    await prisma.organizationMember.create({
      data: { organizationId: home.organizationId, userId: outsider.id, role: 'admin' },
    })
    await seedLocalOrganizationPrincipals(prisma, home.organizationId, [home.adminId, outsider.id])
    await prisma.teamMember.create({ data: { teamId: home.teamId, userId: outsider.id } })
    const pageId = graphId()
    const instagramAccountId = graphId()
    const pageToken = `page-token-${suffix}`
    const connection = await prisma.commsMetaPageConnection.create({ data: {
      organizationId: home.organizationId, teamId: home.teamId, pageId, pageName: 'Harbour Books',
      pageUsername: 'harbourbooks', instagramAccountId, instagramUsername: 'harbour.books',
      grantedScopes: ['pages_messaging', 'instagram_manage_messages'], pageTasks: ['MESSAGING'],
      connectedByUserId: home.adminId, lastVerifiedAt: new Date('2026-09-28T09:00:00.000Z'),
      credential: { create: {
        pageTokenCiphertext: sealSecret(META_ENCRYPTION, pageToken, AT_REST_SECRET_PURPOSE.commsMetaCredential),
        keyVersion: 'ci-test',
      } },
    } })
    const endpoint = (provider: 'facebook' | 'instagram', externalAccountId: string, label: string) =>
      prisma.commsEndpoint.create({ data: {
        organizationId: home.organizationId, teamId: home.teamId, provider, externalAccountId, label,
        address: provider === 'facebook' ? 'facebook.com/harbourbooks' : '@harbour.books',
        status: 'active', metaPageConnectionId: connection.id, monitorUserId: home.adminId,
        syncHealthCode: 'healthy', createdAt: new Date(Date.now() - 86_400_000),
        grants: { create: { userId: home.adminId, role: 'manager', grantedByUserId: home.adminId } },
      } })
    const facebook = await endpoint('facebook', pageId, 'Harbour Books')
    const instagram = await endpoint('instagram', instagramAccountId, 'Harbour Books IG')
    await run({
      prisma, organizationId: home.organizationId, teamId: home.teamId, memberId: home.adminId,
      outsiderId: outsider.id, connectionId: connection.id, pageId, instagramAccountId, pageToken,
      facebookEndpointId: facebook.id, instagramEndpointId: instagram.id,
    }, addOrganization)
  } finally {
    const endpoints = await prisma.commsEndpoint.findMany({
      where: { organizationId: { in: organizations } }, select: { id: true },
    })
    for (const { id } of endpoints) {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id } } })
    }
    await prisma.commsConversation.deleteMany({ where: { organizationId: { in: organizations } } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: { in: organizations } } })
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
  }
}

type Call = { name: keyof MetaGraphClient; input: unknown }

/** A Meta app whose Graph client is plain functions recording their calls. */
export const fakeMetaRuntime = (
  overrides: Partial<MetaGraphClient> = {},
  config: Partial<MetaAppConfig> = {},
): CommsMetaRuntime & { calls: Call[]; callsTo: (name: keyof MetaGraphClient) => Call[] } => {
  const calls: Call[] = []
  const record = <K extends keyof MetaGraphClient>(name: K, fallback: MetaGraphClient[K]) =>
    ((input: unknown) => {
      calls.push({ name, input })
      return ((overrides[name] ?? fallback) as (input: unknown) => unknown)(input)
    }) as MetaGraphClient[K]
  const client: MetaGraphClient = {
    buildAuthorizeUrl: record('buildAuthorizeUrl', ({ redirectUri, state }) =>
      `https://www.facebook.com/v26.0/dialog/oauth?${new URLSearchParams({ redirect_uri: redirectUri, state })}`),
    exchangeCode: record('exchangeCode', async () => ({ userToken: 'long-lived-user-token' })),
    listPages: record('listPages', async () => []),
    grantedScopes: record('grantedScopes', async () => []),
    subscribePage: record('subscribePage', async () => undefined),
    unsubscribePage: record('unsubscribePage', async () => undefined),
    verifyPage: record('verifyPage', async () => ({ name: 'Harbour Books', subscribed: true })),
    customerProfile: record('customerProfile', async () => ({ displayName: null, pictureUrl: null })),
    customerPicture: record('customerPicture', async () => null),
    sendText: record('sendText', async () => ({ messageId: `m_${randomUUID()}` })),
    senderAction: record('senderAction', async () => undefined),
    listConversations: record('listConversations', async () => []),
    replyToComment: record('replyToComment', async () => ({ commentId: `5550001_${randomInt(100_000_000, 999_999_999)}` })),
    setCommentHidden: record('setCommentHidden', async () => undefined),
    messageAttachments: record('messageAttachments', async () => []),
    uploadAttachment: record('uploadAttachment', async () => ({ attachmentId: String(randomInt(100_000_000, 999_999_999)) })),
    sendAttachment: record('sendAttachment', async () => ({ messageId: `m_${randomInt(100_000_000, 999_999_999)}` })),
  }
  return {
    config: { ...META_APP, ...config },
    client,
    calls,
    callsTo: (name) => calls.filter((call) => call.name === name),
  }
}

/** One discovered Page, as `listPages` returns it. */
export const discoveredPage = (page: Partial<MetaPage> & { pageId: string }): MetaPage => ({
  name: 'Harbour Books',
  username: 'harbourbooks',
  accessToken: `discovered-page-token-${randomUUID()}`,
  tasks: ['MESSAGING', 'MODERATE'],
  instagram: null,
  ...page,
})

/** Route deps for `app.inject`, signed in as `userId`, with a permitted browser origin. */
export const metaRouteDeps = (
  fixture: { prisma: PrismaClient; organizationId: string; teamId?: string },
  userId: string,
  roles: string[] = ['admin'],
): RouteDeps => ({
  prisma: fixture.prisma,
  encryptionKeyRing: META_ENCRYPTION,
  authSecret: 'meta-route-test-secret',
  // The Inbox routes build their contact service's DeepCRM connection at registration.
  config: {
    mode: 'hosted',
    api: { publicUrl: 'https://api.example.test' },
    integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' },
  },
  allowedCorsOrigins: new Set([ADMIN_ORIGIN]),
  parseHeaderValue: (value: string | string[] | undefined) =>
    typeof value === 'string' ? value.trim() || undefined : undefined,
  isJsonContentType: (request: { headers: Record<string, string | string[] | undefined> }) =>
    /^application\/json(?:;|$)/i.test(String(request.headers['content-type'] ?? '')),
  requireActorContext: () => {
    const context = actor(fixture.organizationId, userId, fixture.teamId)
    return { ...context, actor: { ...context.actor, roles } }
  },
  requireUserActor: () => true,
}) as unknown as RouteDeps

/** A Fastify app with the raw-body JSON parser every signed intake needs. */
export const metaApp = (): FastifyInstance => {
  const app = Fastify()
  registerRawBodyJsonParser(app)
  return app
}

/** A same-origin JSON mutation, as the admin sends it. */
export const mutation = (method: 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown) => ({
  method,
  url,
  headers: { origin: ADMIN_ORIGIN, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
})
