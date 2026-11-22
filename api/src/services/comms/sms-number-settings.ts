import { z } from 'zod'
import {
  reconcileSmsNumberRouting, reconcileSmsRelease, requireSmsNumberOperationTeam, resumeSmsNumberRouting, SmsDomainError,
  type SmsActor, type SmsDomainDeps,
} from '@nessie/team-admin'

export const SmsNumberId = z.string().uuid()
export const SmsNumberRevisionInput = z.object({ revision: z.number().int().nonnegative() }).strict()
export const SmsNumberKeyInput = SmsNumberRevisionInput.extend({ idempotencyKey: z.string().uuid() })
export const SmsNumberSettingsInput = SmsNumberRevisionInput.extend({
  name: z.string(), description: z.string(), teamId: z.string().uuid().nullable(),
})
export const SmsNumberPauseInput = SmsNumberRevisionInput.extend({ paused: z.boolean() })
export const SmsNumberMessagingInput = SmsNumberKeyInput.extend({
  smartEncoding: z.boolean(), validityPeriod: z.number().int().min(1).max(36000),
})
export const SmsNumberDestinationInput = SmsNumberRevisionInput.extend({
  country: z.string().regex(/^[A-Z]{2}$/), enabled: z.boolean(),
})

export const recoverSmsNumberOperation = async (sms: SmsDomainDeps, actor: SmsActor,
  input: { operationId: string; action: 'resume' | 'reconcile' }) => {
  const operation = await sms.prisma.smsOperation.findFirst({ where: {
    id: input.operationId, organizationId: actor.organizationId,
    kind: { in: ['routing', 'release'] },
  }, select: { id: true, kind: true, numberId: true, createdAt: true, input: true } })
  if (!operation) throw new SmsDomainError('NOT_FOUND', 404)
  if (operation.kind === 'routing') return input.action === 'resume'
    ? resumeSmsNumberRouting(sms, actor, operation.id)
    : reconcileSmsNumberRouting(sms, actor, operation.id)
  if (input.action === 'resume') {
    await requireSmsNumberOperationTeam(sms.prisma, actor, operation)
    throw new SmsDomainError('RESUME_UNAVAILABLE')
  }
  return { state: await reconcileSmsRelease(sms, actor, operation.id) }
}
