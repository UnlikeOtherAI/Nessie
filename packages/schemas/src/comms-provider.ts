import { z } from 'zod'

/**
 * The one provider vocabulary; every Clients record that names a provider uses
 * it. A module of its own so the conversation and contact records can both
 * read it without importing each other.
 */
// `imessage` is always an owner-only channel: iMessage on its owner's Mac (docs/standards/imessage.md).
export const CommsEndpointProviderSchema = z.enum(['email', 'whatsapp', 'instagram', 'facebook', 'sms', 'web', 'imessage'])
export type CommsEndpointProvider = z.infer<typeof CommsEndpointProviderSchema>
