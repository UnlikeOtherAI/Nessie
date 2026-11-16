import type { Prisma } from '@prisma/client'
import { queueUserAlertDelivery } from '@nessie/runtime'

const DECISIONS: readonly string[] = ['approved', 'rejected', 'expired']

/**
 * Tell the person who submitted a number application that the provider decided it: once per application and
 * decision, in the transaction that records the new status, whether a sweep, Check status or a provider callback
 * saw it first. A status that is not a decision, or no change, writes nothing.
 */
export const alertSmsApplicationDecision = async (tx: Prisma.TransactionClient, input: {
  applicationId: string; country: string; previous: string; status: string
}) => {
  if (input.previous === input.status || !DECISIONS.includes(input.status)) return
  const submission = await tx.smsOperation.findFirst({ where: { applicationId: input.applicationId,
    kind: 'submission' }, orderBy: { createdAt: 'desc' }, select: { actorUserId: true, organizationId: true } })
  if (!submission?.actorUserId) return
  await queueUserAlertDelivery(tx, await tx.userAlert.createManyAndReturn({ data: [{
    organizationId: submission.organizationId, userId: submission.actorUserId, kind: 'sms_application_decision',
    smsApplicationId: input.applicationId,
    eventKey: `sms-application-decision:${input.applicationId}:${input.status}`,
    metadata: { applicationId: input.applicationId, country: input.country, status: input.status },
  }], skipDuplicates: true, select: { id: true } }))
}
