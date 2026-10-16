/**
 * A refusal a contact service names (contact-identities/api.md §3). Services
 * throw it; the contact HTTP adapter maps it to the existing status and API
 * envelope.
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

export const contactNotFound = (): ContactActionError =>
  new ContactActionError(404, 'CONTACT_NOT_FOUND', 'Contact not found')

export const contactMerged = (survivorId: string): ContactActionError =>
  new ContactActionError(409, 'CONTACT_MERGED', 'This contact was merged into another', { survivorId })

export const contactChanged = (): ContactActionError =>
  new ContactActionError(409, 'CONTACT_CHANGED', 'The contact changed; reload it')

export const suggestionNotFound = (): ContactActionError =>
  new ContactActionError(404, 'SUGGESTION_NOT_FOUND', 'Suggestion not found')
