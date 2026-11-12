import type { MailboxConnectionDiagnosis, MailboxConnectionScope, MailboxDiscoveryResult,
  MailboxTransportSecurity } from '../../../lib/api-client'
import { failingLeg, type MailboxLeg, type MailboxOnboardingStep } from './mailbox-onboarding'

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
const portFields = (leg: MailboxLeg, value: string) => {
  const port = statedPort(value)
  if (port === undefined) return {}
  return leg === 'imap' ? { imapPort: port } : { smtpPort: port }
}

/** Same rule for the transport: "Automatic" is the absence of an instruction. */
const securityFields = (leg: MailboxLeg, value: MailboxTransportSecurity | '') => {
  if (!value) return {}
  return leg === 'imap' ? { imapSecurity: value } : { smtpSecurity: value }
}

/** Only explicit input or trusted discovery becomes a connection instruction. */
export const buildMailboxConnectPayload = ({ form, screen, discovery, diagnosis, scope }: {
  form: FormValues; screen: MailboxOnboardingStep; discovery: MailboxDiscoveryResult | null
  diagnosis: MailboxConnectionDiagnosis | null; scope: MailboxConnectionScope
}) => {
  const legToFix = diagnosis ? failingLeg(diagnosis) : null
  const address = form.address.trim()
  const settings = screen === 'password' ? discovery?.trustedImapSmtp : undefined
  const base = {
    address,
    label: form.label.trim() || address,
    password: form.password,
    scope,
    teamId: scope === 'team' ? form.teamId || null : null,
  }

  // A trusted discovered configuration is a complete answer; it also decides
  // the username, which is the one thing an address cannot always give.
  if (settings) {
    return {
      ...base,
      imapHost: settings.imap.host,
      imapPort: settings.imap.port,
      imapSecurity: settings.imap.security,
      smtpHost: settings.smtp.host,
      smtpPort: settings.smtp.port,
      smtpSecurity: settings.smtp.security,
      username: settings.username === 'local_part'
        ? address.slice(0, address.indexOf('@'))
        : address,
    }
  }

  const username = form.username.trim()
  const identity = { ...base, ...(username ? { username } : {}) }

  if (screen === 'manual') {
    return {
      ...identity,
      imapHost: form.imapHost.trim(),
      smtpHost: form.smtpHost.trim(),
      ...portFields('imap', form.imapPort),
      ...portFields('smtp', form.smtpPort),
      ...securityFields('imap', form.imapSecurity),
      ...securityFields('smtp', form.smtpSecurity),
    }
  }

  if (screen === 'leg' && legToFix) {
    // The leg that already resolved is pinned so it is not swept again, and
    // cannot be re-resolved to something different while we fix the other.
    const working = legToFix === 'imap' ? diagnosis?.smtp : diagnosis?.imap
    const fixing = legToFix === 'imap'
      ? { imapHost: form.imapHost.trim(), ...portFields('imap', form.imapPort) }
      : { smtpHost: form.smtpHost.trim(), ...portFields('smtp', form.smtpPort) }
    const pinned = legToFix === 'imap'
      ? { smtpHost: working?.host, smtpPort: working?.port }
      : { imapHost: working?.host, imapPort: working?.port }
    return { ...identity, ...fixing, ...pinned }
  }

  // `password` without a discovered configuration, and `server`: the address
  // and the credential, plus one hostname when the person has given one.
  return { ...identity, ...(form.server.trim() ? { server: form.server.trim() } : {}) }
}
