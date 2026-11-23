import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { admitAttachmentRead, type AttachmentReadContext } from '../../src/run/pa-tools/attachment-read-access.js'
import { admitLocalActor, runDatabaseTest } from './support.js'

/*
 * A picture an agent saved from a public web address (`web_picture_save`,
 * docs/standards/travel-search.md) is public: reading it records no
 * disclosure source, so an email to the agent's subscribers that shows it waits
 * for nobody's Send. A person's own upload is still their private material.
 */
runDatabaseTest('a picture saved from the web restricts nobody; the person\'s own upload is theirs', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `web-picture-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { displayName: 'Parent', email: `${randomUUID()}@example.test` } })
  try {
    const project = await prisma.project.create({ data: { name: 'Home', organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: 'Home', projectId: project.id } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'admin', userId: user.id } })
    await prisma.teamMember.create({ data: { role: 'admin', teamId: team.id, userId: user.id } })
    const channel = await prisma.channel.create({ data: { label: 'Atlas', organizationId: organization.id,
      projectId: project.id, slug: `atlas-${randomUUID()}`, teamId: team.id, type: 'standard', visibility: 'private' } })
    const file = (filename: string) => prisma.attachment.create({ data: { filename, kind: 'image', mime: 'image/jpeg',
      organizationId: organization.id, sizeBytes: 1n, storageKey: `web-picture/${randomUUID()}`, uploaderId: user.id } })
    const saved = await file('alicante.jpg')
    await prisma.webPicture.create({ data: { attachmentId: saved.id, organizationId: organization.id,
      sourceUrl: 'https://images.kiwi.com/photos/600x600/alicante_es.jpg' } })
    const own = await file('passport.jpg')

    const actorContext = await admitLocalActor(prisma, {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: user.id, actorType: 'user', roles: ['admin'] },
      tenant: { organizationId: organization.id, teamId: team.id },
    } as AuthorizedActionContext)
    const read = async (attachmentId: string) => {
      const consumedSources = createConsumedSourceSink()
      const context = { actorContext, channel: { ...channel, owningTeamId: team.id }, consumedSources,
        prisma } as unknown as AttachmentReadContext
      await admitAttachmentRead(context, await prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } }))
      return consumedSources.list().map((scope) => `${scope.scopeType}:${scope.scopeId}`)
    }
    assert.deepEqual(await read(saved.id), [], 'a picture from a public address records nothing')
    assert.deepEqual(await read(own.id), [`user:${user.id}`], 'the person\'s own file is their private material')
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
