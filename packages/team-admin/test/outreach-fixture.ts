import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, OutreachAudienceDefinition } from '@nessie/schemas'

import type { OutreachAuthorityCapture } from '../src/outreach/authority.js'
import {
  beginOutreachAudience,
  commitOutreachAudienceStep,
  nextOutreachAudienceStep,
} from '../src/outreach/audience.js'
import { createOutreachBatch, type OutreachBatchInput } from '../src/outreach/batch.js'
import type { OutreachScope } from '../src/outreach/errors.js'
import { outreachAudienceProgress } from '../src/outreach/rows.js'

if (!process.env.DATABASE_URL) throw new Error('Outreach database tests require DATABASE_URL')

/**
 * One local organisation with one team, a person granted on an SMS and an
 * email channel, and the database cleaned up after. The UOA capture is the
 * one seam replaced: the authority epoch is what is under test, not sign-in.
 */
export const outreachFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Outreach ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Outreach', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Front desk', projectId: project.id } })
  const otherTeam = await prisma.team.create({ data: { name: 'Elsewhere', projectId: project.id } })
  const user = await prisma.user.create({ data: { displayName: 'Sender', email: `${randomUUID()}@example.test` } })
  const endpoint = (provider: 'email' | 'sms', teamId = team.id) => prisma.commsEndpoint.create({ data: {
    address: provider === 'sms' ? '+447700900100' : 'desk@example.test', externalAccountId: randomUUID(),
    label: provider === 'sms' ? 'Front desk SMS' : 'Front desk mail', organizationId: organization.id, provider,
    status: 'active', teamId } })
  const sms = await endpoint('sms')
  const email = await endpoint('email')
  for (const channel of [sms, email]) {
    await prisma.commsEndpointGrant.create({ data: { endpointId: channel.id, grantedByUserId: user.id,
      role: 'responder', userId: user.id } })
  }
  const scope: OutreachScope = { organizationId: organization.id, teamId: team.id, userId: user.id }
  t.after(async () => {
    const batches = await prisma.outreachBatch.findMany({ where: { organizationId: organization.id },
      select: { id: true } })
    await prisma.queueJob.deleteMany({ where: { OR: batches.map((batch) => ({
      idempotencyKey: { startsWith: `outreach-send:${batch.id}` } })) } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const capture: OutreachAuthorityCapture = async () =>
    ({ decision: { status: 'allowed' }, origin: { fixture: 'origin' } }) as Awaited<ReturnType<OutreachAuthorityCapture>>
  const actorContext = { fixture: 'actor' } as unknown as AuthorizedActionContext

  /**
   * A batch whose audience is a set of plain addresses, read to the end as the fixture's person.
   * `storedOnWhatsApp` is for the batches that already sit on a WhatsApp channel: a new one is
   * refused, so it is made by SMS from a template and then stored on that channel.
   */
  const readyBatch = async (
    input: Partial<OutreachBatchInput> & { audience: OutreachAudienceDefinition },
    storedOnWhatsApp?: string,
  ) => {
    const created = await createOutreachBatch(prisma, scope, { body: 'Hi {{first_name}}, the room is closed.',
      endpointId: sms.id, name: 'Saturday closure', purpose: 'service', ...input }, { status: 'draft' })
    if (storedOnWhatsApp) {
      await prisma.outreachBatch.update({ where: { id: created.id },
        data: { channel: 'whatsapp', endpointId: storedOnWhatsApp, translate: false } })
    }
    let batch = await beginOutreachAudience(prisma, scope, created.id, null)
    for (;;) {
      const progress = outreachAudienceProgress(batch)!
      const step = await nextOutreachAudienceStep(prisma, batch, progress, 50)
      if (step.kind === 'done') {
        return commitOutreachAudienceStep(prisma, scope, batch.id, { ...progress, revision: batch.revision },
          { candidates: [], looked: 0, next: null, noAddress: 0, restricted: 0 })
      }
      if (step.kind !== 'direct') throw new Error('readyBatch reads plain addresses only')
      batch = await commitOutreachAudienceStep(prisma, scope, batch.id, { ...progress, revision: batch.revision },
        { candidates: step.candidates, looked: step.candidates.length, next: step.next, noAddress: 0, restricted: 0 })
    }
  }

  return { actorContext, capture, email, organization, otherTeam, prisma, readyBatch, scope, sms, team, user }
}
