import type { OutboxChannel } from '@nessie/schemas'

/**
 * Anti-blacklisting delivery pacing for Outbox bulk sends ("Send all").
 *
 * Mailbox providers (Gmail/Google Workspace, Microsoft 365/Exchange Online,
 * iCloud, Yahoo, custom SMTP) enforce strict velocity heuristics and rolling
 * 24-hour caps; sending bursts triggers BEC/ATO lockouts or spam-folder
 * routing. Dedicated transactional relays (Amazon SES, SendGrid, Postmark,
 * Mailgun, Resend, Brevo, etc.) accept micro-batches with light jitter.
 *
 * Intervals are always jittered (never fixed/linear) so automated sends never
 * produce a rigid machine cadence.
 */

export type OutboxSenderPacingKind = 'mailbox' | 'relay'

const TRANSACTIONAL_RELAY_SUFFIXES = [
  'amazonaws.com',
  'sendgrid.net',
  'mailgun.org',
  'mailgun.net',
  'postmarkapp.com',
  'resend.com',
  'brevo.com',
  'sendinblue.com',
  'sparkpostmail.com',
  'smtp2go.com',
  'mandrillapp.com',
  'mailjet.com',
  'elasticemail.com',
  'socketlabs.com',
  'zeptomail.com',
] as const

const normalizeHost = (host: string | null | undefined): string =>
  (host ?? '').trim().toLowerCase().replace(/\.+$/u, '')

const isTransactionalRelayHost = (host: string | null | undefined): boolean => {
  const normalized = normalizeHost(host)
  if (!normalized) return false
  return TRANSACTIONAL_RELAY_SUFFIXES.some(
    (suffix) => normalized === suffix || normalized.endsWith(`.${suffix}`),
  )
}

/**
 * Classify a sending endpoint into conservative mailbox pacing vs relay
 * micro-batch pacing. Unknown or personal/workspace hosts always fail safe
 * to conservative mailbox pacing.
 */
export const classifyOutboxSenderPacing = (input: {
  channel: OutboxChannel
  gmailProviderAccountId?: string | null
  smtpHost?: string | null
}): OutboxSenderPacingKind => {
  if (input.channel !== 'email') return 'relay'
  if (input.gmailProviderAccountId) return 'mailbox'
  return isTransactionalRelayHost(input.smtpHost) ? 'relay' : 'mailbox'
}

const jitter = (minMs: number, maxMs: number, random: () => number): number => {
  const r = Math.min(1, Math.max(0, random()))
  return Math.round(minMs + r * (maxMs - minMs))
}

/**
 * Compute cumulative delay offsets (in ms from `now`) for a single sender's
 * queued messages. The first message starts immediately (+1s) so the person
 * sees live progress; subsequent messages follow provider-safe jittered pacing.
 */
export const planOutboxSendAllOffsets = (
  count: number,
  input: { channel: OutboxChannel; kind: OutboxSenderPacingKind; random?: () => number },
): number[] => {
  if (count <= 0) return []
  const random = input.random ?? Math.random
  const offsets: number[] = []
  let elapsedMs = 1_000

  for (let index = 0; index < count; index += 1) {
    if (index === 0) {
      offsets.push(elapsedMs)
      continue
    }
    if (input.channel !== 'email') {
      // SMS / Apple Business: smooth 1.5-3.5s jittered cadence.
      elapsedMs += jitter(1_500, 3_500, random)
    } else if (input.kind === 'relay') {
      // Transactional relays (SES, SendGrid, Postmark, etc.): micro-batches of 10
      // with 400-900ms intra-batch jitter and a 4-8s breather between batches.
      elapsedMs += index % 10 === 0
        ? jitter(4_000, 8_000, random)
        : jitter(400, 900, random)
    } else {
      // Gmail / Google Workspace / Microsoft 365 / generic SMTP: human-like
      // jittered spacing, widening past 20 sends to protect rolling 24h limits.
      elapsedMs += index < 20
        ? jitter(45_000, 95_000, random)
        : jitter(90_000, 160_000, random)
    }
    offsets.push(elapsedMs)
  }

  return offsets
}
