import type { FastifyReply } from 'fastify'

import { sendApiError } from '../../../lib/api.js'
import type { ContactStanding } from './access.js'

/**
 * A refusal a contact service names (contact-identities/api.md §3). Services
 * throw it; routes answer it with its status, code and details, so no rule is
 * restated between the two.
 */
export class ContactActionError extends Error {
  override readonly name = 'ContactActionError'

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export const contactForbidden = (standing: ContactStanding): ContactActionError =>
  new ContactActionError(403, 'CONTACT_FORBIDDEN', standing.missing.length > 0
    ? `Only a manager of ${standing.missing.map((endpoint) => endpoint.label).join(', ')} can change this contact.`
    : 'Only a manager of the contact’s channels can change this contact.', { endpoints: standing.missing })

export const contactNotFound = (): ContactActionError =>
  new ContactActionError(404, 'CONTACT_NOT_FOUND', 'Contact not found')

export const contactMerged = (survivorId: string): ContactActionError =>
  new ContactActionError(409, 'CONTACT_MERGED', 'This contact was merged into another', { survivorId })

export const contactChanged = (): ContactActionError =>
  new ContactActionError(409, 'CONTACT_CHANGED', 'The contact changed; reload it')

export const suggestionNotFound = (): ContactActionError =>
  new ContactActionError(404, 'SUGGESTION_NOT_FOUND', 'Suggestion not found')

export const sendContactActionError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof ContactActionError)) return false
  sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
  return true
}
