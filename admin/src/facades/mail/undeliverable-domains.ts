import { ApiClientError } from '@nessie/client-core'
import { MailUndeliverableDomainSchema } from '@nessie/schemas'

/** The domains a send was refused for, because they cannot receive email. Nothing was sent. */
export const undeliverableDomains = (cause: unknown): string[] => {
  if (!(cause instanceof ApiClientError) || cause.code !== 'RECIPIENT_DOMAIN_UNREACHABLE') return []
  const parsed = MailUndeliverableDomainSchema.array()
    .safeParse((cause.details as { domains?: unknown } | null | undefined)?.domains)
  return parsed.success ? parsed.data.map(({ domain }) => domain) : []
}
