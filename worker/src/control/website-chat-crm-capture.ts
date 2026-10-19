import type { PrismaClient } from '@prisma/client'
import type { PgQueueProvider, resolveLiveEntitlementDecision } from '@nessie/runtime'
import {
  WEBSITE_CHAT_CRM_CAPTURE_TOPIC,
  WebsiteChatCrmCaptureJobPayloadSchema,
  type CommsCustomerSummary,
  type WebsiteChatCrmCaptureJobPayload,
  type WebsiteChatCrmIdentityProblem,
} from '@nessie/schemas'
import {
  claimWebsiteChatCrmIdentityProblem,
  contactRecordLinkStanding,
  createContactRecordLink,
  CustomerProviderError,
  customerProviderForAuthority,
  evaluateSuggestionsForRecord,
  HubSpotHttpError,
  normaliseCrmEmail,
  withCustomerAuthorityLock,
  type CustomerProvider,
  type CustomerSecretResolver,
} from '@nessie/team-admin'

import { classifyDeepCrmCallFailure, type DeepCrmConnection, type DeepCrmToolCaller } from '../run/deepcrm-transport.js'
import {
  CrmCaptureRefusal,
  crmCaptureDeepCrmCall,
  CrmCaptureStandingUnavailable,
  requireCrmCapturePerson,
  type CrmCaptureRefusalReason,
} from './website-chat-crm-identity.js'

/**
 * `comms.website_chat.crm_capture` (docs/plans/2026-10-16-website-chat/api.md
 * → Intake, step 3): a website visitor who gave an email becomes a person in
 * the team's CRM, as the widget's CRM identity — found by exact email or
 * created (DeepCRM: `source: inbound` where the live schema holds it), an
 * inbound `message` activity for the conversation, a note when the visitor
 * accepted the terms, the visitor's contact linked to the record, and
 * `crmCapturedAt` stamped.
 *
 * Safe on any number of replicas and on retry without a claim of its own,
 * because every write is idempotent where it lands: the CRM keeps one person
 * per email (DeepCRM's unique `emails`, HubSpot's contact email) and replays
 * an idempotency key for a day, the activity is keyed by the conversation
 * (`external_ref`), the link is one active row per contact and authority
 * under the authority lock, and the stamp is conditional. An outage throws, so
 * the queue retries it; a refusal is recorded in one log line — never the
 * visitor's email, name or words — and the job ends. A refusal that means the
 * CRM identity can no longer act for the team is also recorded on the widget,
 * whose page says so; until a manager takes the CRM identity over, every
 * capture ends without calling anyone
 * (docs/standards/capability-health-alerts.md). The managers' bell alert for
 * it is first queued in the next release, once every build reads its reason.
 */

export type WebsiteChatCrmCaptureDeps = {
  prisma: PrismaClient
  deepCrm: DeepCrmConnection
  secretResolver: CustomerSecretResolver
  /** DeepCRM's network seam; tests inject it. */
  callTool?: DeepCrmToolCaller
  /** UOA's live standing read; tests inject it. */
  resolveEntitlements?: typeof resolveLiveEntitlementDecision
  now?: () => Date
  /** Where the job's one structured line goes; by default the worker's own output. */
  log?: (line: { event: string } & Record<string, unknown>) => void
}

/** `linked_elsewhere`: the contact already names another record, which a person chose; it is kept. */
export type WebsiteChatCrmCaptureLink = 'linked' | 'already_linked' | 'linked_elsewhere'

export type WebsiteChatCrmCaptureOutcome =
  | { outcome: 'captured'; recordId: string; created: boolean; link: WebsiteChatCrmCaptureLink }
  | {
    outcome: 'skipped'
    reason: 'visitor_missing' | 'already_captured' | 'no_email' | 'no_crm_identity' | 'no_crm'
      /** The CRM identity could no longer act for the team, and no manager has taken it over yet. */
      | 'crm_identity_problem'
  }
  | { outcome: 'refused'; reason: CrmCaptureRefusalReason; code: string | null }

/** The refusals that mean the CRM identity itself can no longer act for the team: a manager must take it over. */
const isIdentityRefusal = (reason: CrmCaptureRefusalReason): reason is WebsiteChatCrmIdentityProblem =>
  reason === 'identity_lost' || reason === 'identity_refused'

/** DeepCRM codes that mean "not now" rather than "no". */
const RETRYABLE_DEEPCRM_CODES: ReadonlySet<string> = new Set([
  'INTERNAL', 'TENANT_REPARENTING', 'IDEMPOTENCY_IN_PROGRESS',
])

type Failure = { kind: 'refusal'; refusal: CrmCaptureRefusal } | { kind: 'outage'; cause: string }

/** A refusal is the CRM or UOA saying no; anything that did not answer is an outage. */
const classifyFailure = (error: unknown): Failure => {
  if (error instanceof CrmCaptureRefusal) return { kind: 'refusal', refusal: error }
  if (error instanceof CrmCaptureStandingUnavailable) return { kind: 'outage', cause: 'uoa_unavailable' }
  if (error instanceof HubSpotHttpError) {
    return error.status === 429 || error.status >= 500
      ? { kind: 'outage', cause: `hubspot_${error.status}` }
      : { kind: 'refusal', refusal: new CrmCaptureRefusal('crm_refused', `HUBSPOT_${error.status}`) }
  }
  if (error instanceof CustomerProviderError) {
    if (error.code === 'UNAUTHORIZED') {
      return { kind: 'refusal', refusal: new CrmCaptureRefusal('crm_refused', error.upstreamCode ?? 'UNAUTHORIZED') }
    }
    if (error.code === 'UPSTREAM_ERROR' && error.upstreamCode && !RETRYABLE_DEEPCRM_CODES.has(error.upstreamCode)) {
      return { kind: 'refusal', refusal: new CrmCaptureRefusal('crm_refused', error.upstreamCode) }
    }
    return { kind: 'outage', cause: error.upstreamCode ?? error.code }
  }
  const transport = classifyDeepCrmCallFailure(error)
  if (transport.kind === 'identity') return { kind: 'refusal', refusal: new CrmCaptureRefusal('identity_refused') }
  return { kind: 'outage', cause: transport.kind }
}

/** "Website chat on example.com" — the page's host, never its path. */
const activitySubject = (firstPageUrl: string): string => {
  try {
    return `Website chat on ${new URL(firstPageUrl).hostname}`
  } catch {
    return 'Website chat'
  }
}

/**
 * When, where, and the words: the sentence the visitor ticked, quoted as the
 * widget showed it, so the note still says what they agreed to after the team
 * rewrites it. An agreement recorded before the sentence was kept has none.
 */
const consentNote = (consent: { acceptedAt: Date; text: string | null; termsUrl: string | null; pageUrl: string }) => ({
  title: 'Website chat terms accepted',
  body: [
    [
      consent.termsUrl ? `Accepted the terms at ${consent.termsUrl}` : 'Accepted the terms',
      `on ${consent.acceptedAt.toISOString()}`,
      `from ${consent.pageUrl}.`,
    ].join(' '),
    ...(consent.text ? [`The sentence they agreed to: "${consent.text}"`] : []),
  ].join('\n'),
})

/** A person the CRM already holds under this email, or a new one; one race with another writer is re-read. */
const findOrCreatePerson = async (
  provider: CustomerProvider,
  input: { email: string; displayName: string; visitorRowId: string },
): Promise<{ record: CommsCustomerSummary; created: boolean }> => {
  const [existing] = await provider.findByIdentity({ email: input.email })
  if (existing) return { record: existing, created: false }
  try {
    const record = await provider.create({
      displayName: input.displayName, email: input.email, source: 'inbound',
      reason: 'A website chat visitor gave this email', idempotencyKey: `website-chat:${input.visitorRowId}:person`,
    })
    return { record, created: true }
  } catch (error) {
    const collided = (error instanceof CustomerProviderError && error.upstreamCode === 'DUPLICATE_FOUND')
      || (error instanceof HubSpotHttpError && error.status === 409)
    if (!collided) throw error
    const [found] = await provider.findByIdentity({ email: input.email })
    if (!found) throw error
    return { record: found, created: false }
  }
}

export const captureWebsiteChatVisitor = async (
  deps: WebsiteChatCrmCaptureDeps,
  payload: WebsiteChatCrmCaptureJobPayload,
): Promise<WebsiteChatCrmCaptureOutcome> => {
  const { prisma } = deps
  const visitor = await prisma.commsWebsiteChatVisitor.findUnique({
    where: { id: payload.visitorRowId },
    include: { endpoint: { select: {
      organizationId: true, teamId: true,
      websiteChat: { select: { crmIdentityUserId: true, crmIdentityProblem: true } },
    } } },
  })
  if (!visitor) return { outcome: 'skipped', reason: 'visitor_missing' }
  if (visitor.crmCapturedAt) return { outcome: 'skipped', reason: 'already_captured' }
  const email = normaliseCrmEmail(visitor.email)
  if (!email) return { outcome: 'skipped', reason: 'no_email' }
  const { organizationId, teamId } = visitor.endpoint
  const crmIdentityUserId = visitor.endpoint.websiteChat?.crmIdentityUserId
  if (!crmIdentityUserId) return { outcome: 'skipped', reason: 'no_crm_identity' }
  if (visitor.endpoint.websiteChat?.crmIdentityProblem) return { outcome: 'skipped', reason: 'crm_identity_problem' }
  const authority = await prisma.commsCrmAuthority.findUnique({
    where: { organizationId_teamId: { organizationId, teamId } },
  })
  if (!authority) return { outcome: 'skipped', reason: 'no_crm' }

  const line = (event: 'captured' | 'refused' | 'retry', fields: Record<string, unknown>) => (deps.log ?? ((entry) => {
    if (event === 'captured') console.log(JSON.stringify(entry))
    else console.warn(JSON.stringify(entry))
  }))({
    event: `website_chat.crm_capture.${event}`, visitorRowId: visitor.id, conversationId: payload.conversationId,
    endpointId: visitor.endpointId, organizationId, teamId, provider: authority.provider, ...fields,
  })

  // Which part a refusal or an outage stopped, for the log line.
  let step: 'contact' | 'standing' | 'person' | 'activity' | 'note' | 'link' = 'contact'
  try {
    const stream = await prisma.commsStream.findUnique({
      where: { endpointId_externalStreamId: { endpointId: visitor.endpointId, externalStreamId: visitor.visitorId } },
      select: { identity: { select: { contactId: true } }, conversations: {
        where: { conversationId: payload.conversationId }, select: { conversation: { select: { createdAt: true } } },
      } },
    })
    const conversation = stream?.conversations[0]?.conversation
    if (!stream?.identity || !conversation) throw new CrmCaptureRefusal('conversation_mismatch')
    const contact = { id: stream.identity.contactId, organizationId, teamId }

    step = 'standing'
    const person = await requireCrmCapturePerson(prisma, { organizationId, teamId, userId: crmIdentityUserId },
      deps.resolveEntitlements)
    step = 'person'
    if (authority.provider === 'deepcrm' && !authority.emailAttribute) throw new CrmCaptureRefusal('email_unmapped')
    const provider = await customerProviderForAuthority({
      authority,
      secretResolver: deps.secretResolver,
      deepCrmCall: (team) => crmCaptureDeepCrmCall({
        connection: deps.deepCrm, person, team, callTool: deps.callTool,
        requestPrefix: `${WEBSITE_CHAT_CRM_CAPTURE_TOPIC}:${visitor.id}`,
      }),
    }).catch((error: unknown) => {
      if (error instanceof CustomerProviderError) throw new CrmCaptureRefusal('crm_not_ready', error.code)
      throw error
    })

    const displayName = visitor.name?.trim() || email.split('@')[0] || email
    const { record, created } = await findOrCreatePerson(provider, { email, displayName, visitorRowId: visitor.id })
    const recordId = record.key.recordId
    step = 'activity'
    await provider.logActivity?.({
      recordId, kind: 'message', direction: 'inbound', subject: activitySubject(visitor.firstPageUrl),
      occurredAt: conversation.createdAt.toISOString(), externalRef: payload.conversationId,
      reason: 'A website chat conversation', idempotencyKey: `website-chat:${payload.conversationId}:activity`,
    })
    step = 'note'
    if (visitor.consentAcceptedAt) {
      await provider.addNote?.({
        recordId, ...consentNote({
          acceptedAt: visitor.consentAcceptedAt, text: visitor.consentText, termsUrl: visitor.consentUrl,
          pageUrl: visitor.firstPageUrl,
        }),
        reason: 'A website chat visitor accepted the terms', idempotencyKey: `website-chat:${visitor.id}:consent`,
      })
    }

    step = 'link'
    const scope = { organizationId, teamId }
    const link = await withCustomerAuthorityLock<WebsiteChatCrmCaptureLink>(prisma, scope, async (tx) => {
      const standing = await contactRecordLinkStanding(tx, { contactId: contact.id, authority })
      if (standing.state === 'authority_changed') throw new CrmCaptureRefusal('crm_not_ready', 'AUTHORITY_CHANGED')
      if (standing.state !== 'ready') throw new CrmCaptureRefusal('conversation_mismatch', standing.state.toUpperCase())
      if (standing.active) return standing.active.providerRecordId === recordId ? 'already_linked' : 'linked_elsewhere'
      await createContactRecordLink(tx, {
        contact, authority, providerRecordId: recordId, actorUserId: person.userId,
        via: 'website_chat', detail: { conversationId: payload.conversationId },
      })
      return 'linked'
    })
    if (link === 'linked') await evaluateSuggestionsForRecord(prisma, { authority, record, contact })
    await prisma.commsWebsiteChatVisitor.updateMany({
      where: { id: visitor.id, crmCapturedAt: null },
      data: { crmCapturedAt: (deps.now ?? (() => new Date()))() },
    })
    line('captured', { recordId, created, link })
    return { outcome: 'captured', recordId, created, link }
  } catch (error) {
    const failure = classifyFailure(error)
    if (failure.kind === 'outage') {
      line('retry', { step, cause: failure.cause })
      throw error
    }
    const { reason, code } = failure.refusal
    // The person visitors are written as cannot act for the team any more:
    // the widget says so, once per transition.
    const recorded = isIdentityRefusal(reason) && await claimWebsiteChatCrmIdentityProblem(prisma, {
      endpointId: visitor.endpointId, crmIdentityUserId, reason, now: (deps.now ?? (() => new Date()))(),
    })
    line('refused', { step, reason, code, recorded })
    return { outcome: 'refused', reason, code }
  }
}

/** The queue subscription: a refusal settles the job; an outage throws, and the queue retries it. */
export const registerWebsiteChatCrmCaptureSubscription = (
  deps: WebsiteChatCrmCaptureDeps & { subscribe: PgQueueProvider['subscribe']; abortSignal: AbortSignal },
): void => {
  deps.subscribe(WEBSITE_CHAT_CRM_CAPTURE_TOPIC, async (job) => {
    await captureWebsiteChatVisitor(deps, WebsiteChatCrmCaptureJobPayloadSchema.parse(job.payload))
  }, { signal: deps.abortSignal })
}
