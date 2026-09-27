import type { DeepWaterPendingActionErrorCode } from '@nessie/schemas'
import i18n from '../../../i18n/i18n'
import enGB from '../../../i18n/locales/en-GB/deepWater.json'

/** Localised DeepWater presentation copy for pure helpers outside React. */
export const deepWaterText = (
  key: string,
  values: Record<string, string | number> = {},
): string => {
  if (i18n.isInitialized) return i18n.t(key, { ns: 'deepWater', ...values })
  const template = key.split('.').reduce<unknown>(
    (value, segment) => value && typeof value === 'object'
      ? (value as Record<string, unknown>)[segment]
      : undefined,
    enGB,
  )
  if (typeof template !== 'string') return key
  return Object.entries(values).reduce(
    (copy, [name, value]) => copy.replaceAll(`{{${name}}}`, String(value)),
    template,
  )
}

const pendingActionKeys: Record<DeepWaterPendingActionErrorCode, string> = {
  busy: 'brief.busyReply',
  revision_conflict: 'brief.changed',
  not_ready: 'brief.notReady',
  brief_limit: 'errors.pendingAction.briefLimit',
  message_limit: 'errors.pendingAction.messageLimit',
  budget_exceeded: 'errors.pendingAction.budgetExceeded',
  forbidden: 'errors.pendingAction.forbidden',
  identity_required: 'errors.pendingAction.identityRequired',
  not_drafting: 'brief.notEditable',
  rejected: 'errors.pendingAction.rejected',
  unavailable: 'errors.pendingAction.unavailable',
}

/** A persisted action failure is addressed by its stable code, never its stored English prose. */
export const pendingActionCopy = (code: DeepWaterPendingActionErrorCode): string =>
  deepWaterText(pendingActionKeys[code])

const cancelFailureKeys: Partial<Record<DeepWaterPendingActionErrorCode, string>> = {
  unavailable: 'errors.cancelFailure.unavailable',
  identity_required: 'errors.cancelFailure.identityRequired',
  not_ready: 'errors.cancelFailure.notReady',
  forbidden: 'errors.cancelFailure.forbidden',
}

export const cancelFailureCopy = (code: DeepWaterPendingActionErrorCode): string =>
  deepWaterText(cancelFailureKeys[code] ?? 'errors.cancelFailure.other')
