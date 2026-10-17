import { randomInt, randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { MetaGraphClient, MetaInboundEvent, MetaProvider } from '@nessie/comms-meta'
import { AT_REST_SECRET_PURPOSE, sealSecret, type EncryptionKeyRing } from '@nessie/runtime'
import { createLocalPrincipals } from './local-principal-fixture.js'

/*
 * A connected Facebook Page with its Instagram account, as Clients channels,
 * for the team-admin Postgres suites. Nothing here reaches the network: the
 * Graph client is a set of plain functions that record their calls.
 */

export const META_TEST_ENCRYPTION: EncryptionKeyRing = {
  activeVersion: 'ci-test',
  keys: { 'ci-test': 'comms-meta-team-admin-test-root' },
}

/** Graph ids are numeric; a random one per fixture keeps suites apart on one database. */
export const graphId = (): string => `${randomInt(100_000_000, 999_999_999)}${randomInt(100_000, 999_999)}`

export type MetaChannelFixture = {
  prisma: PrismaClient
  organizationId: string
  teamId: string
  memberId: string
  connectionId: string
  pageId: string
  instagramAccountId: string
  pageToken: string
  facebookEndpointId: string
  instagramEndpointId: string
}

export const withMetaChannel = async (
  run: (fixture: MetaChannelFixture) => Promise<void>,
  options: { endpointCreatedAt?: Date } = {},
): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const member = await prisma.user.create({
    data: { email: `meta-member-${suffix}@example.test`, displayName: 'Dana Support' },
  })
  const organization = await prisma.organization.create({ data: { name: `Meta ${suffix}` } })
  try {
    await createLocalPrincipals(prisma, organization.id, [member.id])
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, userId: member.id, role: 'admin' },
    })
    const project = await prisma.project.create({
      data: { organizationId: organization.id, name: 'Support' },
    })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Support' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id } })
    const pageId = graphId()
    const instagramAccountId = graphId()
    const pageToken = `page-token-${suffix}`
    const connection = await prisma.commsMetaPageConnection.create({ data: {
      organizationId: organization.id,
      teamId: team.id,
      pageId,
      pageName: 'Harbour Books',
      pageUsername: 'harbourbooks',
      instagramAccountId,
      instagramUsername: 'harbour.books',
      grantedScopes: ['pages_messaging', 'instagram_manage_messages'],
      pageTasks: ['MESSAGING'],
      connectedByUserId: member.id,
      credential: { create: {
        pageTokenCiphertext: sealSecret(
          META_TEST_ENCRYPTION, pageToken, AT_REST_SECRET_PURPOSE.commsMetaCredential,
        ),
        keyVersion: 'ci-test',
      } },
    } })
    const endpoint = (provider: MetaProvider, externalAccountId: string, label: string, address: string) =>
      prisma.commsEndpoint.create({ data: {
        organizationId: organization.id,
        teamId: team.id,
        provider,
        externalAccountId,
        label,
        address,
        status: 'active',
        metaPageConnectionId: connection.id,
        monitorUserId: member.id,
        syncHealthCode: 'healthy',
        createdAt: options.endpointCreatedAt ?? new Date(Date.now() - 86_400_000),
        grants: { create: { userId: member.id, role: 'manager', grantedByUserId: member.id } },
      } })
    const facebook = await endpoint('facebook', pageId, 'Harbour Books', 'facebook.com/harbourbooks')
    const instagram = await endpoint('instagram', instagramAccountId, 'Harbour Books IG', '@harbour.books')
    await run({
      prisma,
      organizationId: organization.id,
      teamId: team.id,
      memberId: member.id,
      connectionId: connection.id,
      pageId,
      instagramAccountId,
      pageToken,
      facebookEndpointId: facebook.id,
      instagramEndpointId: instagram.id,
    })
  } finally {
    const identities = await prisma.commsContactIdentity.findMany({
      where: { organizationId: organization.id }, select: { id: true },
    })
    for (const { id } of identities) {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `comms-name-embed:${id}:` } } })
    }
    const endpoints = await prisma.commsEndpoint.findMany({
      where: { organizationId: organization.id }, select: { id: true },
    })
    for (const { id } of endpoints) {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id } } })
    }
    await prisma.commsConversation.deleteMany({ where: { organizationId: organization.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: member.id } })
    await prisma.$disconnect()
  }
}

let eventSequence = 0

/** One Meta event, as `normalizeMetaWebhook` produces it. */
export const metaEvent = (
  fixture: Pick<MetaChannelFixture, 'pageId'>,
  event: Partial<MetaInboundEvent> & { customerId: string },
): MetaInboundEvent => {
  eventSequence += 1
  return {
    provider: 'facebook',
    accountId: fixture.pageId,
    kind: 'message',
    messageId: `m_${randomUUID()}`,
    text: 'Dobrý den, kdy otevíráte zítra? 🙂',
    attachments: [],
    occurredAt: new Date(Date.now() - 60_000 + eventSequence).toISOString(),
    metadata: null,
    ...event,
  }
}

type Call = { name: keyof MetaGraphClient; input: unknown }

/** A Graph client made of plain functions: each records its call and answers from `overrides`. */
export const fakeMetaClient = (overrides: Partial<MetaGraphClient> = {}) => {
  const calls: Call[] = []
  const record = <K extends keyof MetaGraphClient>(name: K, fallback: MetaGraphClient[K]) =>
    ((input: unknown) => {
      calls.push({ name, input })
      const implementation = (overrides[name] ?? fallback) as (input: unknown) => unknown
      return implementation(input)
    }) as MetaGraphClient[K]
  const client: MetaGraphClient = {
    buildAuthorizeUrl: record('buildAuthorizeUrl', ({ state }) => `https://www.facebook.com/v26.0/dialog/oauth?state=${state}`),
    exchangeCode: record('exchangeCode', async () => ({ userToken: 'user-token' })),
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
  return { client, calls, callsTo: (name: keyof MetaGraphClient) => calls.filter((call) => call.name === name) }
}
