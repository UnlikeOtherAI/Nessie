import {
  createSmsLegalAddress, ownSmsApplication, SmsDomainError, type CommsSmsRuntime, type SmsActor,
} from '@nessie/team-admin'

export const createSmsApplicationAddress = async (sms: CommsSmsRuntime, actor: SmsActor, applicationId: string,
  body: Parameters<typeof createSmsLegalAddress>[2]['details'] & { idempotencyKey: string }) => {
  const application = await sms.prisma.smsApplication.findFirst({ where: {
    id: applicationId, business: { organizationId: actor.organizationId },
  } })
  if (!application) throw new SmsDomainError('NOT_FOUND', 404)
  const { idempotencyKey, ...details } = body
  const address = await createSmsLegalAddress(sms, actor, { businessId: application.businessId,
    idempotencyKey, details })
  return { id: address.id, operationId: address.operationId, state: address.state }
}

export const startSmsApplicationVerification = async (sms: CommsSmsRuntime, actor: SmsActor,
  applicationId: string, revision: number): Promise<{ url: string; expiresAt: string }> => {
  const application = await ownSmsApplication(sms.prisma, actor, applicationId)
  if (application.revision !== revision) throw new SmsDomainError('REVISION_CHANGED')
  // The review UI has a mock handoff. Production has no verified carrier capability.
  throw new SmsDomainError('HOSTED_IDENTITY_UNAVAILABLE', 503)
}
