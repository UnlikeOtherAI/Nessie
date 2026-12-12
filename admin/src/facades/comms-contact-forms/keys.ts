import type { ContactFormSubmissionFilter } from '@nessie/schemas'

/** Contact forms: everything under one root, so one write refreshes the list, the form and its messages. */
export const contactFormKeys = {
  all: ['comms-contact-forms'] as const,
  form: (id: string) => ['comms-contact-forms', id] as const,
  forms: () => ['comms-contact-forms', 'list'] as const,
  submissions: (formId: string, filter: ContactFormSubmissionFilter, query: string) =>
    ['comms-contact-forms', formId, 'submissions', filter, query] as const,
}
