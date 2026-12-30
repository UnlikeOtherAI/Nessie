import type { Prisma, PrismaClient } from '@prisma/client'
import {
  createMicrosoftDraft,
  deleteMicrosoftDraft,
  updateMicrosoftDraft,
  type MicrosoftMailComposeInput,
} from '@nessie/comms-microsoft'

import { selectUserMicrosoftConnection } from './comms-account-selection.js'
import { answersReplay } from './draft-delivery.js'
import { NEW_DRAFT_SEND } from './draft-send-settlement.js'
import { dispatchClaimedMicrosoftDraft } from './microsoft-draft-dispatch.js'
import {
  draftClient,
  draftFingerprint,
  isLiveDraftUnchanged,
  isMissingDraft,
  loadMicrosoftDraftCredential,
  MicrosoftDraftError,
  readLiveMicrosoftDraft,
  requestFingerprint,
  requestPartOf,
  toMicrosoftRecord,
  type MicrosoftDraftActionRecord,
  type MicrosoftDraftContent,
  type MicrosoftDraftDeps,
} from './microsoft-draft-record.js'
import { signOutgoingMail } from './email-signature.js'
import { requireDeliverableDraft, UndeliverableRecipientError } from './recipient-domains.js'
import type { SignaturePersonName } from './signature-person-name.js'
import { richMailBody, signRichMail } from './rich-mail-body.js'

export {
  MicrosoftDraftError,
  type MicrosoftDraftActionRecord,
  type MicrosoftDraftContent,
  type MicrosoftDraftDeps,
  type MicrosoftDraftErrorCode,
} from './microsoft-draft-record.js'
export {
  dispatchClaimedMicrosoftDraft,
  resolveStaleMicrosoftDispatches,
  resolveStaleMicrosoftDraftClaims,
} from './microsoft-draft-dispatch.js'

export type ComposeMicrosoftDraftInput = {
  organizationId: string
  /** The team the draft is made in: only an account connected in it is used. */
  teamId: string
  userId: string
  connectionId?: string
  /** `format: 'rich'` reads `body` as HTML the person formatted. */
  message: MicrosoftMailComposeInput
  providerThreadId?: string
  idempotencyKey?: string
  /** The draft exists only to be sent: see `answersReplay`. */
  replaySend?: boolean
  includeSignature?: boolean
}

/** The message as Graph is given it: sanitized when rich, and signed when new. */
const prepareMessage = (input: ComposeMicrosoftDraftInput): MicrosoftMailComposeInput => ({
  ...input.message,
  ...(input.providerThreadId ? { providerThreadId: input.providerThreadId } : {}),
  ...(input.message.format === 'rich' ? { body: richMailBody(input.message.body).html } : {}),
})

const signMessage = async (
  prisma: PrismaClient,
  input: ComposeMicrosoftDraftInput,
  connectionId: string,
  personName: SignaturePersonName,
): Promise<MicrosoftMailComposeInput> => {
  const message = prepareMessage(input)
  const connection = await prisma.commsConnection.findFirst({
    where: { id: connectionId, organizationId: input.organizationId },
    select: { externalUserId: true, teamId: true },
  })
  if (!connection) return message
  const signature = {
    organizationId: input.organizationId, teamId: connection.teamId, kind: 'comms' as const,
    mailboxId: connectionId, address: connection.externalUserId, personName,
    author: { kind: 'person' as const, userId: input.userId, include: input.includeSignature },
  }
  if (message.format === 'rich') {
    const rich = await signRichMail(prisma, { ...signature, body: message.body, inlinePictures: false })
    return { ...message, body: rich.html }
  }
  const signed = await signOutgoingMail(prisma, {
    ...signature, body: message.body, format: 'plain', mediaAuthority: 'refuse',
  })
  return { ...message, body: signed.text }
}

const findOwned = (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; draftActionId: string },
) => prisma.microsoftDraftAction.findFirst({
  where: { id: input.draftActionId, organizationId: input.organizationId, ownerUserId: input.userId },
})

export const composeMicrosoftDraftForUser = async (
  prisma: PrismaClient,
  input: ComposeMicrosoftDraftInput,
  deps: MicrosoftDraftDeps & { signaturePersonName: SignaturePersonName },
): Promise<MicrosoftDraftActionRecord> => {
  const requestId = input.idempotencyKey
  if (!requestId) throw new MicrosoftDraftError('PROVIDER_FAILED', 'missing idempotency key')
  const credential = await loadMicrosoftDraftCredential(prisma, { ...input, capabilityId: 'mail.write' }, deps)
  const message = await signMessage(prisma, input, credential.id, deps.signaturePersonName)
  const request = requestFingerprint(message)
  const key = { connectionId_clientRequestId: { connectionId: credential.id, clientRequestId: requestId } }
  // An idempotency key names one exact provider draft, never new visible words.
  const replay = (known: Parameters<typeof toMicrosoftRecord>[0]) => {
    if (requestPartOf(known.contentFingerprint) !== request) throw new MicrosoftDraftError('DRAFT_CHANGED')
    if (answersReplay(known, input.replaySend)) return toMicrosoftRecord(known)
    throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  }
  const known = await prisma.microsoftDraftAction.findUnique({ where: key })
  if (known) return replay(known)
  const now = deps.now?.() ?? new Date()
  let action
  try {
    action = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${credential.id}::uuid FOR SHARE`
      await selectUserMicrosoftConnection(tx as unknown as PrismaClient, {
        organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
        connectionId: credential.id, capabilityId: 'mail.write',
      })
      return tx.microsoftDraftAction.create({
        data: {
          organizationId: input.organizationId,
          ownerUserId: credential.ownerUserId,
          connectionId: credential.id,
          clientRequestId: requestId,
          providerThreadId: input.providerThreadId ?? null,
          contentFingerprint: request,
          state: 'creating',
          claimedAt: now,
        },
      })
    })
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'P2002') throw error
    const raced = await prisma.microsoftDraftAction.findUnique({ where: key })
    if (!raced) throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
    return replay(raced)
  }
  try {
    const client = draftClient(deps)
    const ref = await createMicrosoftDraft(client, credential.credential.accessToken, message)
    const live = await readLiveMicrosoftDraft(client, credential.credential.accessToken, ref.id)
    const settled = await prisma.microsoftDraftAction.updateMany({
      where: { id: action.id, state: 'creating', claimedAt: now },
      data: {
        providerDraftId: ref.id, providerThreadId: ref.threadId,
        contentFingerprint: draftFingerprint(request, live), state: 'draft', claimedAt: null,
      },
    })
    if (settled.count !== 1) throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  } catch (error) {
    await prisma.microsoftDraftAction.updateMany({
      where: { id: action.id, state: 'creating' },
      data: { state: 'delivery_unknown', claimedAt: null },
    })
    throw new MicrosoftDraftError('DELIVERY_UNKNOWN', (error as Error).message)
  }
  return toMicrosoftRecord(await prisma.microsoftDraftAction.findUniqueOrThrow({ where: { id: action.id } }))
}

export const updateMicrosoftDraftForUser = async (
  prisma: PrismaClient,
  input: ComposeMicrosoftDraftInput & { draftActionId: string },
  deps: MicrosoftDraftDeps,
): Promise<MicrosoftDraftActionRecord> => {
  const existing = await findOwned(prisma, input)
  if (!existing || existing.state === 'sent' || existing.state === 'discarded'
    || (input.connectionId && input.connectionId !== existing.connectionId)) {
    throw new MicrosoftDraftError('DRAFT_NOT_FOUND')
  }
  if (!existing.providerDraftId || existing.state === 'creating' || existing.state === 'delivery_unknown') {
    throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  }
  const credential = await loadMicrosoftDraftCredential(
    prisma, { ...input, connectionId: existing.connectionId, capabilityId: 'mail.write' }, deps,
  )
  // The words already carry the signature they were first given.
  const message = prepareMessage({ ...input,
    providerThreadId: existing.providerThreadId ?? input.providerThreadId })
  const claimedAt = deps.now?.() ?? new Date()
  const claimed = await prisma.microsoftDraftAction.updateMany({
    where: { id: existing.id, state: 'draft' }, data: { state: 'update_unknown', claimedAt },
  })
  if (claimed.count !== 1) throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
  let live: MicrosoftDraftContent
  try {
    const client = draftClient(deps)
    await updateMicrosoftDraft(client, credential.credential.accessToken, existing.providerDraftId, message)
    live = await readLiveMicrosoftDraft(client, credential.credential.accessToken, existing.providerDraftId)
  } catch {
    // Outlook may have taken the change; the row stays locked for a person to check.
    throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE', 'draft update is unconfirmed; inspect it in Outlook')
  }
  const persisted = await prisma.microsoftDraftAction.updateMany({
    where: { id: existing.id, state: 'update_unknown', claimedAt },
    data: {
      contentFingerprint: draftFingerprint(requestFingerprint(message), live),
      revision: { increment: 1 }, state: 'draft', claimedAt: null,
    },
  })
  if (persisted.count !== 1) throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  return toMicrosoftRecord(await prisma.microsoftDraftAction.findUniqueOrThrow({ where: { id: existing.id } }))
}

export const getMicrosoftDraftForUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId?: string; userId: string; draftActionId: string },
  deps: MicrosoftDraftDeps,
): Promise<MicrosoftDraftContent & { action: MicrosoftDraftActionRecord }> => {
  const existing = await findOwned(prisma, input)
  if (!existing) throw new MicrosoftDraftError('DRAFT_NOT_FOUND')
  if (!existing.providerDraftId || existing.state === 'creating' || existing.state === 'delivery_unknown') {
    throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  }
  const credential = await loadMicrosoftDraftCredential(
    prisma, { ...input, connectionId: existing.connectionId, capabilityId: 'mail.write' }, deps,
  )
  try {
    const live = await readLiveMicrosoftDraft(
      draftClient(deps), credential.credential.accessToken, existing.providerDraftId,
    )
    return { ...live, action: toMicrosoftRecord(existing) }
  } catch (error) {
    if (error instanceof MicrosoftDraftError) throw error
    if (isMissingDraft(error)) throw new MicrosoftDraftError('DRAFT_NOT_FOUND')
    throw new MicrosoftDraftError('PROVIDER_FAILED', (error as Error).message)
  }
}

/** Discard only an editable draft; a held send is cancelled through Undo. */
export const discardMicrosoftDraftForUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; draftActionId: string },
  deps: MicrosoftDraftDeps,
): Promise<MicrosoftDraftActionRecord> => {
  const existing = await findOwned(prisma, input)
  if (!existing) throw new MicrosoftDraftError('DRAFT_NOT_FOUND')
  if (existing.state !== 'draft') throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
  if (!existing.providerDraftId) throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  const credential = await loadMicrosoftDraftCredential(
    prisma, { ...input, connectionId: existing.connectionId, capabilityId: 'mail.write' }, deps,
  )
  const claimed = await prisma.microsoftDraftAction.updateMany({
    where: { id: existing.id, state: 'draft' },
    data: { state: 'discarded', sendAfter: null, claimedAt: null },
  })
  if (claimed.count !== 1) throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
  // Send authority is already revoked; a provider copy that survives cannot be sent by Nessie.
  await deleteMicrosoftDraft(draftClient(deps), credential.credential.accessToken, existing.providerDraftId)
    .catch(() => undefined)
  return toMicrosoftRecord(await prisma.microsoftDraftAction.findUniqueOrThrow({ where: { id: existing.id } }))
}

export type SendMicrosoftDraftResult =
  | { status: 'held'; sendAfter: Date; action: MicrosoftDraftActionRecord }
  | { status: 'sent'; sentMessageId: string; action: MicrosoftDraftActionRecord }

export const sendMicrosoftDraftForUser = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    teamId?: string
    userId: string
    draftActionId: string
    connectionId?: string
    expectedFingerprint?: string
    holdMs?: number
  },
  deps: MicrosoftDraftDeps,
): Promise<SendMicrosoftDraftResult> => {
  const now = deps.now?.() ?? new Date()
  const existing = await findOwned(prisma, input)
  if (!existing || (input.connectionId && input.connectionId !== existing.connectionId)) {
    throw new MicrosoftDraftError('DRAFT_NOT_FOUND')
  }
  if (existing.state === 'creating' || existing.state === 'delivery_unknown' || !existing.providerDraftId) {
    throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  }
  if (existing.state !== 'draft') throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
  const expected = input.expectedFingerprint ?? existing.contentFingerprint
  if (expected !== existing.contentFingerprint) throw new MicrosoftDraftError('DRAFT_CHANGED')
  const claimed = await prisma.microsoftDraftAction.updateMany({
    where: { id: existing.id, state: 'draft' },
    data: { state: 'sending', sendAfter: null, heldHumanSendFingerprint: null, claimedAt: now, ...NEW_DRAFT_SEND },
  })
  if (claimed.count !== 1) throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
  try {
    const credential = await loadMicrosoftDraftCredential(
      prisma, { ...input, connectionId: existing.connectionId, capabilityId: 'mail.send' }, deps,
    )
    const live = await readLiveMicrosoftDraft(
      draftClient(deps), credential.credential.accessToken, existing.providerDraftId,
    )
    if (!isLiveDraftUnchanged(expected, live)) throw new MicrosoftDraftError('DRAFT_CHANGED')
    await requireDeliverableDraft(prisma, deps, existing.connectionId, live)
  } catch (error) {
    await prisma.microsoftDraftAction.updateMany({
      where: { id: existing.id, state: 'sending', sendAfter: null, claimedAt: now },
      data: { state: 'draft', claimedAt: null },
    })
    if (error instanceof MicrosoftDraftError || error instanceof UndeliverableRecipientError) throw error
    throw new MicrosoftDraftError('PROVIDER_FAILED', (error as Error).message)
  }
  if (input.holdMs && input.holdMs > 0) {
    const sendAfter = new Date((deps.now?.() ?? new Date()).getTime() + input.holdMs)
    const published = await prisma.microsoftDraftAction.updateMany({
      where: { id: existing.id, state: 'sending', sendAfter: null, claimedAt: now },
      data: { sendAfter, claimedAt: null, heldHumanSendFingerprint: expected },
    })
    if (published.count !== 1) throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
    const held = await prisma.microsoftDraftAction.findUniqueOrThrow({ where: { id: existing.id } })
    return { status: 'held', sendAfter, action: toMicrosoftRecord(held) }
  }
  return dispatchClaimedMicrosoftDraft(prisma, existing.id, deps, now)
}

/** Cancel a held send inside the undo window. */
export const undoHeldMicrosoftSend = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; draftActionId: string; now?: Date },
): Promise<MicrosoftDraftActionRecord> => {
  const now = input.now ?? new Date()
  const claimed = await prisma.microsoftDraftAction.updateMany({
    where: {
      id: input.draftActionId,
      organizationId: input.organizationId,
      ownerUserId: input.userId,
      state: 'sending',
      sendAfter: { gt: now },
    },
    data: { state: 'draft', sendAfter: null, claimedAt: null, heldHumanSendFingerprint: null,
      ...NEW_DRAFT_SEND, undoneAt: now },
  })
  if (claimed.count !== 1) {
    const existing = await findOwned(prisma, input)
    if (!existing) throw new MicrosoftDraftError('DRAFT_NOT_FOUND')
    if (existing.state === 'draft') return toMicrosoftRecord(existing)
    throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
  }
  return toMicrosoftRecord(
    await prisma.microsoftDraftAction.findUniqueOrThrow({ where: { id: input.draftActionId } }),
  )
}

/** Attach the chat message that carries this draft's card. */
export const attachMicrosoftDraftMessage = async (
  prisma: Prisma.TransactionClient,
  draftActionId: string,
  messageId: string,
): Promise<void> => {
  await prisma.microsoftDraftAction.update({
    where: { id: draftActionId },
    data: { messageId },
  })
}
