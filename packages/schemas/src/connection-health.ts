import { z } from 'zod'

/**
 * Why a person's own mail or calendar connection stopped working, named by
 * its remedy (docs/standards/capability-health-alerts.md → "A person's mail
 * and calendar"). Absent means it works.
 *
 * - `sign_in_again`: the provider refused the saved sign-in, or the mailbox's
 *   password stopped working. The remedy is to reconnect it.
 * - `calendar_not_allowed`: the account still signs in, but the provider
 *   refuses to let Nessie read its calendar. The remedy is to allow the
 *   calendar again.
 */
export const CONNECTION_HEALTH_REASONS = ['sign_in_again', 'calendar_not_allowed'] as const
export const ConnectionHealthReasonSchema = z.enum(CONNECTION_HEALTH_REASONS)
export type ConnectionHealthReason = z.infer<typeof ConnectionHealthReasonSchema>

/** Which store the connection lives in: a Google or Microsoft account, or a mailbox by address and password. */
export const CONNECTION_HEALTH_SOURCES = ['comms', 'mailbox'] as const
export const ConnectionHealthSourceSchema = z.enum(CONNECTION_HEALTH_SOURCES)
export type ConnectionHealthSource = z.infer<typeof ConnectionHealthSourceSchema>

/** One bell row per connection and health revision: `connection-health:<source>:<id>:<revision>`. */
export const connectionHealthAlertKey = (
  source: ConnectionHealthSource,
  connectionId: string,
  healthRevision: number,
): string => `connection-health:${source}:${connectionId}:${healthRevision}`

/** What a `connection_health` row carries for its words: which connection, and why. */
export const ConnectionHealthAlertMetadataSchema = z.object({
  source: ConnectionHealthSourceSchema,
  reason: ConnectionHealthReasonSchema,
  /** `google`, `microsoft` or `mailbox`, so the words can name the provider. */
  provider: z.enum(['google', 'microsoft', 'mailbox']),
  /** The account's own address, shown to its owner alone. */
  account: z.string().max(320),
}).strict()
export type ConnectionHealthAlertMetadata = z.infer<typeof ConnectionHealthAlertMetadataSchema>
