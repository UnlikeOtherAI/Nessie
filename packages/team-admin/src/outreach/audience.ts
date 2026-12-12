import { Prisma, type MessageTemplateVariant, type PrismaClient } from '@prisma/client'
import {
  ClientLanguageTagSchema,
  emptyOutreachSkipped,
  outreachFirstName,
  outreachMergeKeys,
  type NewsletterConsent,
  type OutreachChannel,
  type OutreachPurpose,
  type OutreachSkipped,
} from '@nessie/schemas'

import { OutreachError, type OutreachDb, type OutreachScope } from './errors.js'
import {
  lockOutreachBatch,
  outreachAudienceDefinition,
  outreachAudienceProgress,
  outreachBatchFields,
  type OutreachAudiencePosition,
  type OutreachAudienceProgress,
  type OutreachBatchRow,
} from './rows.js'
import { readOutreachSettings } from './settings.js'
import { outreachAddress, outreachConsentSkip, outreachHardStops } from './stops.js'
import { outreachSourceWording, outreachTemplateVariants } from './render.js'

/**
 * The database half of working out who a batch goes to, a channel-neutral
 * copy of the newsletter's (docs/standards/outreach.md → "The audience is read
 * as a person"). The people are read from the CRM by the caller, as the person
 * the audience is for; what is here is where the reading has got to, the rows
 * it makes, and why somebody named is not getting the message. Each step is
 * its own transaction with the batch held, so a request cut short loses
 * nothing and two requests never count a person twice.
 */

/** Forgets who the batch was going to: its wording or audience changed, or somebody else reads it now. */
export const resetOutreachAudience = async (tx: Prisma.TransactionClient, batchId: string): Promise<void> => {
  await tx.outreachRecipient.deleteMany({ where: { batchId } })
  await tx.outreachBatch.update({ where: { id: batchId }, data: { audienceProgress: Prisma.DbNull,
    audienceState: 'none', estimate: Prisma.DbNull, recipientCount: 0, skippedCount: 0 } })
}

type ListStamp = OutreachAudienceProgress['list']

const listMembers = (listId: string, authorityId: string): Prisma.Sql =>
  Prisma.sql`m.list_id = ${listId}::uuid AND m.authority_id = ${authorityId}::uuid`

const stampList = async (db: OutreachDb, listId: string, authorityId: string | null): Promise<ListStamp> => {
  if (!authorityId) return { latestAt: null, members: 0 }
  const rows = await db.$queryRaw<Array<{ latest: Date | null; members: bigint }>>(Prisma.sql`
    SELECT count(*) AS members, max(m.added_at) AS latest FROM comms_contact_list_members m
     WHERE ${listMembers(listId, authorityId)}
  `)
  return { latestAt: rows[0]?.latest?.toISOString() ?? null, members: Number(rows[0]?.members ?? 0) }
}

/** Whether a list still stands as it did when this audience was read; nobody joins or leaves unseen. */
export const outreachAudienceIsCurrent = async (
  db: OutreachDb, batch: OutreachBatchRow, progress: OutreachAudienceProgress,
): Promise<boolean> => {
  const audience = outreachAudienceDefinition(batch)
  if (audience.kind !== 'list') return true
  const now = await stampList(db, audience.listId, progress.authorityId)
  return now.members === progress.list.members && now.latestAt === progress.list.latestAt
}

const EDITABLE_AUDIENCE: readonly string[] = ['draft', 'proposed']

/**
 * Starts the audience over, as this person. `authorityId` is the CRM the
 * team uses now; a list's members under another are nobody.
 */
export const beginOutreachAudience = async (
  prisma: PrismaClient, scope: OutreachScope, batchId: string, authorityId: string | null,
): Promise<OutreachBatchRow> => prisma.$transaction(async (tx) => {
  const batch = await lockOutreachBatch(tx, scope, batchId)
  if (!EDITABLE_AUDIENCE.includes(batch.status)) {
    throw new OutreachError('OUTREACH_NOT_EDITABLE', 'Its audience was fixed when it was sent')
  }
  await resetOutreachAudience(tx, batch.id)
  const audience = outreachAudienceDefinition(batch)
  const list = audience.kind === 'list' ? await stampList(tx, audience.listId, authorityId)
    : { latestAt: null, members: 0 }
  const progress: OutreachAudienceProgress = {
    after: null, authorityId, byUserId: scope.userId, languages: {}, list, looked: 0, offset: 0,
    skipped: emptyOutreachSkipped(),
    total: audience.kind === 'list' ? list.members : audience.kind === 'records' ? audience.refs.length
      : audience.items.length,
  }
  await tx.outreachBatch.update({ where: { id: batch.id },
    data: { audienceProgress: progress, audienceState: 'resolving', revision: { increment: 1 } } })
  return lockOutreachBatch(tx, scope, batchId)
})

/** One person the audience names, as the caller read them. */
export type OutreachAudienceCandidate = {
  /** The number or email as the CRM or the batch gave it; normalised here. */
  address: string
  name: string
  authorityId: string | null
  providerRecordId: string | null
  /** CRM attributes and custom values read for them, by merge key. */
  fields: Record<string, string>
  /** Their marketing consent as the CRM holds it; null when it could not say or there is no record. */
  consent: NewsletterConsent | null
}

/** What the next request reads: CRM records, people the batch named directly, or nothing. */
export type OutreachAudienceStep =
  | { kind: 'done' }
  | { kind: 'read'; refs: Array<{ authorityId: string; providerRecordId: string }>; next: OutreachAudiencePosition }
  | { kind: 'direct'; candidates: OutreachAudienceCandidate[]; next: OutreachAudiencePosition }

export const nextOutreachAudienceStep = async (
  db: OutreachDb, batch: OutreachBatchRow, progress: OutreachAudienceProgress, take: number,
): Promise<OutreachAudienceStep> => {
  const audience = outreachAudienceDefinition(batch)
  if (audience.kind === 'records') {
    const refs = audience.refs.slice(progress.offset, progress.offset + take)
    return refs.length === 0 ? { kind: 'done' }
      : { kind: 'read', next: { after: null, offset: progress.offset + refs.length }, refs }
  }
  if (audience.kind === 'addresses') {
    const items = audience.items.slice(progress.offset, progress.offset + take)
    return items.length === 0 ? { kind: 'done' } : {
      candidates: items.map((item) => ({ address: item.to, authorityId: null, consent: null,
        fields: item.fields ?? {}, name: item.name ?? '', providerRecordId: null })),
      kind: 'direct', next: { after: null, offset: progress.offset + items.length },
    }
  }
  if (!progress.authorityId) return { kind: 'done' }
  const position = progress.after
    ? Prisma.sql`AND (m.added_at, m.id) > (${progress.after.addedAt}::timestamp, ${progress.after.id}::uuid)`
    : Prisma.empty
  const members = await db.$queryRaw<Array<{ addedAt: Date; id: string; providerRecordId: string }>>(Prisma.sql`
    SELECT m.id, m.added_at AS "addedAt", m.provider_record_id AS "providerRecordId"
      FROM comms_contact_list_members m
     WHERE ${listMembers(audience.listId, progress.authorityId)} ${position}
     ORDER BY m.added_at ASC, m.id ASC
     LIMIT ${take}
  `)
  const last = members.at(-1)
  if (!last) return { kind: 'done' }
  return { kind: 'read', next: { after: { addedAt: last.addedAt.toISOString(), id: last.id }, offset: 0 },
    refs: members.map((member) => ({ authorityId: progress.authorityId!, providerRecordId: member.providerRecordId })) }
}

export type OutreachAudienceOutcome = {
  candidates: OutreachAudienceCandidate[]
  /** People looked at in this step, including those the CRM would not show. */
  looked: number
  /** Where the next step starts; null when there is nothing left to look at. */
  next: OutreachAudiencePosition | null
  /** Records the CRM would not show to the person reading. */
  restricted: number
  /** Records with no number or email for this channel. */
  noAddress: number
}

const samePosition = (left: OutreachAudiencePosition, right: OutreachAudiencePosition): boolean =>
  left.offset === right.offset && left.after?.id === right.after?.id && left.after?.addedAt === right.after?.addedAt

const addSkipped = (base: OutreachSkipped, more: Partial<OutreachSkipped>): OutreachSkipped =>
  Object.fromEntries(Object.entries(base).map(([key, value]) =>
    [key, value + (more[key as keyof OutreachSkipped] ?? 0)])) as OutreachSkipped

/** The fields in the exact wording rendering will select for this recipient. */
export const outreachRequiredKeys = (
  batch: OutreachBatchRow, language: string, variants: Map<string, MessageTemplateVariant> | null,
): string[] => {
  const wording = outreachSourceWording(batch, language, variants)
  return wording ? outreachMergeKeys(`${wording.subject ?? ''}\n${wording.body}`) : []
}

/** Each address's language as the Clients contact holds it: preferred, else the first it speaks. */
export const outreachContactLanguages = async (
  db: OutreachDb, batch: OutreachBatchRow, addresses: string[],
): Promise<Map<string, { contactId: string; language: string | null }>> => {
  const identities = addresses.length === 0 ? [] : await db.commsContactIdentity.findMany({
    where: { organizationId: batch.organizationId, provider: batch.channel as OutreachChannel,
      senderKey: { in: addresses }, teamId: batch.teamId },
    select: { contact: { select: { id: true, languagePolicy: true, mergedInto: {
      select: { id: true, languagePolicy: true } } } }, senderKey: true },
  })
  const found = new Map<string, { contactId: string; language: string | null }>()
  for (const identity of identities) {
    const contact = identity.contact.mergedInto ?? identity.contact
    const policy = contact.languagePolicy
    const raw = policy?.preferredLanguage ?? policy?.languages[0] ?? null
    const language = raw ? ClientLanguageTagSchema.safeParse(raw).data ?? null : null
    found.set(identity.senderKey, { contactId: contact.id, language })
  }
  return found
}

/**
 * Writes what one step found. `expected` is where the step started: when the
 * batch is no longer there — another request got further, somebody started
 * over, it was sent — nothing is written and the batch is answered as it stands.
 */
export const commitOutreachAudienceStep = async (
  prisma: PrismaClient,
  scope: OutreachScope,
  batchId: string,
  expected: OutreachAudiencePosition & { revision: number },
  outcome: OutreachAudienceOutcome,
  now: Date = new Date(),
): Promise<OutreachBatchRow> => prisma.$transaction(async (tx) => {
  const batch = await lockOutreachBatch(tx, scope, batchId)
  const progress = outreachAudienceProgress(batch)
  if (batch.revision !== expected.revision || !EDITABLE_AUDIENCE.includes(batch.status)
    || batch.audienceState !== 'resolving' || !progress
    || progress.byUserId !== scope.userId || !samePosition(progress, expected)) return batch

  const channel = batch.channel as OutreachChannel
  const skipped: Partial<OutreachSkipped> = { noAddress: outcome.noAddress, restricted: outcome.restricted }
  const bump = (key: keyof OutreachSkipped) => { skipped[key] = (skipped[key] ?? 0) + 1 }
  const people = new Map<string, OutreachAudienceCandidate>()
  for (const candidate of outcome.candidates) {
    const address = outreachAddress(channel, candidate.address)
    const consent = outreachConsentSkip(batch.purpose as OutreachPurpose, candidate.consent)
    if (!address) bump('noAddress')
    else if (consent === 'declined') bump('declined')
    else if (consent === 'not_confirmed') bump('notConfirmed')
    else if (people.has(address)) bump('duplicate')
    else people.set(address, { ...candidate, address })
  }
  const stops = await outreachHardStops(tx, batch, [...people.keys()], now)
  const variants = batch.templateId ? await outreachTemplateVariants(tx, batch.templateId, channel) : null
  const shared = outreachBatchFields(batch)
  const languages = await outreachContactLanguages(tx, batch, [...people.keys()])
  const rows: Prisma.OutreachRecipientCreateManyInput[] = []
  for (const person of people.values()) {
    const stop = stops.get(person.address)
    if (stop === 'opted_out') { bump('optedOut'); continue }
    if (stop === 'suppressed') { bump('suppressed'); continue }
    if (stop === 'too_recent') { bump('tooRecent'); continue }
    const name = person.name.trim()
    const fields: Record<string, string> = { ...shared, ...person.fields,
      first_name: person.fields.first_name ?? outreachFirstName(name), name: person.fields.name ?? name }
    const contact = languages.get(person.address)
    const language = batch.translate ? contact?.language ?? batch.sourceLanguage : batch.sourceLanguage
    const required = outreachRequiredKeys(batch, language, variants)
    if (required.some((key) => !fields[key]?.trim())) { bump('missingField'); continue }
    rows.push({ address: person.address, authorityId: person.authorityId, batchId: batch.id,
      contactId: contact?.contactId ?? null,
      fields: Object.fromEntries(required.map((key) => [key, fields[key]!])), language,
      name, organizationId: batch.organizationId, providerRecordId: person.providerRecordId, teamId: batch.teamId })
  }
  const { maxRecipientsPerBatch } = await readOutreachSettings(tx, scope)
  if (batch.recipientCount + rows.length > maxRecipientsPerBatch) {
    throw new OutreachError('OUTREACH_AUDIENCE_TOO_LARGE', 'Too many people for one batch',
      { max: maxRecipientsPerBatch })
  }
  // A second record with an address already on this batch: `@@unique([batchId, address])`.
  const inserted = rows.length === 0 ? 0
    : (await tx.outreachRecipient.createMany({ data: rows, skipDuplicates: true })).count
  skipped.duplicate = (skipped.duplicate ?? 0) + rows.length - inserted
  const byLanguage = await tx.outreachRecipient.groupBy({ by: ['language'], where: { batchId: batch.id },
    _count: { _all: true } })
  const looked = progress.looked + outcome.looked
  const next: OutreachAudienceProgress = {
    ...progress,
    ...(outcome.next ?? { after: progress.after, offset: progress.offset }),
    languages: Object.fromEntries(byLanguage.map((group) => [group.language, group._count._all])),
    looked,
    skipped: addSkipped(progress.skipped, skipped),
    // A list can grow or shrink while it is read; the count ends where the reading did.
    total: outcome.next ? Math.max(progress.total, looked) : looked,
  }
  await tx.outreachBatch.update({ where: { id: batch.id }, data: {
    audienceProgress: next, audienceState: outcome.next ? 'resolving' : 'ready',
    recipientCount: { increment: inserted },
  } })
  return lockOutreachBatch(tx, scope, batchId)
})
