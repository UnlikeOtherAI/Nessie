import type { Prisma, PrismaClient } from '@prisma/client'
import { NO_SELECTED_TEAM_ID } from '@nessie/db'
import {
  createPreparedGmailDraft,
  getGmailDraft,
  type GmailDraftContent,
  type PreparedGmailDraft,
  updatePreparedGmailDraft,
} from '@nessie/comms-google'
import { type GoogleCapabilityId } from '@nessie/schemas'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'

import { loadUserGoogleCommsCredential, selectUserGoogleConnection } from './comms-account-selection.js'
import { NEW_DRAFT_SEND } from './draft-send-settlement.js'
import { GmailDraftError, knownDraftReplay, mapCredentialError } from './gmail-draft-errors.js'
import { normalizeGmailDraftMessage, signGmailDraftMessage } from './gmail-draft-signature.js'
import { dispatchClaimedDraft } from './gmail-draft-dispatch.js'
import { gmailFetch } from './gmail-draft-transport.js'

export { gmailFetch } from './gmail-draft-transport.js'
import { bindAutomaticReplyHtml, fingerprintMessage, fingerprintOf, isSendableDraft } from './gmail-draft-fingerprint.js'
import { preflightGmailDraft, prepareGmailDraftUpdate } from './gmail-draft-preflight.js'
import { requireDeliverableDraft, type RecipientDomainDeps } from './recipient-domains.js'
import {
  toRecord,
  type ComposeDraftInput,
  type GmailDraftActionRecord,
  type SendDraftInput,
  type SendDraftResult,
} from './gmail-draft-record.js'
export { fingerprintDraft } from './gmail-draft-fingerprint.js'

export { GmailDraftError, type GmailDraftErrorCode } from './gmail-draft-errors.js'
export type GmailDraftDeps = RecipientDomainDeps & {
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  fetchImpl?: typeof import('@nessie/runtime').safeFetch
  now?: () => Date
  /** The live names a signature shows; built from the acting person's own session. */
  signaturePersonName?: import('./signature-person-name.js').SignaturePersonName
  /** Trusted server permission boundary; never supplied by a draft body. */
  authorizeDispatch?: <T>(operation: () => Promise<T>) => Promise<T>
  /** Only the exact-message automatic reply server sets this RFC loop-protection header. */
} & ({ automaticReply?: undefined; automaticReplyHtml?: never }
  | { automaticReply: true; automaticReplyHtml?: string })
export const loadCredential = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    /**
     * The team the call is made in: only an account connected in it is used.
     * Absent only for follow-up work on a draft already bound to its account
     * (a held send, a discard), which stays with that account's team.
     */
    teamId?: string
    userId: string
    gmailAgentId?: string
    capabilityId: GoogleCapabilityId
    connectionId?: string
  },
  deps: GmailDraftDeps,
) => {
  const boundTeamId = input.teamId ?? (input.connectionId
    ? (await prisma.commsConnection.findUnique({
      where: { id: input.connectionId }, select: { teamId: true },
    }))?.teamId
    : undefined)
  try {
    return await loadUserGoogleCommsCredential(prisma, {
      organizationId: input.organizationId,
      teamId: boundTeamId ?? NO_SELECTED_TEAM_ID,
      ...(input.gmailAgentId ? { gmailAgentId: input.gmailAgentId } : {}),
      userId: input.userId,
      requiredScopes: getGoogleCapability(input.capabilityId).scopes,
      capabilityId: input.capabilityId,
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      encryptionSecret: deps.encryptionSecret,
    })
  } catch (error) {
    return mapCredentialError(error)
  }
}
export const composeDraftForUser = async (
  prisma: PrismaClient,
  input: ComposeDraftInput,
  deps: GmailDraftDeps & { signaturePersonName: import('./signature-person-name.js').SignaturePersonName },
): Promise<GmailDraftActionRecord> => {
  const requestId = input.idempotencyKey
  if (!requestId) throw new GmailDraftError('PROVIDER_FAILED', 'missing idempotency key')
  preflightGmailDraft(normalizeGmailDraftMessage(input.message), input.providerThreadId)
  const credential = await loadCredential(
    prisma,
    { ...input, capabilityId: 'gmail.compose' },
    deps,
  )
  const message = deps.automaticReplyHtml ? normalizeGmailDraftMessage(input.message)
    : await signGmailDraftMessage(prisma, { ...input, connectionId: credential.id, author: input.signatureAuthor,
      personName: deps.signaturePersonName })
  const fingerprintFor = (threadId?: string) =>
    bindAutomaticReplyHtml(fingerprintMessage(message, threadId), deps.automaticReplyHtml)
  const prepared = preflightGmailDraft(message, input.providerThreadId)
  const known = await prisma.gmailDraftAction.findUnique({
    where: { connectionId_clientRequestId: { connectionId: credential.id, clientRequestId: requestId } },
  })
  // An idempotency key names one exact provider draft, never new visible words.
  if (known) {
    return knownDraftReplay(
      known,
      fingerprintFor(known.providerThreadId ?? input.providerThreadId),
      input.replaySend,
    )
  }
  const fingerprint = fingerprintFor(input.providerThreadId)
  const now = deps.now?.() ?? new Date()
  let action
  try {
    action = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${credential.id}::uuid FOR SHARE`
      try {
        await selectUserGoogleConnection(tx, {
          ...input, connectionId: credential.id, capabilityId: 'gmail.compose',
          requiredScopes: getGoogleCapability('gmail.compose').scopes,
        })
      } catch (error) {
        return mapCredentialError(error)
      }
      return tx.gmailDraftAction.create({
        data: {
          organizationId: input.organizationId,
          ownerUserId: credential.ownerUserId,
          connectionId: credential.id,
          clientRequestId: requestId,
          providerThreadId: input.providerThreadId ?? null,
          contentFingerprint: fingerprint,
          state: 'creating',
          claimedAt: now,
        },
      })
    })
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'P2002') throw error
    // A concurrent replay won the unique action insert. Re-read its durable
    // state and apply the exact same content/state checks as the fast path.
    const raced = await prisma.gmailDraftAction.findUnique({
      where: {
        connectionId_clientRequestId: {
          connectionId: credential.id,
          clientRequestId: requestId,
        },
      },
    })
    if (!raced) throw new GmailDraftError('DELIVERY_UNKNOWN')
    return knownDraftReplay(
      raced,
      fingerprintFor(raced.providerThreadId ?? input.providerThreadId),
      input.replaySend,
    )
  }
  const fetchImpl = gmailFetch(deps)
  let ref: Awaited<ReturnType<typeof createPreparedGmailDraft>>
  try {
    ref = await createPreparedGmailDraft(
      fetchImpl,
      credential.credential.accessToken,
      prepared,
    )
  } catch (error) {
    await prisma.gmailDraftAction.updateMany({
      where: { id: action.id, state: 'creating' },
      data: { state: 'delivery_unknown', claimedAt: null },
    })
    throw new GmailDraftError('DELIVERY_UNKNOWN', (error as Error).message)
  }
  const providerThreadId = ref.threadId ?? input.providerThreadId ?? null
  let row
  try {
    const settled = await prisma.gmailDraftAction.updateMany({
      where: { id: action.id, state: 'creating', claimedAt: now },
      data: {
        providerDraftId: ref.id,
        providerThreadId,
        contentFingerprint: fingerprintFor(providerThreadId ?? undefined),
        state: 'draft',
        claimedAt: null,
      },
    })
    if (settled.count !== 1) throw new GmailDraftError('DELIVERY_UNKNOWN')
    row = await prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: action.id } })
  } catch (error) {
    await prisma.gmailDraftAction.updateMany({
      where: { id: action.id, state: 'creating' },
      data: { state: 'delivery_unknown', claimedAt: null },
    })
    throw new GmailDraftError('DELIVERY_UNKNOWN', (error as Error).message)
  }
  return toRecord(row)
}
export const updateDraftForUser = async (
  prisma: PrismaClient,
  input: ComposeDraftInput & { draftActionId: string },
  deps: GmailDraftDeps,
): Promise<GmailDraftActionRecord> => {
  const existing = await prisma.gmailDraftAction.findFirst({
    where: {
      id: input.draftActionId,
      organizationId: input.organizationId,
      ownerUserId: input.userId,
    },
  })
  if (!existing || existing.state === 'sent' || existing.state === 'discarded') {
    throw new GmailDraftError('DRAFT_NOT_FOUND')
  }
  if (!existing.providerDraftId || existing.state === 'creating' || existing.state === 'delivery_unknown') {
    throw new GmailDraftError('DELIVERY_UNKNOWN')
  }
  if (existing.state !== 'draft') throw new GmailDraftError('DRAFT_NOT_SENDABLE')
  if (input.connectionId && input.connectionId !== existing.connectionId) {
    throw new GmailDraftError('DRAFT_NOT_FOUND')
  }
  // Refuse deterministic caller content before even the live Gmail read.
  const requested = normalizeGmailDraftMessage(input.message)
  preflightGmailDraft(requested, existing.providerThreadId ?? undefined)
  const credential = await loadCredential(
    prisma,
    { ...input, connectionId: existing.connectionId, capabilityId: 'gmail.compose' },
    deps,
  )
  // Claim before changing Gmail. Sending also claims `draft` first, so neither
  // operation can validate one provider version and later overwrite the
  // other's durable state.
  const claimedAt = deps.now?.() ?? new Date()
  const claimed = await prisma.gmailDraftAction.updateMany({
    where: { id: existing.id, state: 'draft' },
    data: { state: 'updating', claimedAt },
  })
  if (claimed.count !== 1) throw new GmailDraftError('DRAFT_NOT_SENDABLE')
  let ref: Awaited<ReturnType<typeof updatePreparedGmailDraft>>
  let live: Awaited<ReturnType<typeof getGmailDraft>>
  let update: { message: ComposeDraftInput['message']; prepared: PreparedGmailDraft }
  try {
    live = await getGmailDraft(
      gmailFetch(deps), credential.credential.accessToken, existing.providerDraftId,
    )
    if (!isSendableDraft(live, existing.contentFingerprint)) {
      throw new GmailDraftError('DRAFT_NOT_SENDABLE', 'edit this draft in Gmail')
    }
    if (input.retainedAttachmentFingerprints && fingerprintOf(live) !== existing.contentFingerprint) {
      throw new GmailDraftError('DRAFT_CHANGED')
    }
    update = prepareGmailDraftUpdate(requested, live, existing.providerThreadId ?? undefined,
      input.retainedAttachmentFingerprints)
  } catch (error) {
    // This was only a read/shape validation. No provider mutation has begun,
    // so an owned claim can safely be made editable again.
    await prisma.gmailDraftAction.updateMany({
      where: { id: existing.id, state: 'updating', claimedAt },
      data: { state: 'draft', claimedAt: null },
    })
    if (error instanceof GmailDraftError) throw error
    throw new GmailDraftError('PROVIDER_FAILED', (error as Error).message)
  }
  try {
    // This is the provider mutation boundary. Do not ever recover this claim:
    // a timed-out PUT can still have changed Gmail after this process dies.
    const mutationClaimed = await prisma.gmailDraftAction.updateMany({
      where: { id: existing.id, state: 'updating', claimedAt },
      data: { state: 'update_unknown' },
    })
    if (mutationClaimed.count !== 1) throw new GmailDraftError('DRAFT_NOT_SENDABLE')
    ref = await updatePreparedGmailDraft(
      gmailFetch(deps),
      credential.credential.accessToken,
      existing.providerDraftId,
      update.prepared,
    )
  } catch {
    // The provider call either began or we cannot prove it did not. Keep the
    // row locked rather than allowing an ABA edit to overwrite unknown Gmail
    // bytes. This is deliberately distinct from delivery_unknown.
    throw new GmailDraftError('DRAFT_NOT_SENDABLE', 'draft update is unconfirmed; inspect it in Gmail')
  }
  const providerThreadId = ref.threadId ?? existing.providerThreadId
  const fingerprint = fingerprintMessage(update.message, providerThreadId ?? undefined)
  const persisted = await prisma.gmailDraftAction.updateMany({
    where: { id: existing.id, state: 'update_unknown', claimedAt },
    data: {
      contentFingerprint: fingerprint,
      providerThreadId,
      revision: { increment: 1 },
      state: 'draft',
      claimedAt: null,
    },
  })
  if (persisted.count !== 1) throw new GmailDraftError('DELIVERY_UNKNOWN')
  const row = await prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: existing.id } })
  return toRecord(row)
}
export const readDraftForUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId?: string; userId: string; draftActionId: string; gmailAgentId?: string },
  deps: GmailDraftDeps,
): Promise<GmailDraftContent & { action: GmailDraftActionRecord }> => {
  const existing = await prisma.gmailDraftAction.findFirst({
    where: {
      id: input.draftActionId,
      organizationId: input.organizationId,
      ownerUserId: input.userId,
    },
  })
  if (!existing) throw new GmailDraftError('DRAFT_NOT_FOUND')
  if (!existing.providerDraftId || existing.state === 'creating' || existing.state === 'delivery_unknown') {
    throw new GmailDraftError('DELIVERY_UNKNOWN')
  }
  const credential = await loadCredential(
    prisma,
    { ...input, connectionId: existing.connectionId, capabilityId: 'gmail.compose' },
    deps,
  )
  let content: Awaited<ReturnType<typeof getGmailDraft>>
  try {
    content = await getGmailDraft(
      gmailFetch(deps),
      credential.credential.accessToken,
      existing.providerDraftId,
    )
  } catch (error) {
    throw new GmailDraftError('PROVIDER_FAILED', (error as Error).message)
  }
  return { ...content, action: toRecord(existing) }
}

export const sendDraftForUser = async (
  prisma: PrismaClient,
  input: SendDraftInput,
  deps: GmailDraftDeps,
): Promise<SendDraftResult> => {
  const now = deps.now?.() ?? new Date()
  const existing = await prisma.gmailDraftAction.findFirst({
    where: {
      id: input.draftActionId,
      organizationId: input.organizationId,
      ownerUserId: input.userId,
    },
  })
  if (!existing) throw new GmailDraftError('DRAFT_NOT_FOUND')
  if (input.authorizeAgentSend && (input.holdMs || !await input.authorizeAgentSend())) {
    throw new GmailDraftError('DRAFT_NOT_SENDABLE', 'human Send approval is required')
  }
  if (input.connectionId && input.connectionId !== existing.connectionId) {
    throw new GmailDraftError('DRAFT_NOT_FOUND')
  }
  if (existing.state === 'creating' || existing.state === 'delivery_unknown' || !existing.providerDraftId) {
    throw new GmailDraftError('DELIVERY_UNKNOWN')
  }
  if (existing.state !== 'draft') throw new GmailDraftError('DRAFT_NOT_SENDABLE')
  const expected = input.expectedFingerprint ?? existing.contentFingerprint
  if (expected !== existing.contentFingerprint) throw new GmailDraftError('DRAFT_CHANGED')

  // Claim before reading Gmail so validation owns the dispatched content.
  const claimed = await prisma.gmailDraftAction.updateMany({
    where: { id: existing.id, state: 'draft' },
    data: {
      state: 'sending',
      // A validating send is not yet dispatchable. Recovery treats its stale
      // claim as a draft because it has not crossed the provider send boundary.
      sendAfter: null, heldHumanSendFingerprint: null,
      claimedAt: now, ...NEW_DRAFT_SEND,
    },
  })
  if (claimed.count !== 1) throw new GmailDraftError('DRAFT_NOT_SENDABLE')
  const releaseValidation = () => prisma.gmailDraftAction.updateMany({
    where: { id: existing.id, state: 'sending', sendAfter: null, claimedAt: now },
    data: { state: 'draft', sendAfter: null, claimedAt: null, heldHumanSendFingerprint: null },
  })

  let credential
  try {
    credential = await loadCredential(
      prisma,
      {
        organizationId: input.organizationId,
        ...(input.teamId ? { teamId: input.teamId } : {}),
        ...(input.gmailAgentId ? { gmailAgentId: input.gmailAgentId } : {}),
        userId: input.userId,
        connectionId: existing.connectionId,
        capabilityId: 'gmail.compose',
      },
      deps,
    )
  } catch (error) {
    await releaseValidation()
    throw error
  }

  // Re-read from Gmail, never from our own row: the draft is mutable outside
  // Nessie too, and this is the whole point of the fingerprint.
  let content: Awaited<ReturnType<typeof getGmailDraft>>
  try {
    content = await getGmailDraft(
      gmailFetch(deps),
      credential.credential.accessToken,
      existing.providerDraftId,
    )
  } catch (error) {
    await releaseValidation()
    throw new GmailDraftError('PROVIDER_FAILED', (error as Error).message, { cause: error })
  }
  if (!isSendableDraft(content, expected)) {
    await releaseValidation()
    throw new GmailDraftError('DRAFT_NOT_SENDABLE', 'edit this unsupported draft in Gmail')
  }
  const live = bindAutomaticReplyHtml(fingerprintOf(content), deps.automaticReplyHtml)
  if (live !== expected) {
    await releaseValidation()
    throw new GmailDraftError('DRAFT_CHANGED')
  }
  await requireDeliverableDraft(prisma, deps, existing.connectionId, content).catch(async (error: unknown) => {
    await releaseValidation()
    throw error
  })

  if (input.holdMs && input.holdMs > 0) {
    const sendAfter = new Date((deps.now?.() ?? new Date()).getTime() + input.holdMs)
    const published = await prisma.gmailDraftAction.updateMany({
      where: { id: existing.id, state: 'sending', sendAfter: null, claimedAt: now },
      data: { sendAfter, claimedAt: null, heldHumanSendFingerprint: expected },
    })
    if (published.count !== 1) throw new GmailDraftError('DRAFT_NOT_SENDABLE')
    const held = await prisma.gmailDraftAction.findUniqueOrThrow({
      where: { id: existing.id },
    })
    return {
      status: 'held',
      sendAfter: held.sendAfter ?? sendAfter,
      action: toRecord(held),
    }
  }
  return dispatchClaimedDraft(prisma, existing.id, deps, now, input.authorizeAgentSend)
}

export {
  dispatchClaimedDraft,
  resolveStaleGmailDispatches,
  resolveStaleGmailDraftValidations,
  resolveStaleGmailDraftUpdates,
  STALE_CLAIM_WINDOW_MS,
} from './gmail-draft-dispatch.js'
export { discardDraftForUser } from './gmail-draft-discard.js'

/** Cancel a held send inside the undo window. */
export const undoHeldSend = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; draftActionId: string },
  deps: { now?: () => Date } = {},
): Promise<GmailDraftActionRecord> => {
  const now = deps.now?.() ?? new Date()
  const whereOwned = {
    id: input.draftActionId,
    organizationId: input.organizationId,
    ownerUserId: input.userId,
  }
  const claimed = await prisma.gmailDraftAction.updateMany({
    where: {
      ...whereOwned,
      state: 'sending',
      sendAfter: { gt: now },
    },
    data: { state: 'draft', sendAfter: null, claimedAt: null, heldHumanSendFingerprint: null,
      ...NEW_DRAFT_SEND, undoneAt: now },
  })
  if (claimed.count !== 1) {
    const existing = await prisma.gmailDraftAction.findFirst({ where: whereOwned })
    if (!existing) throw new GmailDraftError('DRAFT_NOT_FOUND')
    if (existing.state === 'draft') return toRecord(existing)
    throw new GmailDraftError('DRAFT_NOT_SENDABLE')
  }
  const row = await prisma.gmailDraftAction.findUniqueOrThrow({
    where: { id: input.draftActionId },
  })
  return toRecord(row)
}
/** Attach the chat message that carries this draft's card. */
export const attachDraftMessage = async (
  prisma: Prisma.TransactionClient,
  draftActionId: string,
  messageId: string,
): Promise<void> => {
  await prisma.gmailDraftAction.update({
    where: { id: draftActionId },
    data: { messageId },
  })
}

export type { Prisma as GmailDraftPrisma }
export type {
  ComposeDraftInput,
  GmailDraftActionRecord,
  SendDraftInput,
  SendDraftResult,
} from './gmail-draft-record.js'
