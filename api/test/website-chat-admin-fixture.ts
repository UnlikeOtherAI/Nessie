import { randomUUID } from 'node:crypto'
import { seedLocalOrganizationPrincipals } from './support/local-principals.js'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import Fastify, { type FastifyInstance } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage, type FileService } from '@nessie/runtime'

import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { registerCustomerCommsReplyRoutes } from '../src/routes/customer-comms-replies.js'
import { registerCustomerCommsWebsiteChatRoutes } from '../src/routes/customer-comms-website-chat.js'
import type { RouteDeps } from '../src/routes/types.js'
import { ADMIN_ORIGIN, metaRouteDeps } from './comms-meta-fixture.js'

/*
 * One organisation with a team the website chat lives in — an administrator
 * and a plain member in it — and a second team of the same organisation whose
 * folders must never be offered. Files are stored on a scratch directory, as
 * the Support agent's instructions become its canonical documents.
 */

export type WebsiteChatFixture = {
  prisma: PrismaClient
  organizationId: string
  teamId: string
  projectId: string
  adminId: string
  memberId: string
  otherTeamId: string
  otherProjectId: string
  fileService: FileService
}

export const withWebsiteChatFixture = async (run: (fixture: WebsiteChatFixture) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const storagePath = path.join(tmpdir(), `nessie-website-chat-${randomUUID()}`)
  const users: string[] = []
  const addUser = async (label: string) => {
    const user = await prisma.user.create({
      data: { email: `website-chat-${label}-${randomUUID()}@example.test`, displayName: `Website ${label}` },
    })
    users.push(user.id)
    return user.id
  }
  const organization = await prisma.organization.create({ data: { name: `Website chat ${randomUUID()}` } })
  try {
    const adminId = await addUser('admin')
    const memberId = await addUser('member')
    await prisma.organizationMember.createMany({ data: [
      { organizationId: organization.id, userId: adminId, role: 'admin' },
      { organizationId: organization.id, userId: memberId, role: 'member' },
    ] })
    await seedLocalOrganizationPrincipals(prisma, organization.id, [adminId, memberId])
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Support' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Support' } })
    await prisma.teamMember.createMany({ data: [
      { teamId: team.id, userId: adminId },
      { teamId: team.id, userId: memberId },
    ] })
    const otherProject = await prisma.project.create({ data: { organizationId: organization.id, name: 'Sales' } })
    const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Sales' } })
    await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: adminId } })
    await run({
      prisma,
      organizationId: organization.id,
      teamId: team.id,
      projectId: project.id,
      adminId,
      memberId,
      otherTeamId: otherTeam.id,
      otherProjectId: otherProject.id,
      fileService: createFileService({
        maxUploadBytes: 1024 * 1024, prisma, storage: getStorage({ localPath: storagePath, provider: 'filesystem' }),
      }),
    })
  } finally {
    await prisma.commsConversation.deleteMany({ where: { organizationId: organization.id } })
    await prisma.commsEndpoint.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
    await rm(storagePath, { force: true, recursive: true })
  }
}

/** Route deps signed in as `userId`, standing in the fixture's team with the given organisation roles. */
export const websiteChatDeps = (fixture: WebsiteChatFixture, userId: string, roles: string[] = ['admin']): RouteDeps =>
  ({ ...metaRouteDeps(fixture, userId, roles), fileService: fixture.fileService })

/** The website chat's admin routes beside the Clients endpoint list and reply routes. */
export const websiteChatApp = (fixture: WebsiteChatFixture, userId: string, roles?: string[]): FastifyInstance => {
  const app = Fastify()
  const deps = websiteChatDeps(fixture, userId, roles)
  registerCustomerCommsWebsiteChatRoutes(app, deps)
  registerCustomerCommsEndpointRoutes(app, deps)
  registerCustomerCommsReplyRoutes(app, deps, null, null)
  return app
}

/** A same-origin JSON mutation, as the admin sends it. */
export const send = (method: 'POST' | 'PATCH' | 'DELETE', url: string, body: unknown = {}) => ({
  method,
  url,
  headers: { origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
  payload: JSON.stringify(body),
})

export const createChat = async (app: FastifyInstance, body: Record<string, unknown> = { label: 'Website' }) => {
  const created = await app.inject(send('POST', '/api/comms/website-chat', body))
  if (created.statusCode !== 200) throw new Error(`create failed: ${created.body}`)
  return created.json().data.endpointId as string
}

/** A visitor's conversation on the chat, held by `assignedUserId`, with one message waiting. */
export const visitorConversation = async (
  fixture: WebsiteChatFixture,
  endpointId: string,
  assignedUserId: string | null = null,
) => {
  const conversation = await fixture.prisma.commsConversation.create({ data: {
    organizationId: fixture.organizationId, topic: 'Website chat', state: 'needs_reply',
    oldestNeedsReplyAt: new Date(Date.now() - 60_000), assignedUserId,
  } })
  const visitorId = `visitor-${randomUUID()}`
  const stream = await fixture.prisma.commsStream.create({ data: {
    endpointId, externalStreamId: visitorId, customerAddress: `web:${visitorId}`,
    conversations: { create: { conversationId: conversation.id } },
  } })
  const inbound = await fixture.prisma.commsMessage.create({ data: {
    conversationId: conversation.id, streamId: stream.id, kind: 'inbound', providerMessageId: randomUUID(),
    body: 'Dobrý den, máte otevřeno i v sobotu?', occurredAt: new Date(Date.now() - 60_000),
  } })
  return { conversation, stream, inboundId: inbound.id }
}
