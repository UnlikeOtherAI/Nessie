import { randomUUID } from 'node:crypto'
import { auditAgentStoreMutation } from '../audit.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { parseAgentListingFindingDecisions, serializeAgentListingFindingDecisions } from '@nessie/db'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  agentStoreDetectorRequirement,
  type AgentStoreFindingDecisionBody,
  type AgentStoreItemPatch,
  type AgentStoreVersionDetail,
  type AgentStoreVersionPatch,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { publishAudiencesFor, type AgentStoreDeps } from '../authority.js'
import { formatListingItemText, parseChecklistItemText, parseScheduleItemText, preparedItemTitle } from '../checks/item-text.js'
import { parseStoredFindings, preparedTextDigest } from '../checks/stored-findings.js'
import { AgentStoreError } from '../errors.js'
import { snapshotDeclarationText } from '../snapshot-config.js'
import { lockEditableVersion, lockVersion } from './gate.js'
import { enqueueAgentStorePrepare } from './prepare-job.js'
import { ITEMS_ALWAYS_INCLUDED, presentVersionDetail } from './version-read.js'
import { countsOfItems, loadManagedVersion, versionNotEditable, type ManagedVersion } from './version-rows.js'

/**
 * A manager's changes to an editable version (`draft`, `changes_requested`).
 * Each takes the version's row lock first, so it cannot interleave with a
 * publish or another edit, and every change to a text sets the item back to
 * `checking` with no findings and asks the worker again in the same
 * transaction: stale findings are never served over new text, and the job's
 * compare-and-set on the digest keeps an old check from landing on it.
 */

const itemNotFound = (): AgentStoreError => new AgentStoreError('AGENT_STORE_ITEM_NOT_FOUND', 'Item not found')

const shapeRefused = (): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_ITEM_SHAPE', 'This text no longer has the shape the Agent Store can carry.')

const placeOf = (managed: ManagedVersion) => ({
  id: managed.version.id,
  organizationId: managed.listing.organizationId,
  teamId: managed.listing.teamId,
})

const reread = async (prisma: PrismaClient, deps: AgentStoreDeps, actor: AuthorizedActionContext, versionId: string) =>
  presentVersionDetail(prisma, actor, await loadManagedVersion(prisma, deps, actor, versionId))

/** `PATCH /api/agent-store/versions/:versionId` — the listing's own words, its audience and byline. */
export const patchVersion = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  versionId: string,
  patch: AgentStoreVersionPatch,
): Promise<AgentStoreVersionDetail> => {
  const managed = await loadManagedVersion(prisma, deps, actor, versionId)
  if (patch.audience && !publishAudiencesFor(actor).includes(patch.audience)) {
    throw new AgentStoreError('AGENT_STORE_AUDIENCE_NOT_ALLOWED', 'You cannot publish to this audience.')
  }
  const words = patch.listing
  const changeNote = words?.changeNote?.trim() || null
  if (words && managed.version.number >= 2 && changeNote === null) {
    throw new AgentStoreError('AGENT_STORE_CHANGE_NOTE_REQUIRED', 'Say what changed in this version.')
  }
  await prisma.$transaction(async (tx) => {
    await lockEditableVersion(tx, versionId)
    await tx.agentListingVersion.update({
      data: {
        ...(patch.audience ? { audience: patch.audience } : {}),
        ...(patch.showPublisher === undefined ? {} : { showPublisher: patch.showPublisher }),
        ...(words
          ? {
            category: words.category,
            changeNote: managed.version.number >= 2 ? changeNote : null,
            description: words.description,
            name: words.name,
            role: words.role,
            summary: words.summary,
          }
          : {}),
      },
      where: { id: versionId },
    })
    if (!words) return
    // The listing's words are an item of their own, never edited as text:
    // regenerated from the form and checked again when they changed.
    const config = await tx.agentListingVersion.findUniqueOrThrow({
      where: { id: versionId }, select: { config: true },
    })
    const text = formatListingItemText({ ...words, declarations: snapshotDeclarationText(config.config) })
    const digest = preparedTextDigest(text)
    const changed = await tx.agentListingItem.updateMany({
      data: { findings: [], preparedDigest: digest, preparedText: text, state: 'checking', title: words.name },
      where: { kind: 'listing', preparedDigest: { not: digest }, versionId },
    })
    if (changed.count > 0) await enqueueAgentStorePrepare(tx, actor, placeOf(managed))
  })
  return reread(prisma, deps, actor, versionId)
}

/** A checklist or a schedule must still parse; prose is any text. */
const assertItemShape = (kind: string, text: string): void => {
  if (kind === 'checklist' && parseChecklistItemText(text) === null) throw shapeRefused()
  if (kind === 'schedule' && parseScheduleItemText(text) === null) throw shapeRefused()
}

const recountVersion = async (tx: Prisma.TransactionClient, versionId: string): Promise<void> => {
  const items = await tx.agentListingItem.findMany({
    select: { included: true, kind: true, memoryKind: true }, where: { versionId },
  })
  await tx.agentListingVersion.update({
    data: { counts: countsOfItems(items) as Prisma.InputJsonValue },
    where: { id: versionId },
  })
}

/**
 * `PATCH /api/agent-store/versions/:versionId/items/:itemId` — exactly one of
 * a new prepared text (checked again), a change of `included`, or `restart`
 * (rewritten again from the original, edits discarded).
 */
export const patchItem = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  versionId: string,
  itemId: string,
  patch: AgentStoreItemPatch,
): Promise<AgentStoreVersionDetail> => {
  const managed = await loadManagedVersion(prisma, deps, actor, versionId)
  await prisma.$transaction(async (tx) => {
    await lockEditableVersion(tx, versionId)
    const item = await tx.agentListingItem.findFirst({
      select: { id: true, kind: true, preparedDigest: true, sourceText: true },
      where: { id: itemId, versionId },
    })
    if (!item) throw itemNotFound()
    if (patch.preparedText !== undefined) {
      if (item.kind === 'listing') throw shapeRefused()
      assertItemShape(item.kind, patch.preparedText)
      const digest = preparedTextDigest(patch.preparedText)
      if (digest === item.preparedDigest) return
      await tx.agentListingItem.update({
        data: {
          edited: true, findings: [],
          title: preparedItemTitle(item.kind, patch.preparedText),
          preparedDigest: digest, preparedText: patch.preparedText, state: 'checking',
        },
        where: { id: item.id },
      })
      await enqueueAgentStorePrepare(tx, actor, placeOf(managed))
      return
    }
    if (patch.included !== undefined) {
      if (!patch.included && ITEMS_ALWAYS_INCLUDED.has(item.kind)) {
        throw new AgentStoreError('AGENT_STORE_ITEM_REQUIRED', 'This item is always part of the listing.')
      }
      await tx.agentListingItem.update({ data: { included: patch.included }, where: { id: item.id } })
      await recountVersion(tx, versionId)
      return
    }
    // Restart: the original is gone once a version was submitted, and the
    // listing's own words have none.
    if (item.kind === 'listing' || item.sourceText === null) throw versionNotEditable({ reason: 'no_original' })
    await tx.agentListingItem.update({
      data: { edited: false, findings: [], preparedDigest: '', preparedText: '', state: 'pending' },
      where: { id: item.id },
    })
    await enqueueAgentStorePrepare(tx, actor, placeOf(managed))
  })
  return reread(prisma, deps, actor, versionId)
}

/**
 * `PUT /api/agent-store/versions/:versionId/findings/:findingId/decision` —
 * keep a finding that asks for a decision, bound to the text it is about, or
 * undo it. A finding that must be fixed cannot be kept.
 */
export const decideFinding = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  versionId: string,
  findingId: string,
  body: AgentStoreFindingDecisionBody,
): Promise<AgentStoreVersionDetail> => {
  const managed = await loadManagedVersion(prisma, deps, actor, versionId)
  await prisma.$transaction(async (tx) => {
    await lockEditableVersion(tx, versionId)
    const items = await tx.agentListingItem.findMany({
      select: { findings: true, id: true, preparedDigest: true },
      where: { state: 'checked', versionId },
    })
    const found = items.flatMap((item) => parseStoredFindings(item.findings)
      .filter((finding) => finding.id === findingId)
      .map((finding) => ({ finding, item })))[0]
    if (!found) throw new AgentStoreError('AGENT_STORE_ITEM_NOT_FOUND', 'Finding not found', { findingId })
    const versionRow = await tx.agentListingVersion.findUnique({
      where: { id: versionId },
      select: { findingDecisions: true },
    })
    const existingDecisions = parseAgentListingFindingDecisions(versionRow?.findingDecisions)
    if (!body.keep) {
      const next = existingDecisions.filter((d) => !(d.itemId === found.item.id && d.findingId === findingId))
      await tx.agentListingVersion.update({
        where: { id: versionId },
        data: { findingDecisions: serializeAgentListingFindingDecisions(next) },
      })
      return
    }
    const requirement = agentStoreDetectorRequirement(found.finding.detector, managed.version.audience)
    if (requirement !== 'decide') {
      throw new AgentStoreError(
        'AGENT_STORE_GATE_NOT_PASSED', 'This finding cannot be kept; the text must change.', { requirement },
      )
    }
    const now = new Date()
    const prior = existingDecisions.find((d) => d.itemId === found.item.id && d.findingId === findingId)
    const updatedDecision = {
      id: prior?.id || randomUUID(),
      itemId: found.item.id,
      findingId,
      itemDigest: found.item.preparedDigest,
      decidedByUserId: actor.actor.actorId,
      decidedAt: now,
    }
    const next = [
      ...existingDecisions.filter((d) => !(d.itemId === found.item.id && d.findingId === findingId)),
      updatedDecision,
    ]
    await tx.agentListingVersion.update({
      where: { id: versionId },
      data: { findingDecisions: serializeAgentListingFindingDecisions(next) },
    })
  })
  return reread(prisma, deps, actor, versionId)
}

/** The statuses a publisher may throw away: anything open but a version in review, which is taken back first. */
const DISCARDABLE = new Set(['preparing', 'failed', 'draft', 'changes_requested'])

/** `DELETE /api/agent-store/versions/:versionId` — the version is kept as `discarded`; its items are deleted. */
export const discardVersion = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  versionId: string,
): Promise<{ listingId: string; number: number }> => {
  const managed = await loadManagedVersion(prisma, deps, actor, versionId)
  await prisma.$transaction(async (tx) => {
    const status = await lockVersion(tx, versionId)
    if (!DISCARDABLE.has(status)) throw versionNotEditable({ status })
    await tx.agentListingItem.deleteMany({ where: { versionId } })
    await tx.agentListingVersion.update({
      data: { avatarAttachmentId: null, selection: Prisma.DbNull, status: 'discarded' },
      where: { id: versionId },
    })
  })
  // The picture copy was this version's alone: it was never published.
  const picture = managed.version.avatarAttachmentId
  if (picture) {
    await deps.files.delete(picture, managed.listing.organizationId, attributionFromActorContext(actor))
      .catch(() => false)
  }
  return { listingId: managed.listing.id, number: managed.version.number }
}

/** `POST /api/agent-store/versions/:versionId/take-back` — a submission returns to its publisher as a draft. */
export const takeBackVersion = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  versionId: string,
): Promise<{ detail: AgentStoreVersionDetail; listingId: string }> => {
  const managed = await loadManagedVersion(prisma, deps, actor, versionId)
  await prisma.$transaction(async (tx) => {
    const taken = await tx.agentListingVersion.updateMany({
      data: { gateDigest: null, status: 'draft', submittedAt: null, submittedByUserId: null },
      where: { id: versionId, status: 'in_review' },
    })
    if (taken.count === 0) {
      throw new AgentStoreError('AGENT_STORE_ALREADY_DECIDED', 'This version is no longer waiting for review.')
    }
    await auditAgentStoreMutation(tx, actor, 'agent_listing.taken_back', managed.listing.id, {
      audience: managed.version.audience, number: managed.version.number, versionId,
    })
  })
  return { detail: await reread(prisma, deps, actor, versionId), listingId: managed.listing.id }
}

/**
 * `POST /api/agent-store/versions/:versionId/prepare` — a version that could
 * not be prepared goes back to `preparing`: every item the model could not
 * finish starts again from its original, and the worker is asked again.
 */
export const prepareVersionAgain = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  versionId: string,
): Promise<AgentStoreVersionDetail> => {
  const managed = await loadManagedVersion(prisma, deps, actor, versionId)
  await prisma.$transaction(async (tx) => {
    const status = await lockVersion(tx, versionId)
    if (status !== 'failed') throw versionNotEditable({ status })
    await tx.agentListingItem.updateMany({
      data: { edited: false, findings: [], preparedDigest: '', preparedText: '', state: 'pending' },
      where: { kind: { not: 'listing' }, sourceText: { not: null }, state: 'unprepared', versionId },
    })
    // The listing's own words are never rewritten: they are only checked again.
    await tx.agentListingItem.updateMany({
      data: { findings: [], state: 'checking' },
      where: { kind: 'listing', state: 'unprepared', versionId },
    })
    await tx.agentListingVersion.update({ data: { failure: null, status: 'preparing' }, where: { id: versionId } })
    await enqueueAgentStorePrepare(tx, actor, placeOf(managed))
  })
  return reread(prisma, deps, actor, versionId)
}
