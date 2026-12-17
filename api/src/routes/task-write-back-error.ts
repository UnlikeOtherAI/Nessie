import { sendApiError } from '../lib/api.js'

/**
 * A ticket move or source refusal, in words that name the remedy. Synchronous by design: the
 * drag snaps back with the reason rather than a toast contradicting a board
 * the reader has already moved on from.
 */
export const sendWriteBackError = (
  reply: Parameters<typeof sendApiError>[0],
  result: { error: string; detail?: string; code?: string },
): boolean => {
  switch (result.error) {
    case 'LIVE_VERIFICATION_REQUIRED':
      sendApiError(reply, 409, result.error, 'Done is available after the live check passes.')
      return true
    case 'SOURCE_READ_ONLY':
      sendApiError(reply, 409, 'SOURCE_READ_ONLY', result.detail ?? 'That source is read only.')
      return true
    case 'SOURCE_REJECTED':
      sendApiError(
        reply,
        409,
        'SOURCE_REJECTED',
        result.detail ?? 'The provider refused that change.',
      )
      return true
    case 'ASSIGNEE_NOT_LINKED':
      sendApiError(
        reply,
        409,
        'ASSIGNEE_NOT_LINKED',
        result.detail ?? 'That assignee is not linked to a provider account.',
      )
      return true
    case 'SOURCE_UNAVAILABLE':
      sendApiError(
        reply,
        502,
        'SOURCE_UNAVAILABLE',
        result.detail ?? 'The provider could not be reached.',
      )
      return true
    default:
      return false
  }
}
