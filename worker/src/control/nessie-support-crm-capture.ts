import type { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission, PgQueueProvider, resolveLiveEntitlementDecision } from '@nessie/runtime'
import {
  NESSIE_SUPPORT_CONTACT_LIST_NAME,
  NESSIE_SUPPORT_CRM_CAPTURE_TOPIC,
  NessieSupportCrmCaptureJobPayloadSchema,
  type NessieSupportCrmCaptureJobPayload,
} from '@nessie/schemas'
import {
  addContactListMembers,
  contactRecordLinkStanding,
  createContactRecordLink,
  CustomerProviderError,
  customerProviderForAuthority,
  evaluateSuggestionsForRecord,
  normaliseCrmEmail,
  readNessieSupportReporter,
  withCustomerAuthorityLock,
  type CustomerSecretResolver,
} from '@nessie/team-admin'

import type { DeepCrmConnection, DeepCrmToolCaller } from '../run/deepcrm-transport.js'
import { HumanAuthorityDeferredError } from '../run/human-authority.js'
import { classifyCrmCaptureFailure, findOrCreateCrmPerson } from './crm-capture-person.js'
import {
  CrmCaptureRefusal,
  crmCaptureDeepCrmCall,
  CrmCaptureStandingUnavailable,
  requireCrmCapturePerson,
  type CrmCaptureRefusalReason,
} from './website-chat-crm-identity.js'

/**
 * `nessie_support.crm_capture` (docs/standards/nessie-support.md): a Nessie
 * customer who reported a problem becomes a person in the support team's
 * CRM, written as the support person who first answered them. Found by exact
 * email or created as an internal contact (DeepCRM: `source: internal` where
 * the live schema holds it), a note naming their team and company, a message
 * activity, membership of the "Nessie customers" list, their Inbox contact
 * linked to the record, and `crmCapturedAt` stamped.
 *
 * Idempotent where each write lands, as the website chat's capture is: one
 * person per email in the CRM, the activity and note keyed by the link, list
 * membership skipping duplicates, one active contact link under the authority
 * lock, and a conditional stamp. An outage throws so the queue retries; a
 * refusal is one log line — never the reporter's email, name or words.
 */

export type NessieSupportCrmCaptureDeps = {
  prisma: PrismaClient
  humanAuthorityAdmission?: HumanAuthorityAdmission
  deepCrm: DeepCrmConnection
  secretResolver: CustomerSecretResolver
  callTool?: DeepCrmToolCaller
  resolveEntitlements?: typeof resolveLiveEntitlementDecision
  now?: () => Date
  log?: (line: { event: string } & Record<string, unknown>) => void
}

export type NessieSupportCrmCaptureOutcome =
  | { outcome: 'captured'; recordId: string; created: boolean; link: 'linked' | 'already_linked' | 'linked_elsewhere' }
  | { outcome: 'skipped'; reason: 'link_missing' | 'already_captured' | 'no_email' | 'no_crm_identity' | 'no_crm' }
  | { outcome: 'refused'; reason: CrmCaptureRefusalReason; code: string | null }

/** The support team's "Nessie customers" list, found by name or made; consent is needed before it is sent to. */
const nessieCustomersList = async (
  prisma: PrismaClient,
  scope: { organizationId: string; teamId: string; userId: string },
): Promise<string> => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${scope.teamId}), hashtext('nessie_customers_list'))`
  const existing = await tx.commsContactList.findFirst({
    where: {
      organizationId: scope.organizationId, teamId: scope.teamId,
      name: { equals: NESSIE_SUPPORT_CONTACT_LIST_NAME, mode: 'insensitive' },
    },
    select: { id: true },
  })
  if (existing) return existing.id
  return (await tx.commsContactList.create({
    data: {
      organizationId: scope.organizationId, teamId: scope.teamId, name: NESSIE_SUPPORT_CONTACT_LIST_NAME,
      consentRequired: true, createdByUserId: scope.userId,
    },
    select: { id: true },
  })).id
})

const companyNote = (link: { teamName: string | null; organizationName: string | null; sourceTeamId: string;
  sourceOrganizationId: string }) => ({
  title: 'Nessie customer',
  body: [
    'Internal contact: a Nessie customer who wrote to Nessie Support.',
    `Company: ${link.organizationName ?? 'unknown'} (Nessie organisation ${link.sourceOrganizationId}).`,
    `Team: ${link.teamName ?? 'unknown'} (Nessie team ${link.sourceTeamId}).`,
  ].join('\n'),
})

export const captureNessieSupportReporter = async (
  deps: NessieSupportCrmCaptureDeps,
  payload: NessieSupportCrmCaptureJobPayload,
): Promise<NessieSupportCrmCaptureOutcome> => {
  const { prisma } = deps
  const link = await prisma.commsNessieSupportLink.findUnique({
    where: { id: payload.linkId },
    include: { endpoint: { select: { organizationId: true, teamId: true } }, stream: { select: {
      identity: { select: { contactId: true } },
    } } },
  })
  if (!link) return { outcome: 'skipped', reason: 'link_missing' }
  if (link.crmCapturedAt) return { outcome: 'skipped', reason: 'already_captured' }
  if (!link.crmIdentityUserId) return { outcome: 'skipped', reason: 'no_crm_identity' }
  const { organizationId, teamId } = link.endpoint
  const authority = await prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId, teamId } },
  })
  if (!authority) return { outcome: 'skipped', reason: 'no_crm' }

  const line = (event: 'captured' | 'refused' | 'retry', fields: Record<string, unknown>) => (deps.log ?? ((entry) => {
    if (event === 'captured') console.log(JSON.stringify(entry))
    else console.warn(JSON.stringify(entry))
  }))({
    event: `nessie_support.crm_capture.${event}`, linkId: link.id, endpointId: link.endpointId,
    organizationId, teamId, provider: authority.provider, ...fields,
  })

  let step: 'contact' | 'standing' | 'person' | 'note' | 'activity' | 'list' | 'link' = 'contact'
  try {
    if (!link.stream.identity) throw new CrmCaptureRefusal('conversation_mismatch')
    const contact = { id: link.stream.identity.contactId, organizationId, teamId }
    step = 'standing'
    const person = await requireCrmCapturePerson(prisma, { organizationId, teamId, userId: link.crmIdentityUserId,
      uoaIdentity: link.crmIdentityUoaIdentity }, deps.resolveEntitlements, deps.humanAuthorityAdmission)
    const reporter = await readNessieSupportReporter(prisma, teamId, link)
    const email = normaliseCrmEmail(reporter.email)
    if (!email) return { outcome: 'skipped', reason: 'no_email' }
    step = 'person'
    if (authority.provider === 'deepcrm' && !authority.emailAttribute) throw new CrmCaptureRefusal('email_unmapped')
    const provider = await customerProviderForAuthority({
      authority,
      secretResolver: deps.secretResolver,
      deepCrmCall: (team) => crmCaptureDeepCrmCall({
        connection: deps.deepCrm, person, team, callTool: deps.callTool,
        requestPrefix: `${NESSIE_SUPPORT_CRM_CAPTURE_TOPIC}:${link.id}`,
      }),
    }).catch((error: unknown) => {
      if (error instanceof CustomerProviderError) throw new CrmCaptureRefusal('crm_not_ready', error.code)
      throw error
    })
    const { record, created } = await findOrCreateCrmPerson(provider, {
      email, displayName: reporter.name?.trim() || email.split('@')[0] || email, source: 'internal',
      reason: 'A Nessie customer wrote to Nessie Support', idempotencyKey: `nessie-support:${link.id}:person`,
    }, person.assertCurrent)
    const recordId = record.key.recordId
    step = 'note'
    await person.assertCurrent?.()
    await provider.addNote?.({
      recordId, ...companyNote({ ...link, ...reporter }),
      reason: 'Where a Nessie Support reporter works', idempotencyKey: `nessie-support:${link.id}:company`,
    })
    step = 'activity'
    await person.assertCurrent?.()
    await provider.logActivity?.({
      recordId, kind: 'message', direction: 'inbound',
      subject: reporter.teamName ? `Nessie Support report from ${reporter.teamName}` : 'Nessie Support report',
      occurredAt: link.createdAt.toISOString(), externalRef: `nessie-support:${link.id}`,
      reason: 'A Nessie Support report', idempotencyKey: `nessie-support:${link.id}:activity`,
    })

    step = 'list'
    const listId = await nessieCustomersList(prisma, { organizationId, teamId, userId: person.userId })
    await addContactListMembers(prisma, {
      listId, authorityId: authority.id, recordIds: [recordId], userId: person.userId,
    })

    step = 'link'
    const linked = await withCustomerAuthorityLock(prisma, { organizationId, teamId }, async (tx) => {
      await person.consume?.(tx as PrismaClient)
      const standing = await contactRecordLinkStanding(tx, { contactId: contact.id, authority })
      if (standing.state === 'authority_changed') throw new CrmCaptureRefusal('crm_not_ready', 'AUTHORITY_CHANGED')
      if (standing.state !== 'ready') throw new CrmCaptureRefusal('conversation_mismatch', standing.state.toUpperCase())
      if (standing.active) return standing.active.providerRecordId === recordId ? 'already_linked' as const : 'linked_elsewhere' as const
      await createContactRecordLink(tx, {
        contact, authority, providerRecordId: recordId, actorUserId: person.userId,
        via: 'nessie_support', detail: { nessieSupportLinkId: link.id },
      })
      return 'linked' as const
    })
    if (linked === 'linked') await evaluateSuggestionsForRecord(prisma, { authority, record, contact })
    await prisma.commsNessieSupportLink.updateMany({
      where: { id: link.id, crmCapturedAt: null },
      data: { crmCapturedAt: (deps.now ?? (() => new Date()))() },
    })
    line('captured', { recordId, created, link: linked })
    return { outcome: 'captured', recordId, created, link: linked }
  } catch (error) {
    const failure = classifyCrmCaptureFailure(error)
    if (failure.kind === 'outage') {
      line('retry', { step, cause: failure.cause })
      throw error
    }
    line('refused', { step, reason: failure.refusal.reason, code: failure.refusal.code })
    return { outcome: 'refused', reason: failure.refusal.reason, code: failure.refusal.code }
  }
}

/** Business refusals settle; an identity refusal or outage keeps the job, as the website chat's capture does. */
export const registerNessieSupportCrmCaptureSubscription = (
  deps: NessieSupportCrmCaptureDeps & { subscribe: PgQueueProvider['subscribe']; abortSignal: AbortSignal },
): void => {
  deps.subscribe(NESSIE_SUPPORT_CRM_CAPTURE_TOPIC, async (job) => {
    try {
      const payload = NessieSupportCrmCaptureJobPayloadSchema.parse(job.payload)
      const outcome = await captureNessieSupportReporter(deps, payload)
      if (outcome.outcome === 'refused' && ['identity_lost', 'identity_refused'].includes(outcome.reason)) {
        throw new HumanAuthorityDeferredError('denied')
      }
    } catch (error) {
      if (error instanceof CrmCaptureStandingUnavailable) throw new HumanAuthorityDeferredError('unavailable')
      throw error
    }
  }, { signal: deps.abortSignal })
}
