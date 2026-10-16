/**
 * A refusal a contact service names (contact-identities/api.md §3). Services
 * throw it; the contact HTTP adapter maps it to the existing status and API
 * envelope.
 */
export class ContactActionError extends Error {
  override readonly name = 'ContactActionError'

  constructor(
    readonly code: ContactActionCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export type ContactActionCode =
  | 'CONTACT_AGENT_FORBIDDEN'
  | 'CONTACT_ASSIGNMENT_CHANGED'
  | 'CONTACT_ASSIGNMENT_CONFLICT'
  | 'CONTACT_CHANGED'
  | 'CONTACT_FORBIDDEN'
  | 'CONTACT_LAST_IDENTITY'
  | 'CONTACT_LIST_LIMIT'
  | 'CONTACT_LIST_NAME_TAKEN'
  | 'CONTACT_LIST_NOT_FOUND'
  | 'CONTACT_MERGED'
  | 'CONTACT_NOT_FOUND'
  | 'CONTACT_REQUEST_REUSED'
  | 'CONTACT_SCOPE_MISMATCH'
  | 'CONTACT_TARGET_AMBIGUOUS'
  | 'CRM_AUTHORITY_CHANGED'
  | 'CRM_CHOICE_REQUIRED'
  | 'CRM_SCOPE_NOT_FOUND'
  | 'CRM_UNAVAILABLE'
  | 'CUSTOMER_NOT_FOUND'
  | 'MERGE_ALREADY_UNMERGED'
  | 'NOT_FOUND'
  | 'SUGGESTION_NOT_FOUND'
  | 'VALIDATION_ERROR'

export const contactNotFound = (): ContactActionError =>
  new ContactActionError('CONTACT_NOT_FOUND', 'Contact not found')

export const contactMerged = (survivorId: string): ContactActionError =>
  new ContactActionError('CONTACT_MERGED', 'This contact was merged into another', { survivorId })

export const contactChanged = (): ContactActionError =>
  new ContactActionError('CONTACT_CHANGED', 'The contact changed; reload it')

export const suggestionNotFound = (): ContactActionError =>
  new ContactActionError('SUGGESTION_NOT_FOUND', 'Suggestion not found')
