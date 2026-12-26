import type { Prisma, PrismaClient } from '@prisma/client'
import { canReadAgentMailbox, canUserReadDisclosureBasis, canUserReadRunDerivedRecord, liveEntitlementsMatchReader,
  type LiveEntitlements } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import {
  buildDisclosureReadableThreadWhere,
  channelInTeamWhere,
  isTeamGuest,
  isTaskAccessibleToUser,
  resolveOrganizationAdministrationAccess,
} from '@nessie/team-admin'

import { canAccessCommsMessageAttachment } from './comms-attachment-access.js'
import { canAccessDashboardSourceAttachment } from './dashboard-attachment-access.js'
import { canReadDashboardConversation } from './dashboard-conversations.js'
import { canReadDocumentAttachment } from './document-attachment-access.js'

/**
 * Who may read a stored file — the one predicate.
 *
 * Every door that serves or hands on an `Attachment` asks this: the API's
 * download, thumbnail and link routes, and the worker when a run reads a file
 * for the person it acts for (`attachment_read`). It lives here, rather than
 * beside its sibling predicates in `@nessie/team-admin`, because two of its
 * arms are dashboard questions and `@nessie/dashboard` already depends on
 * `@nessie/team-admin`: this is the lowest package that can ask every arm and
 * that both the API and the worker import. Never copy an arm out of it.
 */

export type AttachmentAccessRow = {
  id: string
  organizationId: string
  messageId: string | null
  knowledgePageId: string | null
  emailMessageId: string | null
  commsMessageId: string | null
  taskId: string | null
  executorCommandId: string | null
  uploaderId: string | null
}

/**
 * A message-less attachment is only legitimately readable org-wide once it has
 * been *published* as an avatar, a brand logo, or attached to feedback. A blob
 * that is merely uploaded — a draft attachment, or one whose message send was
 * abandoned — has no such reference, and handing those to any org member on a
 * bare id is exactly the leak this guards.
 *
 * The caller has already confirmed the attachment is in the viewer's org, and
 * each of these references can only be created by someone who could reach the
 * attachment, so a reference implies same-org visibility.
 */
const isPublishedOrgAsset = async (
  prisma: PrismaClient,
  attachmentId: string,
  organizationId: string,
): Promise<boolean> => {
  const [userAvatars, agentAvatars, projectAvatars, orgLogos, feedback] = await Promise.all([
    prisma.user.count({ where: { avatarAttachmentId: attachmentId } }),
    prisma.agent.count({ where: { avatarAttachmentId: attachmentId, agentKind: { not: 'personal_assistant' } } }),
    prisma.project.count({ where: { avatarAttachmentId: attachmentId } }),
    prisma.organization.count({
      where: { id: organizationId, logoAttachmentId: attachmentId },
    }),
    prisma.feedback.count({ where: { attachmentId, organizationId } }),
  ])
  return userAvatars > 0 || agentAvatars > 0 || projectAvatars > 0 || orgLogos > 0 || feedback > 0
}

export const canAccessMessageAttachment = async (
  prisma: PrismaClient,
  input: {
    messageId: string
    organizationId: string
    /** The selected team: a public channel is public within its own team. */
    teamId: string
    userId: string
    /** Fresh server proof for an internally pinned preview reader; never tool arguments. */
    liveEntitlements?: LiveEntitlements
    sourceActor?: AuthorizedActionContext
    uoaIdentity?: UoaSessionIdentity
  },
): Promise<boolean> => {
  if (input.liveEntitlements && !liveEntitlementsMatchReader(input.liveEntitlements,
    input.organizationId, input.userId, input.teamId)) return false
  const message = await prisma.message.findFirst({
    where: {
      id: input.messageId,
      thread: {
        channel: {
          organizationId: input.organizationId,
          deletedAt: null,
          ...channelInTeamWhere(input.teamId, input.userId),
          OR: [
            { visibility: 'public' },
            { members: { some: { userId: input.userId } } },
            { systemChannelType: 'agent_email', agentMailbox: { isNot: null } },
          ],
        },
      },
    },
    select: { id: true, agentId: true,
      basisScopes: { select: { scopeType: true, scopeId: true } },
      disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
      thread: { select: { channel: { select: { id: true, dashboardId: true,
        systemChannelType: true, agentMailbox: { select: { id: true } } } },
      emailConversation: { select: { id: true } } } } },
  })
  if (!message) return false
  const mailbox = message.thread.channel.agentMailbox
  const mailThread = message.thread.channel.systemChannelType === 'agent_email' || message.thread.emailConversation
  if (mailbox && mailThread && !await canReadAgentMailbox(prisma, { ...input, mailboxId: mailbox.id })) return false
  // Explicit fresh proof wins; otherwise the request's own admitted authority.
  // Without either, a UOA organisation rebuilds the read from bare identity
  // fields, which production refuses, and every agent file built on a source
  // vanished there while every local install still served it.
  if (message.basisScopes.length > 0 && !await canUserReadDisclosureBasis(prisma, {
    agentId: message.agentId, basis: message.basisScopes, channelId: message.thread.channel.id,
    disclosureSources: message.disclosureSources, messageId: message.id,
    organizationId: input.organizationId, uoaIdentity: input.uoaIdentity, userId: input.userId,
    ...(input.liveEntitlements ? { liveEntitlements: input.liveEntitlements } : { sourceActor: input.sourceActor }),
  })) return false
  if (message.thread.channel.dashboardId) return canReadDashboardConversation(prisma, {
    ...input, dashboardId: message.thread.channel.dashboardId,
  })
  return Boolean(message)
}

/**
 * A hosted-mailbox email attachment is readable by exactly whoever can read the
 * mailbox — the SAME question `readableMailboxForAgent` asks, deliberately.
 *
 * The obvious shortcut is the backing channel's public-or-membership predicate,
 * the way a message attachment works. That is a *different* question, and the
 * two answers can disagree: a mailbox on an agent whose visibility narrows
 * (a private agent, or one whose steward is deactivated) stops being readable
 * through every conversation route while channel membership stays put, leaving
 * the blobs reachable by bare id after the mail around them went dark. Asking
 * agent visibility here keeps the conversation surface and the byte surface
 * closing together.
 *
 * `retiredAt` is part of it for the same reason: retiring a mailbox 404s every
 * read route, and its attachments must go with them.
 */
export const canAccessEmailAttachment = async (
  prisma: PrismaClient,
  input: {
    emailMessageId: string
    organizationId: string
    teamId: string
    userId: string
    sourceActor?: AuthorizedActionContext
    uoaIdentity?: UoaSessionIdentity
  },
): Promise<boolean> => {
  const email = await prisma.emailMessage.findFirst({
    where: {
      id: input.emailMessageId,
      deletedAt: null,
      mailbox: { retiredAt: null },
      organizationId: input.organizationId,
    },
    select: { mailboxId: true },
  })
  if (!email) return false
  return canReadAgentMailbox(prisma, { ...input, mailboxId: email.mailboxId })
}

/**
 * An image a local program returned in an executor command is that program's
 * output, and host program output is the launch conversation's
 * (docs/standards/disclosure-boundaries.md): it is readable by exactly whoever
 * may read the command's run. That is two questions, both asked:
 *
 * - the run's conversation, read the way every disclosure-bearing agent read
 *   reads it — a DM or system room by its participants only, a deleted
 *   channel by nobody, and no owner-wide shortcut into a private room;
 * - the run's own provenance (`canUserReadRunDerivedRecord`): its trigger's
 *   basis and the basis the run consumed, so a screenshot taken while the run
 *   held a private source is withheld exactly as the reply built on it is.
 *
 * The uploader — the person the command ran for — gets no shortcut: they are
 * admitted by the same two questions, which their own launch always answers.
 */
export const canAccessExecutorCommandAttachment = async (
  prisma: PrismaClient,
  input: ExecutorImageReader & { executorCommandId: string },
): Promise<boolean> => {
  const command = await prisma.executorCommand.findUnique({
    where: { id: input.executorCommandId },
    select: { toolCall: { select: { runId: true } } },
  })
  if (!command) return false
  return canReadRunExecutorImages(prisma, { ...input, runId: command.toolCall.runId })
}

type ExecutorImageReader = {
  organizationId: string
  /** The selected team: a run in another team's conversation shows nothing here. */
  teamId: string
  liveEntitlements?: LiveEntitlements
  uoaIdentity: UoaSessionIdentity | undefined
  userId: string
}

/**
 * The run-level check shared by executor and built-in browser images: may this
 * person read images from this run. A surface that lists a run's screenshots asks
 * exactly this, once per run, so it never names a picture the attachment
 * routes would then refuse (`tool-call-attachments.ts`).
 */
export const canReadRunToolImages = async (
  prisma: PrismaClient,
  input: ExecutorImageReader & { runId: string },
): Promise<boolean> => {
  if (input.liveEntitlements && !liveEntitlementsMatchReader(input.liveEntitlements,
    input.organizationId, input.userId, input.teamId)) return false
  const inConversation = await prisma.run.findFirst({
    where: {
      id: input.runId,
      thread: buildDisclosureReadableThreadWhere({
        organizationId: input.organizationId,
        teamId: input.teamId,
        userId: input.userId,
      }),
    },
    select: { id: true },
  })
  if (!inConversation) return false
  return canUserReadRunDerivedRecord(prisma, {
    organizationId: input.organizationId,
    runId: input.runId,
    liveEntitlements: input.liveEntitlements,
    uoaIdentity: input.uoaIdentity,
    userId: input.userId,
  })
}

/** The executor-specific name retained for existing callers. */
export const canReadRunExecutorImages = canReadRunToolImages

/**
 * A Clients customer's profile picture (`CommsStream.customerPictureAttachmentId`)
 * is readable by exactly whoever reads that customer's conversations and
 * contact: the selected team owning the stream's endpoint. Another team's
 * customer answers as missing; null when the file is not a customer picture.
 */
const canAccessCommsCustomerPicture = async (
  prisma: PrismaClient,
  attachmentId: string,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<boolean | null> => {
  const stream = await prisma.commsStream.findUnique({
    where: { customerPictureAttachmentId: attachmentId },
    select: { endpoint: { select: { organizationId: true, teamId: true } } },
  })
  if (!stream) return null
  return stream.endpoint.organizationId === input.organizationId && stream.endpoint.teamId === input.teamId
    && !await isTeamGuest(prisma, input)
}

type RelinkPrisma = PrismaClient | Prisma.TransactionClient

const isFinancePrivateAttachment = async (prisma: RelinkPrisma, attachmentId: string): Promise<boolean> => {
  const [artifact, receipt, statement] = await Promise.all([
    prisma.financeNativeArtifactOutput.count({ where: { attachmentId } }),
    prisma.financeCashReceipt.count({ where: { originalAttachmentId: attachmentId } }),
    prisma.financeCashStatement.count({ where: { originalAttachmentId: attachmentId } }),
  ])
  return artifact > 0 || receipt > 0 || statement > 0
}

/**
 * Whether an attachment may be linked somewhere new — a logo, an avatar, a
 * feedback item. Every such surface serves the file on its own authority,
 * and the organisation logo does so to anyone at all through
 * `/api/v1/identity/brand/logo`. Executor and browser tool images are readable only by
 * whoever may read their run, so they are never re-linked: a new link would
 * publish a private room's screenshot past that. A Clients message's file is its
 * conversation's — a customer's photo is the team's to read, not to publish —
 * so it is never re-linked either. Each link path asks this beside
 * `canAccessAttachment`, which only answers whether the caller may read it.
 */
export const isRelinkableAttachment = async (
  prisma: RelinkPrisma,
  attachment: { id: string; executorCommandId?: string | null; commsMessageId?: string | null },
): Promise<boolean> => {
  if (attachment.executorCommandId || attachment.commsMessageId) return false
  const [toolImage, portrait, financePrivate] = await Promise.all([
    prisma.toolImageAttachment.count({ where: { attachmentId: attachment.id } }),
    prisma.personalAssistantPortrait.count({ where: { attachmentId: attachment.id } }),
    isFinancePrivateAttachment(prisma, attachment.id),
  ])
  return toolImage === 0 && portrait === 0 && !financePrivate
}

const isOrganizationAdmin = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string },
): Promise<boolean> => {
  const member = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
    select: { role: true, deactivatedAt: true },
  })
  return Boolean(member && !member.deactivatedAt && isAdminRole(member.role))
}

export const canAccessAttachment = async (
  prisma: PrismaClient,
  attachment: AttachmentAccessRow,
  input: {
    organizationId: string
    /**
     * The reader's selected team. A message's or a ticket's file follows its
     * channel or ticket into that team; another team's is refused as missing.
     */
    teamId: string
    userId: string
    /** From the verified request when the caller has it; otherwise read from the membership. */
    isOrganizationAdmin?: boolean
    /** The request's UOA assertion, for the disclosure checks; absent without an IdP. */
    /** Fresh server proof for an internally pinned preview reader; never tool arguments. */
    liveEntitlements?: LiveEntitlements
    sourceActor?: AuthorizedActionContext
    uoaIdentity?: UoaSessionIdentity
    /** The team roles UOA returned at the request's admission; a Clients file needs them when bound. */
    uoaTeamRoles?: Record<string, string>
    /** Callers that consume a Documents file version under its own read rules. */
    allowDocumentFileVersions?: true
  },
): Promise<boolean> => {
  if (attachment.organizationId !== input.organizationId) return false
  // Retained Finance outputs and receipt or statement originals use their Finance source ACLs.
  if (attachment.uploaderId === null && !attachment.messageId && !attachment.emailMessageId
    && !attachment.commsMessageId && !attachment.taskId && !attachment.knowledgePageId && !attachment.executorCommandId
    && await isFinancePrivateAttachment(prisma, attachment.id)) return false
  if (input.liveEntitlements && !liveEntitlementsMatchReader(input.liveEntitlements,
    input.organizationId, input.userId, input.teamId)) return false
  // Legal submission evidence follows fresh org-management authority before uploader or asset shortcuts.
  const legalDocument = await prisma.smsDocument.findFirst({
    where: { attachmentId: attachment.id }, select: { business: { select: { organizationId: true } } },
  })
  if (legalDocument) {
    if (legalDocument.business.organizationId !== input.organizationId) return false
    const organization = await prisma.organization.findUnique({
      where: { id: input.organizationId }, select: { externalOrgId: true },
    })
    if (!organization) return false
    const membership = !organization.externalOrgId ? await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
      select: { role: true, deactivatedAt: true },
    }) : null
    return (await resolveOrganizationAdministrationAccess({ organization, uoaIdentity: input.uoaIdentity,
      localRole: membership?.deactivatedAt === null ? membership.role : null })).status === 'allowed'
  }
  // Before every other arm, and answering alone: an executor command's image
  // is never re-linked, and its uploader must not read it past the run's own
  // disclosure.
  if (attachment.executorCommandId) {
    return canAccessExecutorCommandAttachment(prisma, {
      executorCommandId: attachment.executorCommandId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      liveEntitlements: input.liveEntitlements,
      uoaIdentity: input.uoaIdentity,
      userId: input.userId,
    })
  }
  const toolImage = await prisma.toolImageAttachment.findUnique({
    where: { attachmentId: attachment.id },
    select: { organizationId: true },
  })
  if (toolImage) {
    if (toolImage.organizationId !== input.organizationId) return false
    const grants = await prisma.toolImageAttachmentRun.findMany({
      where: { attachmentId: attachment.id }, select: { runId: true },
    })
    for (const { runId } of grants) {
      if (await canReadRunToolImages(prisma, {
        organizationId: input.organizationId,
        teamId: input.teamId,
        liveEntitlements: input.liveEntitlements,
        uoaIdentity: input.uoaIdentity,
        userId: input.userId,
        runId,
      })) return true
    }
    return false
  }
  const dashboardSourceAccess = await canAccessDashboardSourceAttachment(prisma, attachment.id, input)
  if (dashboardSourceAccess !== null) return dashboardSourceAccess
  if (attachment.messageId) {
    return canAccessMessageAttachment(prisma, {
      messageId: attachment.messageId,
      liveEntitlements: input.liveEntitlements,
      sourceActor: input.sourceActor,
      uoaIdentity: input.uoaIdentity,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
    })
  }
  if (attachment.emailMessageId) {
    return canAccessEmailAttachment(prisma, {
      emailMessageId: attachment.emailMessageId,
      uoaIdentity: input.uoaIdentity,
      teamId: input.teamId,
      organizationId: input.organizationId,
      userId: input.userId,
    })
  }
  // A Clients message's file follows its conversation, answering alone.
  if (attachment.commsMessageId) {
    return canAccessCommsMessageAttachment(prisma, {
      commsMessageId: attachment.commsMessageId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
      uoaTeamRoles: input.uoaTeamRoles,
    })
  }
  // A file on a ticket is readable by exactly whoever can read the ticket —
  // the one predicate the comment and attachment doors ask too.
  if (attachment.taskId) {
    return isTaskAccessibleToUser(prisma, {
      organizationId: input.organizationId,
      teamId: input.teamId,
      userId: input.userId,
      isOrganizationAdmin: input.isOrganizationAdmin ?? await isOrganizationAdmin(prisma, input),
    }, attachment.taskId)
  }
  // Documents file versions run their own access check before uploader and public-asset access.
  if (attachment.knowledgePageId) return input.allowDocumentFileVersions === true
    && canReadDocumentAttachment(prisma, attachment, input)
  const kbVersion = await prisma.knowledgePageVersion.findFirst({
    where: { attachmentId: attachment.id },
    select: { id: true },
  })
  if (kbVersion) return input.allowDocumentFileVersions === true && canReadDocumentAttachment(prisma, attachment, input)
  const customerPicture = await canAccessCommsCustomerPicture(prisma, attachment.id, input)
  if (customerPicture !== null) return customerPicture
  // Invoice logos are served strictly through the team+entity-scoped Finance issuer logo route.
  if (typeof prisma.financeInvoiceLogo?.findUnique === 'function') {
    const financeLogo = await prisma.financeInvoiceLogo.findUnique({
      where: { attachmentId: attachment.id },
      select: { attachmentId: true },
    })
    if (financeLogo) return false
  }
  // The uploader can always fetch their own pending upload; everyone else only
  // once it has been published as an avatar, logo or feedback attachment.
  if (attachment.uploaderId && attachment.uploaderId === input.userId) return true
  return isPublishedOrgAsset(prisma, attachment.id, input.organizationId)
}
