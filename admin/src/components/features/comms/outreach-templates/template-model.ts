import {
  OUTREACH_CHANNELS,
  currentTemplateVariants,
  outreachMergeKeys,
  type CommsEndpoint,
  type MessageTemplate,
  type MessageTemplateVariant,
  type OutreachApprovalState,
  type OutreachChannel,
} from '@nessie/schemas'

/**
 * What the template screens show of a template, worked out once: its
 * channel × language grid, the wording a conversation's Insert template
 * picks, and how a team's WhatsApp wording stands with Meta. Structural
 * facts only — channels, language tags, revisions, approval states — never
 * what the words say.
 */

export const OUTREACH_TEMPLATES_PATH = '/comms/outreach?tab=templates'
export const outreachTemplatePath = (id: string): string => `/comms/outreach/templates/${encodeURIComponent(id)}`

const baseLanguage = (tag: string): string => tag.split('-', 1)[0]!.toLowerCase()

/** One cell of the grid: the newest wording, and the approved one still sending while it waits. */
export type VariantCell = {
  channel: OutreachChannel
  language: string
  current: MessageTemplateVariant
  /** An older approved WhatsApp revision that keeps sending until `current` is approved. */
  sending: MessageTemplateVariant | null
}

/** The newest revision of each channel × language, with the approved revision that still sends beside it. */
export const variantCells = (template: Pick<MessageTemplate, 'variants'>): VariantCell[] => {
  const cells = new Map<string, VariantCell>()
  const ordered = currentTemplateVariants(template.variants)
  for (const variant of ordered) {
    const key = `${variant.channel}:${variant.language}`
    const cell = cells.get(key)
    if (!cell) {
      cells.set(key, { channel: variant.channel, current: variant, language: variant.language, sending: null })
    } else if (!cell.sending && variant.approvalState === 'approved' && cell.current.approvalState !== 'approved') {
      cell.sending = variant
    }
  }
  return [...cells.values()]
}

/** The grid, a channel at a time in the order Outreach lists them, languages alphabetical inside. */
export const variantGrid = (template: Pick<MessageTemplate, 'variants'>):
Array<{ channel: OutreachChannel; cells: VariantCell[] }> => {
  const cells = variantCells(template)
  return OUTREACH_CHANNELS.map((channel) => ({
    cells: cells.filter((cell) => cell.channel === channel)
      .sort((left, right) => left.language.localeCompare(right.language)),
    channel,
  }))
}

/** Languages the template has wording in for no channel yet are the ones a Translate can add. */
export const missingLanguages = (cells: readonly VariantCell[], channel: OutreachChannel,
  choices: readonly string[]): string[] => {
  const present = new Set(cells.filter((cell) => cell.channel === channel).map((cell) => cell.language))
  return choices.filter((language) => !present.has(language))
}

/** A conversation's Clients channel as Outreach knows it; Facebook, Instagram and website chat have no templates. */
export const outreachChannelOf = (provider: string | null | undefined): OutreachChannel | null =>
  (OUTREACH_CHANNELS as readonly string[]).includes(provider ?? '') ? provider as OutreachChannel : null

/**
 * The wording Insert template fills a conversation's composer with: the
 * conversation's channel, in the contact's language — exactly, else the same
 * base language (`de-AT` takes `de`), else the template's default language,
 * else nothing, so the person is never handed the wrong channel's text.
 */
export const variantForConversation = (
  template: Pick<MessageTemplate, 'defaultLanguage' | 'variants'>,
  channel: OutreachChannel,
  contactLanguage: string | null,
): MessageTemplateVariant | null => {
  const cells = variantCells(template).filter((cell) => cell.channel === channel)
  const find = (match: (language: string) => boolean) => cells.find((cell) => match(cell.language))?.current ?? null
  const wanted = contactLanguage?.toLowerCase() ?? null
  return (wanted ? find((language) => language.toLowerCase() === wanted) : null)
    ?? (wanted ? find((language) => baseLanguage(language) === baseLanguage(wanted)) : null)
    ?? find((language) => language.toLowerCase() === template.defaultLanguage.toLowerCase())
    ?? find((language) => baseLanguage(language) === baseLanguage(template.defaultLanguage))
}

/** The contact's language: the one they prefer, else the first they speak. */
export const contactLanguageOf = (policy: { preferredLanguage?: string | null; languages?: string[] } | null):
string | null => policy?.preferredLanguage ?? policy?.languages?.[0] ?? null

const FIELD = /\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}/gu

/**
 * A template's text for one conversation: the name fields filled from the
 * person's name when it is known, every other field left as `{{key}}` for
 * the person to fill before Send.
 */
export const fillKnownFields = (body: string, name: string | null): string => {
  const full = name?.trim() ?? ''
  if (!full) return body
  const values: Record<string, string> = { first_name: full.split(/\s+/u)[0]!, name: full }
  return body.replace(FIELD, (token, key: string) => values[key] ?? token)
}

/** Track only placeholders carried by an inserted template; ordinary quoted braces remain ordinary text. */
export const unresolvedTemplateFields = (body: string, insertedFields: readonly string[] = []): string[] => {
  const present = new Set(outreachMergeKeys(body))
  return [...new Set(insertedFields)].filter((key) => present.has(key))
}

/** How a team's WhatsApp wording stands with Meta: templates with an approved wording, and wordings waiting. */
export const whatsAppTemplateStanding = (templates: readonly Pick<MessageTemplate, 'archivedAt' | 'variants'>[]):
{ approved: number; waiting: number } => {
  let approved = 0
  let waiting = 0
  for (const template of templates) {
    if (template.archivedAt) continue
    const whatsApp = template.variants.filter((variant) => variant.channel === 'whatsapp')
    if (whatsApp.some((variant) => variant.approvalState === 'approved')) approved += 1
    waiting += variantCells({ variants: whatsApp }).filter((cell) => cell.current.approvalState === 'submitted').length
  }
  return { approved, waiting }
}

export const APPROVAL_TONE: Record<OutreachApprovalState, 'danger' | 'info' | 'muted' | 'success' | 'warning'> = {
  approved: 'success',
  disabled: 'danger',
  draft: 'muted',
  not_required: 'muted',
  paused: 'warning',
  rejected: 'danger',
  submitted: 'info',
}

/** The provider's rule: Submit is offered for a draft only; any later edit is a new draft. */
/**
 * The team's channels a WhatsApp wording can be submitted through. A number connected under Customer
 * channels is not one, so for most teams there is none and Submit for approval is not offered.
 */
export const whatsAppTemplateSenders = <T extends Pick<CommsEndpoint, 'provider' | 'status' | 'whatsAppTemplateSender'>>(
  endpoints: readonly T[],
): T[] => endpoints.filter((endpoint) => endpoint.provider === 'whatsapp' && endpoint.status === 'active'
  && endpoint.whatsAppTemplateSender !== false)

export const canSubmit = (variant: Pick<MessageTemplateVariant, 'approvalState' | 'channel'>): boolean =>
  variant.channel === 'whatsapp' && variant.approvalState === 'draft'
