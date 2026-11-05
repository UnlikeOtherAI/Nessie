import { z } from 'zod'

import { AGENT_CARD_MAX_BLOCKS, AGENT_CARD_MAX_FIELDS, type AgentCardBlock } from './agent-card.js'
import { ClientLanguageTagSchema } from './comms-translation.js'
import type { UiLanguage } from './identity.js'
import {
  OutreachBatchSchema,
  OutreachChannelSchema,
  OutreachEstimateSchema,
  OutreachPurposeSchema,
  OutreachSkippedSchema,
  type OutreachSkipped,
} from './outreach.js'
import { fillOutreachWords, OUTREACH_CARD_WORDS, type OutreachCardWords } from './outreach-words.js'

/**
 * What a person approves when they press Send on a batch, as one value the
 * approval card and the admin's review dialog both render through
 * `outreachBatchCardBlocks` (docs/standards/outreach.md → "One card"). The
 * samples are the first recipient of each language with every field filled,
 * merged and with the opt-out line as it will go out.
 */
export const OutreachBatchPreviewSchema = z.object({
  batchId: z.string().uuid(),
  name: z.string(),
  channel: OutreachChannelSchema,
  purpose: OutreachPurposeSchema,
  endpoint: z.object({ address: z.string(), label: z.string() }).strict(),
  recipients: z.number().int().nonnegative(),
  skipped: OutreachSkippedSchema,
  scheduledFor: z.string().datetime().nullable(),
  languages: z.array(z.object({
    language: ClientLanguageTagSchema,
    recipients: z.number().int().nonnegative(),
    /** Null when nobody in the language has every field the message names. */
    sample: z.object({ subject: z.string().nullable(), body: z.string() }).strict().nullable(),
  }).strict()),
  estimate: OutreachEstimateSchema.nullable(),
}).strict()
export type OutreachBatchPreview = z.infer<typeof OutreachBatchPreviewSchema>

/**
 * What Review answers: the batch as it stands and, once its audience is read
 * and every language rendered, what Send would send. The review dialog renders
 * the preview through `outreachBatchCardBlocks`, as the approval card does.
 */
export const OutreachBatchReviewResultSchema = z.object({
  batch: OutreachBatchSchema,
  preview: OutreachBatchPreviewSchema.nullable(),
}).strict()
export type OutreachBatchReviewResult = z.infer<typeof OutreachBatchReviewResultSchema>

/** The card's two buttons, and only these: the plan's Send and Cancel. */
export const OUTREACH_CARD_ACTION_KEYS = { cancel: 'cancel', send: 'send' } as const

const clip = (text: string, max: number): string => text.length <= max ? text : `${text.slice(0, max - 1)}…`

/** A customer-bound text shown on a markdown block, so its asterisks and brackets show as written. */
const literal = (text: string): string => text.replace(/([\\`*_{}[\]()#+\-.!|>~<])/gu, '\\$1')

const languageName = (tag: string, ui: UiLanguage): string => {
  try {
    return new Intl.DisplayNames([ui], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

const SKIP_ORDER: Array<keyof OutreachSkipped> = ['optedOut', 'declined', 'notConfirmed', 'suppressed', 'noAddress',
  'duplicate', 'restricted', 'tooRecent', 'noApprovedTemplate', 'missingField']

const summaryBlock = (preview: OutreachBatchPreview, words: OutreachCardWords, ui: UiLanguage,
  recorded: boolean): AgentCardBlock => ({
  type: 'fields',
  items: [
    { label: words.channel, value: clip(`${words.channels[preview.channel]} · ${preview.endpoint.label}`
      + (preview.endpoint.address && preview.endpoint.address !== preview.endpoint.label
        ? ` (${preview.endpoint.address})` : ''), 300) },
    { label: words.purpose, value: words.purposes[preview.purpose] },
    { label: words.recipients, value: preview.recipients.toLocaleString(ui) },
    ...(!recorded ? [{ label: words.schedule, value: preview.scheduledFor
      ? new Date(preview.scheduledFor).toLocaleString(ui, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
        + ' UTC'
      : words.now }] : []),
  ],
})

const skippedBlock = (preview: OutreachBatchPreview, words: OutreachCardWords, ui: UiLanguage):
AgentCardBlock | null => {
  const items = SKIP_ORDER.filter((key) => preview.skipped[key] > 0)
    .map((key) => ({ label: words.skipped[key], value: preview.skipped[key].toLocaleString(ui) }))
  if (items.length === 0) return null
  const total = SKIP_ORDER.reduce((sum, key) => sum + preview.skipped[key], 0)
  return { type: 'details', summary: clip(fillOutreachWords(words.notSent, { count: total.toLocaleString(ui) }), 80),
    blocks: [{ type: 'fields', items: items.slice(0, AGENT_CARD_MAX_FIELDS) }] }
}

const costBlock = (preview: OutreachBatchPreview, words: OutreachCardWords, ui: UiLanguage): AgentCardBlock => {
  const estimate = preview.estimate
  const items: Array<{ label: string; value: string }> = []
  if (preview.channel === 'email' || !estimate || estimate.segments === null) {
    items.push({ label: words.cost, value: preview.channel === 'email' ? words.free : words.pricedWhenSent })
  } else {
    const segments = fillOutreachWords(words.segments, { segments: estimate.segments.toLocaleString(ui) })
    items.push({ label: words.cost, value: estimate.credits === null || !estimate.currency
      ? `${segments}, ${words.pricedWhenSent}`
      : `${fillOutreachWords(words.credits, { credits: estimate.credits.toLocaleString(ui,
        { maximumFractionDigits: 2 }), currency: estimate.currency })} (${segments})` })
  }
  if (estimate && estimate.translations > 0) {
    items.push({ label: words.translations,
      value: fillOutreachWords(words.translationsValue, { count: estimate.translations.toLocaleString(ui) }) })
  }
  return { type: 'fields', items }
}

const languageBlock = (
  entry: OutreachBatchPreview['languages'][number],
  words: OutreachCardWords,
  ui: UiLanguage,
): AgentCardBlock => ({
  type: 'details',
  summary: clip(fillOutreachWords(words.languageRow, { count: entry.recipients.toLocaleString(ui),
    language: languageName(entry.language, ui) }), 80),
  blocks: entry.sample
    ? [
      ...(entry.sample.subject ? [{ type: 'fields' as const,
        items: [{ label: words.subject, value: clip(entry.sample.subject, 300) }] }] : []),
      { type: 'text' as const, markdown: clip(literal(entry.sample.body), 2000) },
    ]
    : [{ type: 'text' as const, markdown: words.noSample }],
})

/**
 * The card body for a batch, from the closed block vocabulary
 * (docs/standards/agent-cards.md): what goes out, from where, to how many,
 * who is left out and why, the text per language and what it costs. The
 * card's actions are its Send and Cancel (`OUTREACH_CARD_ACTION_KEYS`).
 */
export const outreachBatchCardBlocks = (preview: OutreachBatchPreview, ui: UiLanguage,
  options: { recorded?: boolean } = {}): AgentCardBlock[] => {
  const words = OUTREACH_CARD_WORDS[ui]
  const head = [summaryBlock(preview, words, ui, options.recorded ?? false), skippedBlock(preview, words, ui)]
    .filter((block): block is AgentCardBlock => block !== null)
  const tail = costBlock(preview, words, ui)
  const room = AGENT_CARD_MAX_BLOCKS - head.length - 1
  const languages = [...preview.languages].sort((left, right) => right.recipients - left.recipients)
  const shown = languages.length <= room ? languages : languages.slice(0, room - 1)
  const rest = languages.slice(shown.length)
  return [
    ...head,
    ...shown.map((entry) => languageBlock(entry, words, ui)),
    ...(rest.length > 0 ? [{ type: 'text' as const, markdown: fillOutreachWords(words.moreLanguages, {
      count: rest.length.toLocaleString(ui),
      recipients: rest.reduce((sum, entry) => sum + entry.recipients, 0).toLocaleString(ui) }) }] : []),
    tail,
  ]
}

/** The card's title and its two buttons' labels, in the approver's language. */
export const outreachBatchCardWords = (preview: Pick<OutreachBatchPreview, 'name'>, ui: UiLanguage) => {
  const words = OUTREACH_CARD_WORDS[ui]
  return { cancel: words.cancel, send: words.send,
    title: clip(fillOutreachWords(words.title, { name: preview.name }), 120) }
}
