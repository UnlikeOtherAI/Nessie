import { ApiClientError } from '@nessie/client-core'
import { toChannelSlug } from '@nessie/schemas'
import { formErrorMessage } from '../../facades/forms/form-errors'

/**
 * Canonical channel name on submit/blur: trims leading and trailing hyphens
 * while `toChannelNameInput` keeps mid-typing hyphens usable in the field.
 */
export const normalizeChannelNameForSubmit = (value: string): string =>
  toChannelSlug(value).replace(/^-+|-+$/g, '')

export const isDuplicateChannelError = (error: unknown): boolean =>
  error instanceof ApiClientError
  && (error.status === 409 || error.code === 'CHANNEL_SLUG_CONFLICT')

export const createChannelErrorMessage = (
  error: unknown,
  copy: { alreadyExists: string; fallback: string },
): string => (
  isDuplicateChannelError(error)
    ? copy.alreadyExists
    : formErrorMessage(error, copy.fallback)
)
