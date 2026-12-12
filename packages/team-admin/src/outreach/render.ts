import type { PrismaClient } from '@prisma/client'
import { serializeOutreachRenderings } from '@nessie/db'
import {
  mergeOutreachText,
  outreachOptOutLine,
  sameOutreachMergeKeys,
  type OutreachChannel,
} from '@nessie/schemas'

import { OutreachError, type OutreachDb, type OutreachScope } from './errors.js'
import { loadOutreachBatch, lockOutreachBatch, type OutreachBatchRow } from './rows.js'
import { readOutreachSettings } from './settings.js'
import { parseMessageTemplateVariants, type MessageTemplateVariantRow } from './templates.js'

/**
 * The text each language is sent, made once per language before anybody
 * approves (docs/standards/outreach.md → "Merge fields and per-recipient
 * translation"). Forty recipients in three languages cost three
 * translations, and the approver has seen every text that will go out. Merge
 * fields stay unmerged here and are filled per recipient at send.
 */

/**
 * The team's translation, behind the API's translation policy; absent when the
 * team has none. Asked for the subject and the body separately.
 */
export type OutreachTranslatePort = (input: { sourceText: string; targetLanguage: string }) =>
Promise<{ translatedText: string }>

export const outreachBaseLanguage = (tag: string): string => tag.split('-')[0]!.toLowerCase()

const sameLanguage = (left: string, right: string): boolean =>
  outreachBaseLanguage(left) === outreachBaseLanguage(right)

type Wording = { subject: string | null; body: string; variantId: string | null; fromLanguage: string }

/** The newest revision of each language of a template on a channel; WhatsApp sends only an approved one. */
export const outreachTemplateVariants = async (
  db: OutreachDb, templateId: string, channel: OutreachChannel,
): Promise<Map<string, MessageTemplateVariantRow>> => {
  const template = await db.messageTemplate.findUnique({ where: { id: templateId }, select: { variants: true } })
  const rows = parseMessageTemplateVariants(template?.variants, templateId)
    .filter((row) => row.channel === channel && (channel !== 'whatsapp' || row.approvalState === 'approved'))
    .sort((a, b) => b.revision - a.revision)
  const newest = new Map<string, MessageTemplateVariantRow>()
  for (const row of rows) if (!newest.has(row.language)) newest.set(row.language, row)
  return newest
}

const variantFor = (variants: Map<string, MessageTemplateVariantRow>, language: string): MessageTemplateVariantRow | null =>
  variants.get(language) ?? [...variants.values()].find((variant) => sameLanguage(variant.language, language)) ?? null

/** Where a language's text comes from before any translation: its own variant, or the source. */
export const outreachSourceWording = (batch: OutreachBatchRow, language: string,
  variants: Map<string, MessageTemplateVariantRow> | null): Wording | null => {
  if (!variants) {
    return { body: batch.body, fromLanguage: batch.sourceLanguage, subject: batch.subject, variantId: null }
  }
  const own = variantFor(variants, language)
  if (own) return { body: own.body, fromLanguage: own.language, subject: own.subject, variantId: own.id }
  // WhatsApp never translates: a language with no approved variant is not sent.
  if (batch.channel === 'whatsapp') return null
  const source = variantFor(variants, batch.sourceLanguage)
  if (!source) throw new OutreachError('OUTREACH_VARIANT_NOT_FOUND', 'The template has no wording for this channel')
  return { body: source.body, fromLanguage: source.language, subject: source.subject, variantId: source.id }
}

const translated = async (wording: Wording, language: string, translate: OutreachTranslatePort | undefined):
Promise<Wording> => {
  if (sameLanguage(wording.fromLanguage, language)) return wording
  if (!translate) throw new OutreachError('OUTREACH_TRANSLATION_UNAVAILABLE', 'Translation is not set up for this team')
  const body = (await translate({ sourceText: wording.body, targetLanguage: language })).translatedText
  const subject = wording.subject
    ? (await translate({ sourceText: wording.subject, targetLanguage: language })).translatedText : null
  if (!sameOutreachMergeKeys(wording.body, body) || !sameOutreachMergeKeys(wording.subject ?? '', subject ?? '')) {
    throw new OutreachError('OUTREACH_TRANSLATION_FIELDS_CHANGED', 'The translation changed the message fields',
      { language })
  }
  return { ...wording, body, subject }
}

/** The languages a batch's waiting recipients are in. */
export const outreachPendingLanguages = async (db: OutreachDb, batchId: string): Promise<string[]> =>
  (await db.outreachRecipient.groupBy({ by: ['language'], where: { batchId, state: 'pending' } }))
    .map((group) => group.language).sort()

/**
 * Makes the text of every language the audience needs that is not already
 * made from the batch as it stands. The translations run outside any lock;
 * the renderings are written only if the batch has not changed meanwhile.
 */
export const prepareOutreachRenderings = async (
  prisma: PrismaClient,
  scope: OutreachScope,
  batchId: string,
  deps: { translate?: OutreachTranslatePort },
): Promise<OutreachBatchRow> => {
  const batch = await loadOutreachBatch(prisma, scope, batchId)
  if (batch.audienceState !== 'ready') {
    throw new OutreachError('OUTREACH_AUDIENCE_NOT_READY', 'Work out who the batch goes to first')
  }
  const languages = await outreachPendingLanguages(prisma, batch.id)
  const current = new Set(batch.renderings.filter((row) => row.translatedFromRevision === batch.revision)
    .map((row) => row.language))
  const variants = batch.templateId
    ? await outreachTemplateVariants(prisma, batch.templateId, batch.channel as OutreachChannel) : null
  const made: Array<{ language: string; wording: Wording }> = []
  const { smsOptOutLine } = await readOutreachSettings(prisma, scope)
  for (const language of languages.filter((tag) => !current.has(tag))) {
    const source = outreachSourceWording(batch, language, variants)
    if (!source) continue
    // An ad-hoc batch that does not translate sends its own words to everybody.
    const wording = batch.translate || batch.templateId ? await translated(source, language, deps.translate) : source
    // The whole text is frozen before review, including the team's opt-out wording.
    const line = batch.channel === 'sms' && batch.purpose === 'marketing'
      ? outreachOptOutLine(smsOptOutLine, language) : null
    made.push({ language, wording: line ? { ...wording, body: `${wording.body}\n${line}` } : wording })
  }
  return prisma.$transaction(async (tx) => {
    const locked = await lockOutreachBatch(tx, scope, batchId)
    if (locked.revision !== batch.revision || locked.audienceState !== 'ready'
      || !['draft', 'proposed'].includes(locked.status)) {
      throw new OutreachError('OUTREACH_REVISION_CONFLICT', 'The batch changed while it was being prepared',
        { revision: locked.revision })
    }
    const languageSet = new Set(languages)
    const kept = locked.renderings.filter((row) =>
      languageSet.has(row.language) && row.translatedFromRevision === locked.revision)
    // A concurrent review may have frozen this language while translation
    // ran outside the lock. Keep its exact wording and return the same row.
    const frozen = new Set(kept.map((row) => row.language))
    const now = new Date()
    const nextRenderings = [...kept]
    for (const { language, wording } of made) {
      if (frozen.has(language)) continue
      nextRenderings.push({
        language,
        subject: wording.subject,
        body: wording.body,
        translatedFromRevision: locked.revision,
        variantId: wording.variantId,
        createdAt: now,
      })
    }
    nextRenderings.sort((a, b) => a.language.localeCompare(b.language))
    await tx.outreachBatch.update({
      where: { id: batchId },
      data: { renderings: serializeOutreachRenderings(nextRenderings) },
    })
    return lockOutreachBatch(tx, scope, batchId)
  })
}

/** The languages of a batch's current renderings that were translated rather than written. */
export const outreachTranslatedLanguages = async (db: OutreachDb, batch: OutreachBatchRow): Promise<string[]> => {
  const current = batch.renderings.filter((row) => row.translatedFromRevision === batch.revision)
  const variantIds = new Set(current.flatMap((row) => row.variantId ? [row.variantId] : []))
  const template = batch.templateId && variantIds.size > 0
    ? await db.messageTemplate.findUnique({ where: { id: batch.templateId }, select: { variants: true } })
    : null
  const variants = template ? parseMessageTemplateVariants(template.variants, batch.templateId!) : []
  const languageOf = new Map(variants.filter((v) => variantIds.has(v.id)).map((variant) => [variant.id, variant.language]))
  return current.filter((row) => !sameLanguage(row.language,
    row.variantId ? languageOf.get(row.variantId) ?? row.language : batch.sourceLanguage)).map((row) => row.language)
}

/** Recheck the exact immutable WhatsApp variants reviewed, without choosing newer wording. */
export const outreachWhatsAppRenderingsCurrent = async (
  db: OutreachDb, batch: Pick<OutreachBatchRow, 'channel' | 'templateId' | 'revision' | 'renderings'>,
): Promise<boolean> => {
  if (batch.channel !== 'whatsapp') return true
  const renderings = batch.renderings.filter((row) => row.translatedFromRevision === batch.revision)
  const ids = renderings.flatMap((row) => row.variantId ? [row.variantId] : [])
  if (ids.length !== renderings.length || !batch.templateId) return false
  const template = await db.messageTemplate.findUnique({ where: { id: batch.templateId }, select: { variants: true } })
  const variants = template ? parseMessageTemplateVariants(template.variants, batch.templateId) : []
  return renderings.every((rendering) => variants.some((variant) => variant.id === rendering.variantId
    && variant.templateId === batch.templateId && variant.approvalState === 'approved'
    && Boolean(variant.providerTemplateId) && variant.body === rendering.body && variant.subject === rendering.subject))
}

export type OutreachMessage =
  | { ok: true; subject: string | null; body: string }
  | { ok: false; missing: string[] }

/**
 * One recipient's message: their values merged into the frozen wording,
 * including the marketing text's already reviewed opt-out line. The worker sends this
 * and the preview shows it, so what was approved is what goes out.
 */
export const outreachMessageFor = (
  rendering: { subject: string | null; body: string },
  values: Readonly<Record<string, string>>,
): OutreachMessage => {
  const body = mergeOutreachText(rendering.body, values)
  const subject = rendering.subject === null ? null : mergeOutreachText(rendering.subject, values)
  const missing = [...(body.ok ? [] : body.missing), ...(subject && !subject.ok ? subject.missing : [])]
  if (!body.ok || subject && !subject.ok) return { missing: [...new Set(missing)], ok: false }
  return { body: body.text, ok: true, subject: subject?.ok ? subject.text : null }
}
