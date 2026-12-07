import { z } from 'zod'
import type { FileService } from '@nessie/runtime'
import {
  reconcileSmsAcquisition, reconcileSmsLegalAddress, resumeSmsApplicationSubmission,
  reconcileSmsNumberRouting, reconcileSmsRelease, requireSmsNumberOperationTeam, resumeSmsNumberRouting, SmsDomainError,
  type SmsActor, type SmsDomainDeps,
} from '@nessie/team-admin'
import { requireSmsAcquisitionVisibility } from './sms-administration-payments.js'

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

export const recoverSmsNumberOperation = async (sms: SmsDomainDeps, actor: SmsActor, files: FileService,
  input: { operationId: string; action: 'resume' | 'reconcile' }, requirePaidRecovery?: () => void) => {
  const operation = await sms.prisma.smsOperation.findFirst({ where: {
    id: input.operationId, organizationId: actor.organizationId,
    ...(actor.numberTeamId ? { kind: { in: ['submission', 'routing', 'release', 'acquire', 'address'] } } : {}),
  }, select: { id: true, kind: true, numberId: true, createdAt: true, input: true } })
  if (!operation) throw new SmsDomainError('NOT_FOUND', 404)
  if (operation.kind === 'submission') {
    return resumeSmsApplicationSubmission(sms, actor, files, operation.id, input.action === 'reconcile')
  }
  if (operation.kind === 'routing') return input.action === 'resume'
    ? resumeSmsNumberRouting(sms, actor, operation.id)
    : reconcileSmsNumberRouting(sms, actor, operation.id)
  if (operation.kind === 'acquire') {
    await requireSmsAcquisitionVisibility(sms, operation.numberId, actor.numberTeamId)
    if (input.action === 'resume') throw new SmsDomainError('RESUME_UNAVAILABLE')
    const state = await reconcileSmsAcquisition(sms, actor, operation.id, async () => {
      await requireSmsAcquisitionVisibility(sms, operation.numberId, actor.numberTeamId)
      requirePaidRecovery?.()
    })
    await requireSmsAcquisitionVisibility(sms, operation.numberId, actor.numberTeamId)
    return { state }
  }
  if (input.action === 'resume') {
    if (operation.kind === 'release') await requireSmsNumberOperationTeam(sms.prisma, actor, operation)
    throw new SmsDomainError('RESUME_UNAVAILABLE')
  }
  if (operation.kind === 'release') return { state: await reconcileSmsRelease(sms, actor, operation.id) }
  if (operation.kind === 'address') {
    const address = await sms.prisma.smsAddress.findFirst({ where: {
      operationId: operation.id, business: { organizationId: actor.organizationId },
    }, select: { id: true } })
    if (!address) throw new SmsDomainError('NOT_FOUND', 404)
    return { id: (await reconcileSmsLegalAddress(sms, actor, address.id)).id }
  }
  throw new SmsDomainError('RECONCILIATION_UNAVAILABLE')
}
