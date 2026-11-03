import type { Prisma, PrismaClient } from '@prisma/client'
import {
  emptyOutreachSkipped,
  OutreachEstimateSchema,
  type OutreachBatchPreview,
  type OutreachChannel,
  type OutreachEstimate,
  type OutreachPurpose,
} from '@nessie/schemas'

import { smsOutboundSegments } from '../sms-prepaid.js'
import type { OutreachDb, OutreachScope, OutreachTeamScope } from './errors.js'
import { outreachMessageFor, outreachTranslatedLanguages } from './render.js'
import { loadOutreachBatch, outreachAudienceProgress, type OutreachBatchRow } from './rows.js'
import { readOutreachSettings } from './settings.js'

/**
 * What a person sees before Send: the text per language with its first
 * recipient's values filled, who is left out and what it costs. One function
 * makes it for the approval card and the batch page's review dialog
 * (`outreachBatchCardBlocks` renders it), so both show the same thing.
 */

/** The SMS quote path the Clients screens use, as the API offers it; absent, no price is shown. */
export type OutreachQuotePort = (input: { recipients: Array<{ address: string; segments: number }> }) => Promise<{
  byCountry: OutreachEstimate['byCountry']
  credits: number | null
  currency: string | null
}>

type Pending = { address: string; fields: Prisma.JsonValue; id: string; language: string }

/** A recipient row's merge values: the preview shows and the worker sends what they fill. */
export const outreachRecipientValues = (fields: Prisma.JsonValue): Record<string, string> =>
  fields && typeof fields === 'object' && !Array.isArray(fields)
    ? Object.fromEntries(Object.entries(fields)
      .flatMap(([key, value]) => typeof value === 'string' ? [[key, value]] : []))
    : {}

const pendingOf = (db: OutreachDb, batchId: string): Promise<Pending[]> => db.outreachRecipient.findMany({
  where: { batchId, state: 'pending' }, orderBy: { id: 'asc' },
  select: { address: true, fields: true, id: true, language: true } })

const currentRenderings = (batch: OutreachBatchRow) => new Map(batch.renderings
  .filter((row) => row.translatedFromRevision === batch.revision).map((row) => [row.language, row]))

/** Every waiting recipient's message, merged: the segments the card prices are the texts that will go. */
const mergedMessages = async (db: OutreachDb, scope: OutreachTeamScope, batch: OutreachBatchRow) => {
  const renderings = currentRenderings(batch)
  const { smsOptOutLine } = await readOutreachSettings(db, scope)
  return (await pendingOf(db, batch.id)).map((recipient) => {
    const rendering = renderings.get(recipient.language)
    return { message: rendering ? outreachMessageFor(batch, rendering, outreachRecipientValues(recipient.fields),
      { language: recipient.language, lines: smsOptOutLine }) : null, recipient }
  })
}

/** Prices the batch as it stands and stores the estimate beside the renderings it was made from. */
export const estimateOutreachBatch = async (
  prisma: PrismaClient, scope: OutreachScope, batchId: string, deps: { quote?: OutreachQuotePort },
): Promise<OutreachEstimate> => {
  const batch = await loadOutreachBatch(prisma, scope, batchId)
  const messages = (await mergedMessages(prisma, scope, batch))
    .flatMap(({ message, recipient }) => message?.ok ? [{ address: recipient.address, body: message.body }] : [])
  const sms = batch.channel === 'sms'
  const priced = sms ? messages.map((entry) => ({ address: entry.address,
    segments: smsOutboundSegments(entry.body, false) })) : []
  const quote = sms && deps.quote && priced.length > 0 ? await deps.quote({ recipients: priced }) : null
  const estimate: OutreachEstimate = OutreachEstimateSchema.parse({
    byCountry: quote?.byCountry ?? [],
    credits: quote?.credits ?? null,
    currency: quote?.currency ?? null,
    recipients: messages.length,
    segments: sms ? priced.reduce((sum, entry) => sum + entry.segments, 0) : null,
    translations: (await outreachTranslatedLanguages(prisma, batch)).length,
  })
  await prisma.outreachBatch.updateMany({ where: { id: batch.id, revision: batch.revision }, data: { estimate } })
  return estimate
}

export const outreachBatchPreview = async (
  db: OutreachDb, scope: OutreachTeamScope, batchId: string,
): Promise<OutreachBatchPreview> => {
  const batch = await loadOutreachBatch(db, scope, batchId)
  const progress = outreachAudienceProgress(batch)
  const skipped = { ...progress?.skipped ?? emptyOutreachSkipped() }
  const languages = new Map<string, OutreachBatchPreview['languages'][number]>()
  let recipients = 0
  for (const { message, recipient } of await mergedMessages(db, scope, batch)) {
    // WhatsApp with no approved template in their language: admission skips them.
    if (!message) { skipped.noApprovedTemplate += 1; continue }
    recipients += 1
    const entry = languages.get(recipient.language) ?? { language: recipient.language, recipients: 0, sample: null }
    entry.recipients += 1
    if (!entry.sample && message.ok) entry.sample = { body: message.body, subject: message.subject }
    languages.set(recipient.language, entry)
  }
  const estimate = OutreachEstimateSchema.safeParse(batch.estimate)
  return {
    batchId: batch.id,
    channel: batch.channel as OutreachChannel,
    endpoint: { address: batch.endpoint.address, label: batch.endpoint.label },
    estimate: estimate.success ? estimate.data : null,
    languages: [...languages.values()],
    name: batch.name,
    purpose: batch.purpose as OutreachPurpose,
    recipients,
    scheduledFor: batch.scheduledFor?.toISOString() ?? null,
    skipped,
  }
}
