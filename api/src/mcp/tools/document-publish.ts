import { canWriteSpace, isAgentCoreDocumentPage } from '@nessie/knowledge'
import { selectedTeamIdOf } from '@nessie/db'
import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { z } from 'zod'

import {
  postApprovalCards,
  resolveApprovalCardTargets,
} from '@nessie/team-admin'
import {
  createApprovalRequestOnce,
  TooManyPendingApprovalsError,
} from '../../services/approvals.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { coreDocumentEditRefusal, documentViewer } from './document-access.js'
import { NOT_AVAILABLE, PAGE_UNREACHABLE } from './documents.js'

/**
 * Asking for a document to go live.
 *
 * **Publishing is a request, never a grant.** The route refuses publication for
 * an `agent` actor outright — "agents draft; only a human may publish" — and
 * sends it to an approval. An MCP credential resolves as the human who approved
 * it, so that check cannot catch it: the rule would be bypassed by exactly the
 * kind of caller it was written for.
 *
 * This was once answered with a `documents_publish` scope — a tick at pairing
 * time saying this agent may publish. That was the wrong shape. It decided,
 * once and for ninety days, a question this product asks per document
 * everywhere else, and it decided it before the document existed; a person
 * ticking it had no way to know what they were agreeing to publish. So the
 * scope is gone and `nessie_doc_publish` opens the same
 * `knowledge.page.publish` approval `kb_publish_request` opens, pinned to the
 * person whose account the credential borrows. One rule, one vocabulary, one
 * Approvals page — and the agent gets a real answer either way instead of a
 * permanent refusal.
 */

/** Named the way the agent should report it back to whoever is reading. */
const PUBLISH_APPROVER_HINT = 'the person whose account this agent works as'

export const documentPublishTools = (): McpToolDefinition[] => [
  {
    description:
      'Ask for a document to be published. Publication is a human decision here, '
      + 'so this does not publish: it opens an approval for the person whose '
      + 'account this credential acts as, and returns its id. They approve it in '
      + 'Nessie and the page goes live. Calling again for the same draft returns '
      + 'the request already waiting rather than opening a second one.',
    inputSchema: {
      pageId: z.string().uuid(),
      reason: z.string().max(2000).optional(),
    },
    effect: 'write',
    title: 'Ask to publish a document',
    name: 'nessie_doc_publish',
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_write')
      return requestMcpDocumentPublication(context, input.pageId as string, {
        reason: input.reason as string | undefined,
      })
    },
  },
]

export const requestMcpDocumentPublication = async (
  context: McpToolContext,
  pageId: string,
  { reason, expectedVersionId, expectedSpaceId }:
    { reason?: string; expectedVersionId?: string; expectedSpaceId?: string } = {},
) => {
  const access = context.knowledge
  if (!access) return NOT_AVAILABLE

  // `approve`, not `edit`. Publishing is a different decision from writing,
  // and the policy engine already says so — this is the gate on whether the
  // granting human could publish this page at all. It is not a substitute
  // for the approval below: the question that gate answers is "may this
  // account publish here", and the question left over is "did a person
  // actually decide to publish *this*".
  const decision = await context.checkPolicy(
    context.prisma,
    context.actorContext,
    'knowledge_page',
    'approve',
  )
  if (!decision.allowed) {
    return { error: `Knowledge base access denied: ${decision.reasonCode}` }
  }

  const organizationId = context.actorContext.tenant.organizationId
  const existing = await access.provider.getPage(organizationId, pageId)
  if (!existing) return PAGE_UNREACHABLE

  const space = await access.provider.getSpace(organizationId, existing.spaceId)
  const { viewer, error } = await documentViewer(context, access)
  if (!viewer) return { error }
  if (!space || !canWriteSpace(space, viewer)) return PAGE_UNREACHABLE
  const [readable] = await access.filterReadablePages(viewer, [existing])
  if (!readable || readable.publishedReadOnly || readable.latestVersion?.id !== existing.latestVersion?.id) {
    return PAGE_UNREACHABLE
  }

  const core = await isAgentCoreDocumentPage(context.prisma, existing.id)
  if (core) {
    const refusal = await coreDocumentEditRefusal(context, core)
    if (refusal) return refusal
  }

  const versionId = existing.latestVersion?.id
  if (!versionId) {
    return { error: 'That page has no draft to publish.' }
  }

  if ((expectedVersionId && versionId !== expectedVersionId)
    || (expectedSpaceId && existing.spaceId !== expectedSpaceId)) {
    return { error: 'This draft changed before publication could be requested.', retryable: true }
  }

  const credentialId = context.actorContext.actionContext.agentCredentialId
  if (!credentialId) {
    // Every call on this endpoint arrives on a credential, so this is
    // unreachable rather than a case — but publishing straight through
    // because a marker was missing is the exact failure this tool exists to
    // prevent, so it refuses rather than assuming.
    return { error: 'This call carries no agent credential, so it cannot request publication.' }
  }

  // One request per draft, even if the agent polls or two replicas race:
  // the check and the create happen under one lock inside the approvals
  // service, which is where that concern belongs.
  let opened: Awaited<ReturnType<typeof createApprovalRequestOnce>>
  try {
    opened = await createApprovalRequestOnce(context.prisma, {
      action: APPROVAL_ACTIONS.knowledgePagePublish,
      actorContext: context.actorContext,
      context: {
        pageId: existing.id,
        spaceId: existing.spaceId,
        title: existing.title,
        versionId,
      },
      lockKey: `mcp-doc-publish:${credentialId}:${pageId}:${versionId}`,
      matches: (pending) =>
        pending.context?.['pageId'] === pageId
        && pending.context?.['versionId'] === versionId,
      reason:
        reason?.trim()
        || 'Requested by a paired agent through the MCP endpoint.',
      requester: {
        agentAccessCredentialId: credentialId,
        requiredApproverUserId: context.actorContext.actor.actorId,
      },
    })
  } catch (error) {
    // A refusal the agent can act on — it names the actual problem and what
    // would clear it — rather than a stack trace it will retry into a loop.
    if (error instanceof TooManyPendingApprovalsError) {
      return { error: error.message, retryable: false }
    }
    throw error
  }

  const { approval, created } = opened

  if (created) {
    // A paired credential has no channel — a program on somebody's laptop
    // asked — so the one conversation this can belong to is the assistant
    // conversation of the person whose account it borrowed. Nothing else
    // surfaces it: the approvals page it used to wait on is gone.
    const targets = await resolveApprovalCardTargets(context.prisma, {
      approverUserIds: [context.actorContext.actor.actorId],
      organizationId: context.actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(context.actorContext.tenant),
      originChannelId: null,
      originThreadId: null,
    })
    const cards = await postApprovalCards(context.prisma, {
      agentId: null,
      content: `A paired agent working as you asked to publish **${existing.title}**.`,
      gate: {
        action: APPROVAL_ACTIONS.knowledgePagePublish,
        approvalId: approval.id,
        status: 'pending',
      },
      targets,
    })
    // The bell needs somewhere to go. This request was opened with no
    // channel, so its alert had none either and used to link to the
    // approvals page; now it links to the conversation the card is in.
    const card = cards[0]
    if (card) {
      await context.prisma.userAlert.updateMany({
        data: { channelId: card.channelId },
        where: { approvalRequestId: approval.id, channelId: null },
      })
    }
  }

  if (!created) {
    return {
      status: 'awaiting_approval',
      approvalId: approval.id,
      message:
        'Publication was already requested for this draft and is waiting for '
        + `${PUBLISH_APPROVER_HINT}.`,
    }
  }

  return {
    status: 'awaiting_approval',
    approvalId: approval.id,
    message:
      'Publication requested. Agents draft; a person publishes — this is now '
      + `waiting for ${PUBLISH_APPROVER_HINT}.`,
  }
}
