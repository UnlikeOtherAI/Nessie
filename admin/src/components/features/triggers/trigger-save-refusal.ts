import { ApiClientError } from '@nessie/client-core'
import type { InternalEventName } from '@nessie/schemas'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import { groupDocumentRefusals } from './document-trigger-form'
import { groupInternalEventRefusals } from './internal-event-form'
import { groupTicketRefusals } from './ticket-trigger-form'
import type { TriggerFieldErrors } from './trigger-refusals'
import { emailTriggerSetupErrorKeys } from './useEmailTriggerSave'

/**
 * What the trigger editor shows when the server refuses a save: the fields
 * each refusal is about, the form's own line, and whether the person must
 * join the destination room first. Kept out of `TriggerEditorDialog` so the
 * dialog holds the form and this holds the words.
 */
export type TriggerSaveRefusal = {
  fieldErrors: TriggerFieldErrors | null
  formError: string
  joinRequired: boolean
}

export const triggerSaveRefusal = (error: unknown, input: {
  catalogueEventName: InternalEventName | null
  isDocumentTrigger: boolean
  isEmail: boolean
  t: (key: string) => string
}): TriggerSaveRefusal => {
  const { t } = input
  if (error instanceof ApiClientError && error.code === 'BOARD_RESEARCH_AUTHORITY_REFUSED') {
    const detail = error.details && typeof error.details === 'object'
      ? error.details as Record<string, unknown> : {}
    const key = detail.reason === 'unavailable' ? 'ticket.research.authorityUnavailable'
      : detail.reason === 'missing' ? 'ticket.research.authorityMissing' : 'ticket.research.authorityRefused'
    return { fieldErrors: { boardResearch: t(key) }, formError: t('errors.fixMarkedFields'), joinRequired: false }
  }
  if (error instanceof ApiClientError && error.code === 'TRIGGER_CONFIG_REFUSED') {
    // Field by field, where the person has to change it.
    const refused = input.isDocumentTrigger
      ? groupDocumentRefusals(error.details)
      : input.catalogueEventName
        ? groupInternalEventRefusals(error.details, input.catalogueEventName)
        : groupTicketRefusals(error.details)
    return {
      fieldErrors: refused.fields,
      formError: refused.rest.length > 0 ? refused.rest.join(' ') : t('errors.fixMarkedFields'),
      joinRequired: false,
    }
  }
  const emailErrorKey = input.isEmail && error instanceof ApiClientError && error.code
    ? emailTriggerSetupErrorKeys[error.code] : undefined
  return {
    fieldErrors: null,
    formError: emailErrorKey ? t(emailErrorKey) : formErrorMessage(error, t('errors.saveFailed')),
    joinRequired: input.isEmail && error instanceof ApiClientError
      && error.code === 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED',
  }
}
