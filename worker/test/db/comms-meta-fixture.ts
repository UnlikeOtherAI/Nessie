import { randomInt, randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { MetaGraphClient } from '@nessie/comms-meta'
import { AT_REST_SECRET_PURPOSE, sealSecret, type EncryptionKeyRing } from '@nessie/runtime'

/*
 * A connected Facebook Page and its Instagram account, for the worker's Clients
 * jobs. The Graph client is plain functions that record their calls.
 */

export const META_WORKER_ENCRYPTION: EncryptionKeyRing = {
  activeVersion: 'ci-test',
  keys: { 'ci-test': 'comms-meta-worker-test-root' },
}

/** The files of a fixture whose customers show no picture: nothing is ever stored. */
export const NO_PICTURE_FILES = {
  store: async () => { throw new Error('this fixture stores no customer picture') },
  delete: async () => false,
}

export const graphId = (): string => `${randomInt(100_000_000, 999_999_999)}${randomInt(100_000, 999_999)}`

export type WorkerMetaFixture = {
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
  endpointCreatedAt: Date
  boundUoa?: { externalOrgId: string; externalTeamId: string; memberSubject: string }
}

export type WorkerMetaFixtureOptions = { boundUoa?: boolean }

export const withWorkerMetaChannel = async (
  run: (fixture: WorkerMetaFixture) => Promise<void>, options: WorkerMetaFixtureOptions = {},
): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const boundUoa = options.boundUoa ? {
    externalOrgId: `meta-org-${suffix}`, externalTeamId: `meta-team-${suffix}`,
    memberSubject: `meta-member-${suffix}`,
  } : undefined
  const member = await prisma.user.create({
    data: boundUoa
      ? { uoaSub: boundUoa.memberSubject }
      : { email: `meta-worker-${suffix}@example.test`, displayName: 'Dana Support' },
  })
  const organization = await prisma.organization.create({ data: boundUoa
    ? { externalOrgId: boundUoa.externalOrgId, name: null }
    : { name: `Meta worker ${suffix}` } })
  try {
    if (boundUoa) {
      await prisma.organizationPrincipal.create({ data: { organizationId: organization.id,
        userId: member.id, uoaSub: boundUoa.memberSubject } })
      await prisma.productAccountLink.create({ data: { organizationId: organization.id, userId: member.id,
        productSlug: 'nessie', status: 'linked', activeOrgId: boundUoa.externalOrgId,
        activeTeamId: boundUoa.externalTeamId, uoaSub: boundUoa.memberSubject, uoaTokenVersion: 4 } })
    } else {
      await prisma.organizationMember.create({
        data: { organizationId: organization.id, userId: member.id, role: 'admin' },
      })
      await prisma.organizationPrincipal.create({
        data: { organizationId: organization.id, userId: member.id, uoaSub: null },
      })
    }
    const project = await prisma.project.create({ data: { organizationId: organization.id,
      name: boundUoa ? null : 'Support' } })
    const team = await prisma.team.create({ data: { projectId: project.id,
      name: boundUoa ? null : 'Support', ...(boundUoa ? {
        externalOrgId: boundUoa.externalOrgId, externalTeamId: boundUoa.externalTeamId,
      } : {}) } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    if (!boundUoa) {
      await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id, role: 'member' } })
    }
    const pageId = graphId()
    const instagramAccountId = graphId()
    const pageToken = `page-token-${suffix}`
    const connection = await prisma.commsMetaPageConnection.create({ data: {
      organizationId: organization.id, teamId: team.id, pageId, pageName: 'Harbour Books',
      instagramAccountId, instagramUsername: 'harbour.books',
      grantedScopes: ['pages_messaging', 'instagram_manage_messages'], pageTasks: ['MESSAGING'],
      connectedByUserId: member.id, subscribedAt: new Date(),
      credential: { create: {
        pageTokenCiphertext: sealSecret(META_WORKER_ENCRYPTION, pageToken, AT_REST_SECRET_PURPOSE.commsMetaCredential),
        keyVersion: 'ci-test',
      } },
    } })
    const endpointCreatedAt = new Date(Date.now() - 60 * 60 * 1000)
    const endpoint = (provider: 'facebook' | 'instagram', externalAccountId: string) =>
      prisma.commsEndpoint.create({ data: {
        organizationId: organization.id, teamId: team.id, provider, externalAccountId,
        label: provider === 'facebook' ? 'Harbour Books' : 'Harbour Books IG',
        address: provider === 'facebook' ? 'facebook.com/harbourbooks' : '@harbour.books',
        status: 'active', metaPageConnectionId: connection.id, monitorUserId: member.id,
        syncHealthCode: 'catching_up', createdAt: endpointCreatedAt,
        grants: { create: { userId: member.id, role: 'manager', grantedByUserId: member.id } },
      } })
    const facebook = await endpoint('facebook', pageId)
    const instagram = await endpoint('instagram', instagramAccountId)
    await run({
      prisma, organizationId: organization.id, teamId: team.id, memberId: member.id, connectionId: connection.id,
      pageId, instagramAccountId, pageToken, facebookEndpointId: facebook.id,
      instagramEndpointId: instagram.id, endpointCreatedAt, ...(boundUoa ? { boundUoa } : {}),
    })
  } finally {
    for (const id of await prisma.commsEndpoint.findMany({
      where: { organizationId: organization.id }, select: { id: true },
    })) {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: id.id } } })
    }
    await prisma.commsConversation.deleteMany({ where: { organizationId: organization.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: member.id } })
    await prisma.$disconnect()
  }
}

type Call = { name: keyof MetaGraphClient; input: unknown }

/** A Graph client made of plain functions that record every call. */
export const fakeWorkerMetaClient = (overrides: Partial<MetaGraphClient> = {}) => {
  const calls: Call[] = []
  const record = <K extends keyof MetaGraphClient>(name: K, fallback: MetaGraphClient[K]) =>
    ((input: unknown) => {
      calls.push({ name, input })
      return ((overrides[name] ?? fallback) as (input: unknown) => unknown)(input)
    }) as MetaGraphClient[K]
  const client: MetaGraphClient = {
    buildAuthorizeUrl: record('buildAuthorizeUrl', () => 'https://www.facebook.com/v26.0/dialog/oauth'),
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
