import {
  COMMS_CONTACT_EVIDENCE_KINDS,
  type CommsContactChannel,
  type CommsContactEvidence,
  type CommsContactEvidenceKind,
  type CommsContactProvider,
  type CommsContactSummary,
} from '@nessie/schemas'

/**
 * What the contact surfaces derive from the wire, kept pure so a row, the
 * review dialog and the tests read the same answer
 * (docs/plans/2026-09-28-comms/contact-identities/surfaces.md §2, §4).
 */

export type ProviderChannels = { provider: CommsContactProvider; endpoints: string[] }

/**
 * One entry per distinct provider, newest first, with the account labels the
 * contact reached us through on it — the Channels column's marks and titles.
 */
export const providerChannels = (channels: CommsContactChannel[]): ProviderChannels[] => {
  const byProvider = new Map<CommsContactProvider, Set<string>>()
  for (const channel of channels) {
    const labels = byProvider.get(channel.provider) ?? new Set<string>()
    for (const endpoint of channel.endpoints) labels.add(endpoint.label)
    byProvider.set(channel.provider, labels)
  }
  return [...byProvider].map(([provider, labels]) => ({ provider, endpoints: [...labels] }))
}

/** How an identity is written for a person: an Instagram username, else its key. */
export const channelKey = (channel: Pick<CommsContactChannel, 'handle' | 'provider' | 'senderKey'>): string =>
  channel.provider === 'instagram' && channel.handle ? `@${channel.handle}` : channel.senderKey

export type EvidenceChip = {
  kind: CommsContactEvidenceKind
  /** The judge's or the agent's words, for the chip's title. */
  reason?: string
  /** The model that judged, for the review dialog's "Judged by". */
  model?: string
  agentId?: string
}

/**
 * One chip per kind of evidence, in the closed list's ranking order
 * (suggestions.md §1): equality before a judgement, a judgement before an
 * agent's claim. Two facts of one kind are one chip.
 */
export const evidenceChips = (evidence: CommsContactEvidence[]): EvidenceChip[] => {
  const chips = new Map<CommsContactEvidenceKind, EvidenceChip>()
  for (const entry of evidence) {
    if (chips.has(entry.kind)) continue
    if (entry.kind === 'model_judgement') {
      chips.set(entry.kind, { kind: entry.kind, reason: entry.reason, model: entry.model })
    } else if (entry.kind === 'agent') {
      chips.set(entry.kind, { kind: entry.kind, reason: entry.reason, agentId: entry.agentId })
    } else {
      chips.set(entry.kind, { kind: entry.kind })
    }
  }
  return COMMS_CONTACT_EVIDENCE_KINDS.flatMap((kind) => {
    const chip = chips.get(kind)
    return chip ? [chip] : []
  })
}

/**
 * The first account one of these contacts came through that the reader does
 * not manage: what a disabled Merge names as the standing it needs (api.md §4).
 * Null when every account is one they manage, or none is known.
 */
export const standingEndpoint = (
  contacts: Array<Pick<CommsContactSummary, 'channels'>>,
  manages: (endpointId: string) => boolean,
): string | null => {
  for (const contact of contacts) {
    for (const channel of contact.channels) {
      const missing = channel.endpoints.find((endpoint) => !manages(endpoint.id))
      if (missing) return missing.label
    }
  }
  return null
}

/** Distinct accounts a contact's identities arrived through. */
export const contactEndpointCount = (channels: CommsContactChannel[]): number =>
  new Set(channels.flatMap((channel) => channel.endpoints.map((endpoint) => endpoint.id))).size

/** A contact's page; `link` opens it on the link dialog. */
export const contactPath = (contactId: string, link = false): string =>
  `/comms/customers/${encodeURIComponent(contactId)}${link ? '?link=1' : ''}`

/**
 * Where a contact's address goes when the contact was merged: the survivor's
 * own address, keeping only the section the reader was on — a dialog opened
 * on the merged contact belonged to it, not to the survivor (merge.md §6).
 */
export const survivorPath = (survivorId: string, search: string): string => {
  const section = new URLSearchParams(search).get('section')
  return `/comms/customers/${encodeURIComponent(survivorId)}${section ? `?section=${encodeURIComponent(section)}` : ''}`
}
