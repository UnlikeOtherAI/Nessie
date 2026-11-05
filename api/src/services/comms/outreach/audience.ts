import {
  outreachFirstName,
  type AuthorizedActionContext,
  type CommsCustomerSummary,
  type OutreachChannel,
  type OutreachMergeField,
} from '@nessie/schemas'
import {
  beginOutreachAudience,
  commitOutreachAudienceStep,
  CustomerProviderError,
  loadOutreachBatch,
  nextOutreachAudienceStep,
  outreachAddress,
  outreachAudienceIsCurrent,
  outreachAudienceProgress,
  outreachTemplateMergeFields,
  type CustomerRecord,
  type OutreachAudienceCandidate,
  type OutreachAudienceOutcome,
  type OutreachBatchRow,
  type OutreachScope,
} from '@nessie/team-admin'

import type { ContactRecordRead } from '../contacts/record-reader.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import { OUTREACH_AUDIENCE_LIMITS, type OutreachAudienceLimits, type OutreachServices } from './services.js'

/**
 * Working out who a batch goes to (docs/standards/outreach.md → "The audience
 * is read as a person"). A list's members and a batch's named records are CRM
 * records by reference, read here as the person asking through the reader the
 * Contacts pages use: DeepCRM answers a person, and only a request or an
 * approval press has one. One call reads for a bounded time and answers how
 * far it got; every step is written before the next is read, so a call cut
 * short loses nothing and the next one reads on.
 */

const EDITABLE: readonly string[] = ['draft', 'proposed']

/** The CRM facts a template's `crm:<attribute>` field may name: the record as the Contacts pages show it. */
const CRM_ATTRIBUTES: Record<string, (record: CommsCustomerSummary) => string | undefined> = {
  company: (record) => record.companyLabel,
  display_name: (record) => record.displayName,
  email: (record) => record.emails[0],
  lifecycle: (record) => record.lifecycle,
  name: (record) => record.displayName,
  owner: (record) => record.ownerLabel,
  phone: (record) => record.phones[0],
}

/** A record's values for the fields its template fills from the CRM or from the person's name. */
const recordFields = (record: CommsCustomerSummary, fields: readonly OutreachMergeField[]): Record<string, string> =>
  Object.fromEntries(fields.flatMap((field) => {
    const value = field.source === 'contact:first_name' ? outreachFirstName(record.displayName)
      : field.source === 'contact:name' ? record.displayName
        : field.source.startsWith('crm:') ? CRM_ATTRIBUTES[field.source.slice(4)]?.(record) : undefined
    return value?.trim() ? [[field.key, value.trim()]] : []
  }))

/** The first of a record's numbers or addresses the channel can write to. */
const recordAddress = (channel: OutreachChannel, record: CustomerRecord): string | null =>
  (channel === 'email' ? record.emails : record.phones).find((raw) => outreachAddress(channel, raw) !== null) ?? null

const templateFields = async (services: OutreachServices, batch: OutreachBatchRow): Promise<OutreachMergeField[]> => {
  if (!batch.templateId) return []
  const template = await services.prisma.messageTemplate.findUnique({ where: { id: batch.templateId },
    select: { mergeFields: true } })
  return template ? outreachTemplateMergeFields(template) : []
}

export const resolveOutreachAudience = async (
  services: OutreachServices,
  actor: AuthorizedActionContext,
  scope: OutreachScope,
  batchId: string,
  input: { restart?: boolean; limits?: Partial<OutreachAudienceLimits>; now?: () => number } = {},
): Promise<OutreachBatchRow> => {
  const { prisma, records } = services.contacts
  const limits = { ...OUTREACH_AUDIENCE_LIMITS, ...services.audienceLimits, ...input.limits }
  const now = input.now ?? Date.now
  const deadline = now() + limits.budgetMs
  let batch = await loadOutreachBatch(prisma, scope, batchId)
  // A batch that was sent keeps the audience it was sent to.
  if (!EDITABLE.includes(batch.status)) return batch
  // Only records under the team's current CRM are people (docs/standards/comms-contact-lists.md).
  const authority = (await listVisibleCustomerAuthorities(prisma, actor))
    .find((row) => row.teamId === scope.teamId) ?? null
  const known = outreachAudienceProgress(batch)
  // An audience read as somebody else, under a CRM the team has left, or of a list somebody has
  // joined or left since it was finished, is not what this person would send to now.
  if (input.restart || batch.audienceState === 'none' || !known
    || known.byUserId !== scope.userId || known.authorityId !== (authority?.id ?? null)
    || (batch.audienceState === 'ready' && !await outreachAudienceIsCurrent(prisma, batch, known))) {
    batch = await beginOutreachAudience(prisma, scope, batchId, authority?.id ?? null)
  }
  const fields = await templateFields(services, batch)
  const channel = batch.channel as OutreachChannel

  while (EDITABLE.includes(batch.status) && batch.audienceState === 'resolving') {
    const progress = outreachAudienceProgress(batch)
    // Somebody else started it over as themselves; this reading is no longer wanted.
    if (!progress || progress.byUserId !== scope.userId) break
    const step = await nextOutreachAudienceStep(prisma, batch, progress, limits.read)
    const outcome: OutreachAudienceOutcome = { candidates: [], looked: 0, next: null, noAddress: 0, restricted: 0 }
    if (step.kind === 'direct') {
      Object.assign(outcome, { candidates: step.candidates, looked: step.candidates.length, next: step.next })
    } else if (step.kind === 'read') {
      // A record named under a CRM the team no longer uses is nobody this person can be shown.
      const readable = authority ? step.refs.filter((ref) => ref.authorityId === authority.id) : []
      outcome.restricted += step.refs.length - readable.length
      const ids = readable.map((ref) => ref.providerRecordId)
      const reads: Map<string, ContactRecordRead> = authority && ids.length > 0
        ? await records.read(actor, authority, ids) : new Map()
      for (const recordId of ids) {
        const read = reads.get(recordId)
        // A CRM that cannot be reached is not a list of people nobody may see: stop here and say so,
        // with everything read so far already written.
        if (!read || read.status === 'unavailable') {
          throw new CustomerProviderError(read?.reason ?? 'UNAVAILABLE', 'The CRM could not be read')
        }
        if (read.status !== 'ready') { outcome.restricted += 1; continue }
        const address = recordAddress(channel, read.record)
        if (!address) { outcome.noAddress += 1; continue }
        const candidate: OutreachAudienceCandidate = {
          address, authorityId: authority!.id, consent: read.record.marketingConsent ?? null,
          fields: recordFields(read.record, fields), name: read.record.displayName, providerRecordId: recordId,
        }
        outcome.candidates.push(candidate)
      }
      Object.assign(outcome, { looked: step.refs.length, next: step.next })
    }
    // When another call wrote this step first, nothing is written here and the batch comes
    // back where that call left it; the next turn reads on from there.
    batch = await commitOutreachAudienceStep(prisma, scope, batchId,
      { after: progress.after, offset: progress.offset, revision: batch.revision }, outcome)
    if (now() >= deadline) break
  }
  return batch
}
