import type { Prisma, PrismaClient } from '@prisma/client'
import {
  allKnowledgePageVersionsReadable, canWriteSpace, createNativeKnowledgeProvider,
  isAgentCoreDocumentPage, KnowledgeConflictError, KnowledgePageRevisionConflictError, loadSpaceViewer,
} from '@nessie/knowledge'
import {
  captureSavedActorAuthority, consumeActorHumanAuthority, createUoaHumanAdmission, liveEntitlementsMatchReader,
  prepareActorHumanAuthority, resolveDisclosureViewer, type HumanAuthorityAdmission,
} from '@nessie/runtime'
import { KnowledgePublicationReviewSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { documentTriggerOnPagePublished } from '@nessie/team-admin'
import { agentCoreDocumentEditRefusal, documentPublicationPolicy } from './knowledge-document-policy.js'
import type { ApprovalEffectResult, ApprovalForEffect } from './approval-effects.js'
import { emitAuditEvent } from './audit.js'
import { LocalCorePublicationRefused, lockLocalCorePublicationEditor } from './local-core-publication.js'
import { createKnowledgePublicationAttention } from './push-attention.js'

import { publicationReceiptFields, publicationVersionHash } from './approval-publication-receipt.js'
import { pairedApprovalActorWithRoles, PairedApprovalAuthorityError } from './mcp-agent/approval-authority.js'
const changed: ApprovalEffectResult = { documentPublicationOutcome: 'changed', note: 'draft or location changed — request publication again' }
const denied: ApprovalEffectResult = { documentPublicationOutcome: 'denied', note: 'resolver no longer has permission to publish this draft' }

export const runKnowledgePagePublishEffect = async (
  prisma: PrismaClient, approval: ApprovalForEffect, actorContext: AuthorizedActionContext,
  humanAuthority?: HumanAuthorityAdmission,
): Promise<ApprovalEffectResult> => {
  const review = KnowledgePublicationReviewSchema.safeParse(approval.context)
  // A pending request from before revision pinning cannot establish what the person saw.
  if (!review.success) return { documentPublicationOutcome: 'review_required', note: 'incomplete draft reference — request publication again' }
  const { pageId, revision, spaceId, versionId, draftRevision = 0 } = review.data
  const { actor, tenant } = actorContext
  const { organizationId, teamId } = tenant
  if (!teamId || actor.actorType !== 'user' || actorContext.actionContext.machinePurpose) return denied
  const paired = Boolean(actorContext.actionContext.agentCredentialId)

  let lockLocalEditor: ((tx: Prisma.TransactionClient) => Promise<void>) | undefined
  const provider = createNativeKnowledgeProvider(prisma, {
    onPagePublished: async (tx, event) => {
      if (paired) {
        const live = actorContext.actionContext.uoaIdentity ? await consumeActorHumanAuthority(tx, actorContext) : null
        if (live && live.status !== 'allowed') {
          if (live.status === 'denied') throw new PairedApprovalAuthorityError()
          throw new Error('Resolver authority is temporarily unavailable')
        }
        const current = live ? pairedApprovalActorWithRoles(actorContext, live) : actorContext
        if (!current) throw new PairedApprovalAuthorityError()
        const space = await tx.knowledgeSpace.findUnique({
          where: { id: event.spaceId }, select: { ownerAgentId: true, userId: true },
        })
        const target = { id: pageId, projectId: event.projectId }
        if (!space || !(await documentPublicationPolicy(tx, current, target, space)).allowed) {
          throw new PairedApprovalAuthorityError()
        }
      }
      await lockLocalEditor?.(tx)
      const receipt = await tx.approvalRequest.updateMany({
        where: { id: approval.id, status: 'approved', effectClaimedAt: approval.claimedAt, effectCompletedAt: null },
        data: { documentPublicationOutcome: 'published' },
      })
      if (receipt.count !== 1) throw new Error('Document publication delivery claim changed')
      await createKnowledgePublicationAttention(tx, event)
      await documentTriggerOnPagePublished(tx, event)
      const version = paired ? await tx.knowledgePageVersion.findUniqueOrThrow({
        where: { id: versionId }, select: publicationReceiptFields,
      }) : undefined
      const publishedVersionHash = version ? await publicationVersionHash(tx, organizationId, version) : null
      if (paired && !publishedVersionHash) throw new KnowledgeConflictError('The reviewed file digest is missing.')
      await emitAuditEvent(tx, {
        actorContext, action: 'kb.page.published', resourceType: 'knowledge_page', resourceId: pageId,
        outcome: 'success', metadata: { approvalId: approval.id, publishedVersionId: versionId,
          ...(publishedVersionHash ? { actorUserId: actor.actorId, publishedVersionHash } : {}),
        },
      })
    },
  })
  const page = await provider.getPage(organizationId, pageId)
  if (!page) return { documentPublicationOutcome: 'missing', note: 'page no longer exists' }
  if (page.spaceId !== spaceId || page.latestVersion?.id !== versionId
    || (page.latestVersion?.draftRevision ?? 0) !== draftRevision || page.status === 'archived') return changed
  const alreadyPublished = page.status === 'published' && page.publishedVersionId === versionId
  if (page.revision !== revision && !(alreadyPublished && page.revision === revision + 1)) return changed

  // Consume the original resolver's prepared receipt. For an unbound installation
  // this same boundary checks current local organization and selected-team membership.
  const userId = actor.actorId
  const { decision } = await captureSavedActorAuthority(prisma, { organizationId, teamId, userId }, actorContext)
  if (decision.status === 'expired' || decision.status === 'unavailable') {
    return { note: 'resolver authority unavailable', retry: true }
  }
  if (decision.status !== 'allowed' || !liveEntitlementsMatchReader(decision.entitlements, organizationId, userId, teamId)) {
    return denied
  }
  const space = await provider.getSpace(organizationId, spaceId)
  if (!space) return denied
  const liveEntitlements = decision.entitlements
  const viewer = await loadSpaceViewer(prisma, organizationId, { actorType: 'user', actorId: userId }, { liveEntitlements, teamId })
  if (!canWriteSpace(space, viewer)) return denied
  const disclosure = await resolveDisclosureViewer(prisma, organizationId, userId, {
    liveEntitlements, teamId, sourceActor: actorContext,
  })
  if (!await allKnowledgePageVersionsReadable(provider, page, disclosure)) return denied
  if (!(await documentPublicationPolicy(prisma, actorContext, page, space)).allowed) return denied
  const core = await isAgentCoreDocumentPage(prisma, pageId)
  if (core) {
    // Local approval delivery restores the resolver's roles. Core edits also consume a selected-team receipt.
    let editor = actorContext
    if (liveEntitlements.kind === 'local') {
      const prepared = await prepareActorHumanAuthority(humanAuthority ?? createUoaHumanAdmission(prisma), actorContext)
      if (prepared.decision.status === 'unavailable') return { note: 'resolver authority unavailable', retry: true }
      if (prepared.decision.status !== 'allowed' || prepared.decision.entitlements.kind !== 'local'
        || !prepared.actorContext) return denied
      editor = prepared.actorContext
      lockLocalEditor = tx => lockLocalCorePublicationEditor(tx, editor, core)
    }
    const refusal = await agentCoreDocumentEditRefusal(prisma, editor, core)
    if (refusal) return { documentPublicationOutcome: 'denied', note: refusal.error }
  }

  // Publication advances the revision once. Redelivery after commit must leave
  // its journal, attention, trigger and audit alone.
  if (alreadyPublished) return { documentPublicationOutcome: 'published', note: 'already published' }
  try {
    const published = await provider.publishPage({
      organizationId, pageId, expectedRevision: revision, expectedVersionId: versionId,
      expectedDraftRevision: draftRevision, actorUserId: actor.actorId,
    })
    return published ? { documentPublicationOutcome: 'published', note: 'published' } : { documentPublicationOutcome: 'missing', note: 'page no longer exists' }
  } catch (error) {
    if (error instanceof LocalCorePublicationRefused || error instanceof PairedApprovalAuthorityError) return denied
    if (error instanceof KnowledgePageRevisionConflictError || error instanceof KnowledgeConflictError) return changed
    throw error
  }
}
