import { META_REPLY_LIMITS, type MetaProvider } from '@nessie/comms-meta'
import {
  NESSIE_SUPPORT_REPORT_MAX_CHARS,
  type CommsEndpointProvider,
  type CommsReplyLimit,
  type CommsReplyWindow,
} from '@nessie/schemas'

/*
 * Meta's reply rules as facts, not as a guess at what a message says
 * (docs/plans/2026-09-28-comms/meta-channels.md §3, D10). A reply is possible
 * for 24 hours after the customer's last message; a person — never an agent —
 * may use the 7-day Human Agent window when the deployment holds that feature.
 */

const HOUR_MS = 60 * 60 * 1000
const STANDARD_WINDOW_MS = 24 * HOUR_MS
const HUMAN_AGENT_WINDOW_MS = 7 * 24 * HOUR_MS

const metaProviderOf = (provider: CommsEndpointProvider): MetaProvider | null =>
  provider === 'facebook' || provider === 'instagram' ? provider : null

/**
 * Whether a reply is possible now, for this kind of author. `extended` is true
 * only while the time left is the 7-day window a person may use — which is
 * also exactly when a send carries Meta's `HUMAN_AGENT` tag.
 */
export const commsReplyWindow = (input: {
  provider: CommsEndpointProvider
  lastInboundAt: Date | null
  author: 'person' | 'agent'
  humanAgentTag: boolean
  now: Date
}): CommsReplyWindow => {
  const whatsApp = input.provider === 'whatsapp'
  if (!whatsApp && !metaProviderOf(input.provider)) return { state: 'none', closesAt: null, extended: false }
  if (!input.lastInboundAt) return { state: 'closed', closesAt: null, extended: false }
  const opened = input.lastInboundAt.getTime()
  const standardCloses = opened + STANDARD_WINDOW_MS
  const personExtended = !whatsApp && input.author === 'person' && input.humanAgentTag
  const closes = personExtended ? opened + HUMAN_AGENT_WINDOW_MS : standardCloses
  const now = input.now.getTime()
  if (now >= closes) {
    return { state: 'closed', closesAt: new Date(closes).toISOString(), extended: false }
  }
  return {
    state: 'open',
    closesAt: new Date(closes).toISOString(),
    extended: personExtended && now >= standardCloses,
  }
}

/** The provider's text limit, read from the Meta package; null for email. */
export const commsReplyLimit = (provider: CommsEndpointProvider): CommsReplyLimit | null => {
  if (provider === 'apple_business') return { unit: 'characters', max: 3000 }
  if (provider === 'whatsapp') return { unit: 'characters', max: 4096 }
  if (provider === 'nessie') return { unit: 'characters', max: NESSIE_SUPPORT_REPORT_MAX_CHARS }
  const meta = metaProviderOf(provider)
  return meta ? META_REPLY_LIMITS[meta] : null
}

/**
 * The length a reply's text has in the unit its provider counts: UTF-8 bytes
 * for Instagram, characters (Unicode code points) for everything else. The
 * admin's counter must count the same way.
 */
export const commsReplyLength = (provider: CommsEndpointProvider, text: string): number =>
  commsReplyLimit(provider)?.unit === 'utf8_bytes'
    ? Buffer.byteLength(text, 'utf8')
    : [...text].length
