import type { NewsletterRecipientFilter, NewsletterSignupFilter } from '@nessie/schemas'

/**
 * Newsletter (docs/standards/newsletter.md): everything sits under one root,
 * so a send, a schedule or a settings change refreshes the lists, the open
 * campaign and its report together.
 */
export const commsNewsletterKeys = {
  agents: () => ['comms-newsletter', 'agents'] as const,
  all: ['comms-newsletter'] as const,
  campaign: (id: string) => ['comms-newsletter', 'campaign', id] as const,
  sendAuthorization: (id: string) => ['comms-newsletter', 'campaign', id, 'send-authorization'] as const,
  campaigns: () => ['comms-newsletter', 'campaigns'] as const,
  /** One signup form, with how its signups stand. */
  form: (id: string) => ['comms-newsletter', 'forms', id] as const,
  forms: () => ['comms-newsletter', 'forms', 'list'] as const,
  /** Everything under the signup forms: the list, each form and its signups, so one write refreshes them together. */
  formsRoot: () => ['comms-newsletter', 'forms'] as const,
  recipients: (id: string, filter: NewsletterRecipientFilter, query: string) =>
    ['comms-newsletter', 'campaign', id, 'recipients', filter, query] as const,
  record: (recordId: string) => ['comms-newsletter', 'record', recordId] as const,
  report: (id: string) => ['comms-newsletter', 'campaign', id, 'report'] as const,
  senders: () => ['comms-newsletter', 'senders'] as const,
  settings: () => ['comms-newsletter', 'settings'] as const,
  subscriberAlerts: () => ['comms-newsletter', 'subscriber-alerts'] as const,
  subscriberAlertAgents: () => ['comms-newsletter', 'subscriber-alerts', 'agents'] as const,
  signupProperties: () => ['comms-newsletter', 'signup-properties'] as const,
  signups: (formId: string, filter: NewsletterSignupFilter, query: string) =>
    ['comms-newsletter', 'forms', formId, 'signups', filter, query] as const,
  templates: () => ['comms-newsletter', 'templates'] as const,
}
