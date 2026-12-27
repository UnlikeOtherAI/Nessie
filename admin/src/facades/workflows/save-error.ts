import { ApiClientError } from '@nessie/client-core'
import i18n from '../../i18n/i18n'
import { WorkflowCanvasStructureError } from '../../lib/workflow-designer/graph-serialization'
import { formErrorMessage } from '../forms/form-errors'

/** Only a versioned update can be retried after an uncertain transport result. */
export const retryableWorkflowSave = (error: unknown): boolean => error instanceof ApiClientError
  ? error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500
  : error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')

/**
 * Turn any workflow save error (structure error, server-side validation error,
 * or transport failure) into a concrete message for the designer alert banner.
 */
export const extractWorkflowSaveError = (error: unknown, fallback: string): string => {
  if (error instanceof WorkflowCanvasStructureError) {
    return error.message
  }
  const code = (error as { code?: string } | null)?.code
  if (
    code === 'WORKFLOW_TEMPLATE_INVALID'
    && error instanceof Error
    && error.message.trim().length > 0
  ) {
    return error.message.trim()
  }
  if (error instanceof ApiClientError && error.status === 400) {
    const details = error.details as
      | { fieldErrors?: Record<string, string[] | undefined>; formErrors?: string[] }
      | undefined
    const detailMessages = [
      ...(details?.formErrors ?? []),
      ...Object.values(details?.fieldErrors ?? {}).flatMap((entries) => entries ?? []),
    ].filter((entry) => typeof entry === 'string' && entry.trim().length > 0)
    if (detailMessages.length > 0) {
      return detailMessages.join(' ')
    }
    if (error.message.trim().length > 0 && error.message !== 'Invalid request payload') {
      return error.message.trim()
    }
  }
  // Saving a template is owner/admin-only on the server (`requireWorkflowAdmin`),
  // which answers 403 FORBIDDEN. Say what is needed rather than the generic "no
  // permission" line. Another 403 (revoked access, a policy) keeps its own message.
  if (error instanceof ApiClientError && error.status === 403 && error.code === 'FORBIDDEN') {
    return i18n.t('adminAccessRequired', { ns: 'common' })
  }
  return formErrorMessage(error, fallback)
}
