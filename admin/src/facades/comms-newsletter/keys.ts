import type { NewsletterRecipientFilter } from '@nessie/schemas'

/**
 * Newsletter (docs/standards/newsletter.md): everything sits under one root,
 * so a send, a schedule or a settings change refreshes the lists, the open
 * campaign and its report together.
 */
export const commsNewsletterKeys = {
  agents: () => ['comms-newsletter', 'agents'] as const,
  all: ['comms-newsletter'] as const,
  campaign: (id: string) => ['comms-newsletter', 'campaign', id] as const,
  campaigns: () => ['comms-newsletter', 'campaigns'] as const,
  recipients: (id: string, filter: NewsletterRecipientFilter, query: string) =>
    ['comms-newsletter', 'campaign', id, 'recipients', filter, query] as const,
  record: (authorityId: string, recordId: string) => ['comms-newsletter', 'record', authorityId, recordId] as const,
  report: (id: string) => ['comms-newsletter', 'campaign', id, 'report'] as const,
  senders: () => ['comms-newsletter', 'senders'] as const,
  settings: () => ['comms-newsletter', 'settings'] as const,
  templates: () => ['comms-newsletter', 'templates'] as const,
}
