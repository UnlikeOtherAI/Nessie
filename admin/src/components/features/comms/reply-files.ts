import type { CommsEndpointProvider } from '@nessie/schemas'

/**
 * Which channels send a person's files: email as MIME attachments, a
 * Facebook Page by Meta's attachment upload. Instagram and SMS take a file
 * only by a public link, which Nessie does not mint, so they offer no
 * paperclip at all (docs/standards/clients-meta-channels.md → "Sending").
 */
export const providerSendsFiles = (provider: CommsEndpointProvider | undefined): boolean =>
  provider === 'email' || provider === 'facebook'
