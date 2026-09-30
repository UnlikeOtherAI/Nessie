import type { PrismaClient } from '@prisma/client'
import { assertAdmittedCallCancellationTarget } from '@nessie/runtime'
import type { UserPreferences } from '@nessie/schemas'

import { readWorkerNotificationPreferences } from '../authority/notification-recipients.js'
import { runWithFreshWorkerClaim } from '../authority/claim-context.js'
import { shouldSuppressPushForPreferences } from './push-preferences.js'

export type PushRecipientAdmission =
  | {
    kind: 'human'
    preferenceKind: Parameters<typeof shouldSuppressPushForPreferences>[2]
    revalidateRecipient: (userId: string) => Promise<boolean>
  }
  | { kind: 'call_cancellation'; callId: string; revision: number }

export type PushRecipientSettings =
  | { kind: 'human'; preferences: UserPreferences }
  | { kind: 'call_cancellation' }

/** Each endpoint and retry needs a fresh original claim and current recipient permission. */
export const preparePushRecipient = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  userId: string,
  admission: PushRecipientAdmission,
  now: Date,
): Promise<PushRecipientSettings | null> => {
  if (admission.kind === 'call_cancellation') {
    const allowed = await runWithFreshWorkerClaim(() => assertAdmittedCallCancellationTarget(prisma, {
      callId: admission.callId, userId, revision: admission.revision,
    }))
    return allowed ? { kind: 'call_cancellation' } : null
  }
  const preferences = await readWorkerNotificationPreferences(userId)
  if (!preferences || shouldSuppressPushForPreferences(preferences, now, admission.preferenceKind)) return null
  const allowed = await runWithFreshWorkerClaim(() => admission.revalidateRecipient(userId))
  return allowed ? { kind: 'human', preferences } : null
}

export const authorizePushRecipient = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  userId: string,
  admission: PushRecipientAdmission,
  now: Date,
): Promise<boolean> => await preparePushRecipient(prisma, userId, admission, now) !== null
