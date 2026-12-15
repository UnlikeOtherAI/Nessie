import type {
  MailboxConnectionScope,
  MailboxDiscoveryResult,
  MailboxTransportSecurity,
} from '../../../lib/api-client'
import type { MailboxLeg } from './mailbox-onboarding'

/**
 * The connect form's values and what a typed value becomes on the wire. Kept
 * apart from the hook that drives the screens, because this is the rule for
 * what is posted: nothing a person did not state.
 */

/**
 * Ports and transports are strings, and they start empty.
 *
 * Empty has to be expressible, because the route treats a present field as an
 * instruction: a port input defaulted to 993 posts 993, the server cannot tell
 * that from a chosen value, and the sweep it would otherwise have run never
 * happens. That is not hypothetical — the browser suite caught exactly this,
 * with the leg step posting a 587 nobody had typed.
 *
 * So blank means "work it out" on every screen, the advanced form included.
 * That also makes the advanced form a genuine superset rather than an
 * alternative: somebody who knows only their hostname can give just that.
 */
export type FormValues = {
  address: string
  imapHost: string
  imapPort: string
  imapSecurity: MailboxTransportSecurity | ''
  label: string
  password: string
  server: string
  smtpHost: string
  smtpPort: string
  smtpSecurity: MailboxTransportSecurity | ''
  teamId: string
  username: string
}

export type DiscoveryCacheEntry = {
  key: string
  result: MailboxDiscoveryResult
}

export type DiscoveryInFlight = {
  key: string
  promise: Promise<MailboxDiscoveryResult | null>
}

export const createFormValues = (teamId = ''): FormValues => ({
  address: '',
  imapHost: '',
  imapPort: '',
  imapSecurity: '',
  label: '',
  password: '',
  server: '',
  smtpHost: '',
  smtpPort: '',
  smtpSecurity: '',
  teamId,
  username: '',
})

/** A port the server should honour, or nothing at all — never a placeholder. */
const statedPort = (value: string): number | undefined => {
  const port = Number(value.trim())
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : undefined
}

/** Present only when the person typed a usable port, so blank stays blank. */
export const portFields = (leg: MailboxLeg, value: string) => {
  const port = statedPort(value)
  if (port === undefined) return {}
  return leg === 'imap' ? { imapPort: port } : { smtpPort: port }
}

/** Same rule for the transport: "Automatic" is the absence of an instruction. */
export const securityFields = (leg: MailboxLeg, value: MailboxTransportSecurity | '') => {
  if (!value) return {}
  return leg === 'imap' ? { imapSecurity: value } : { smtpSecurity: value }
}

export const discoveryKey = (input: {
  address: string
  scope: MailboxConnectionScope
  teamId?: string
}): string => [input.address, input.scope, input.teamId ?? ''].join('|')
