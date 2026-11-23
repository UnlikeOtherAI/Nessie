import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import {
  AGENT_SUBSCRIBER_EMAILS_PER_DAY,
  subscriberEmailBindingOf,
  type SubscriberEmailBinding,
} from '@nessie/schemas'
import { EMAIL_SUBSCRIBERS_SEND_TOOL_ID } from '@nessie/runtime'
import { newsletterOrigins, readTeamInterface } from '@nessie/team-admin'

import { queueOutboundEmail } from '../../control/agent-email/outbound.js'
import { planSubscriberEmail, type SubscriberEmailScope } from '../execute/subscriber-email-gate.js'
import { fileServiceFor } from '../file-service.js'
import { personUiLanguage } from '../person-ui-language.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { loadAgentMailboxForRun } from './agent-email-context.js'
import {
  buildSubscriberEmailDocument,
  prepareSubscriberEmailPictures,
  renderSubscriberEmail,
  subscriberEmailPictureIds,
  SubscriberEmailArgsSchema,
} from './subscriber-email-content.js'

/*
 * `email_subscribers_send` (docs/standards/agent-email-subscribers.md): one
 * designed email, one copy to each person of the team who switched this
 * agent's emails on, from the agent's own address. The recipients, the room
 * and what the run read are decided again here, as they are by the gate that
 * let the call through: the email goes without a person's Send only when
 * nothing restricts it, or with the approval that call carried.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** One send's id, the same for a replay of the same call, so a replay counts once and queues nothing new. */
const sendIdOf = (key: string): string => {
  const hex = createHash('sha256').update(key).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** The person's approval of this exact call, already verified and consumed by tool authorization. */
const approvedCall = async (context: BuiltinToolRuntimeContext): Promise<string | null> => {
  const approvalId = context.actorContext.approval?.approvalId
  if (!approvalId) return null
  const approval = await context.prisma.approvalRequest.findFirst({
    select: { id: true, runId: true },
    where: { id: approvalId, organizationId: context.channel.organizationId, proofConsumedAt: { not: null },
      status: 'approved', toolName: EMAIL_SUBSCRIBERS_SEND_TOOL_ID },
  })
  if (!approval?.runId) return null
  const run = await context.prisma.run.findUnique({ select: { continuationOfRunId: true },
    where: { id: context.run.id } })
  return run?.continuationOfRunId === approval.runId ? approval.id : null
}

/** Distinct sends this agent made to its subscribers in the last day. */
const sendsToday = async (prisma: PrismaClient, mailboxId: string, agentId: string): Promise<Set<string>> => {
  const rows = await prisma.emailMessage.findMany({
    select: { sendContext: true },
    where: { createdAt: { gte: new Date(Date.now() - DAY_MS) }, direction: 'outbound', mailboxId,
      sendContext: { equals: agentId, path: ['subscriberEmail', 'agentId'] } },
  })
  return new Set(rows.flatMap((row) => {
    const binding = subscriberEmailBindingOf(row.sendContext)
    return binding ? [binding.sendId] : []
  }))
}

/** Where a reader switches the emails off: the family's Helpers page, or the agent's page at work. */
const stopUrlFor = async (prisma: PrismaClient, input: { agentId: string; teamId: string; admin: string }) => {
  if (await readTeamInterface(prisma, input.teamId) !== 'family') return `${input.admin}/admin/agents/${input.agentId}`
  const family = process.env.NESSIE_FAMILY_ORIGIN?.trim().replace(/\/+$/, '')
  const app = family && URL.canParse(family) && new URL(family).origin === family ? `${family}/app` : input.admin
  return `${app}/family/helpers`
}

export const runEmailSubscribersSendTool = async (
  context: BuiltinToolRuntimeContext,
  raw: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const parsed = SubscriberEmailArgsSchema.safeParse(raw)
  if (!parsed.success) throw new Error('Not sent: give a subject and the email\'s blocks.')
  const args = parsed.data
  const document = buildSubscriberEmailDocument(args)

  const { prisma } = context
  const organizationId = context.channel.organizationId
  const teamId = resolveRunTeamId(context)
  if (!context.consumedSources) throw new Error('A subscriber email requires the run disclosure source sink.')
  const scope: SubscriberEmailScope = { agentId: context.agentId, channelId: context.channel.id, organizationId,
    sink: context.consumedSources, teamId }
  const runMailbox = await loadAgentMailboxForRun(prisma, { actorContext: context.actorContext,
    agentId: context.agentId, assuranceResolver: context.uoaAssuranceResolver, organizationId, teamId,
    uoaIdentity: context.actorContext.actionContext.uoaIdentity, userId: resolveEffectiveUserId(context) })
  const plan = runMailbox?.canSend ? await planSubscriberEmail(prisma, scope, context.humanAuthorityAdmission) : null
  if (!runMailbox || !plan || plan.mailbox.id !== runMailbox.id) {
    throw new Error('Not sent: your own email address is not switched on to send. A team owner or admin '
      + '(in a family, a parent) allows your emails on your card, which turns it on.')
  }
  if (!plan.recipients.length) {
    return { inputSummary: args.subject, outputPreview: 'Not sent: nobody in the team has switched your emails on '
      + 'yet. Each person switches them on for themselves, on your card (in a family: Helpers). Tell them what '
      + 'you would send, in chat, and say where to switch it on.', toolName: EMAIL_SUBSCRIBERS_SEND_TOOL_ID }
  }
  const approvalId = plan.restrictions.length ? await approvedCall(context) : null
  if (plan.restrictions.length && !approvalId) {
    throw new Error('Not sent: this run read something one of the people it goes to may not read, so a person '
      + 'has to review it first.')
  }

  const sendKey = `${context.run.id}:${context.toolCallId ?? 'call'}`
  const sendId = sendIdOf(sendKey)
  const sends = await sendsToday(prisma, plan.mailbox.id, context.agentId)
  if (!sends.has(sendId) && sends.size >= AGENT_SUBSCRIBER_EMAILS_PER_DAY) {
    throw new Error(`Not sent: you have already sent ${AGENT_SUBSCRIBER_EMAILS_PER_DAY} emails to your subscribers `
      + 'in the last 24 hours. Send it tomorrow, or say it in chat.')
  }

  const pictures = await prepareSubscriberEmailPictures(context, subscriberEmailPictureIds(document))
  const agent = await prisma.agent.findUnique({ select: { name: true }, where: { id: context.agentId } })
  const origins = newsletterOrigins(loadConfig())
  const stopUrl = await stopUrlFor(prisma, { admin: origins.admin, agentId: context.agentId, teamId })
  const files = fileServiceFor(prisma)
  const rendered = new Map<string, ReturnType<typeof renderSubscriberEmail>>()
  let queued = 0
  for (const recipient of plan.recipients) {
    const language = await personUiLanguage(prisma, recipient.userId)
    const copy = rendered.get(language) ?? renderSubscriberEmail({ agentName: agent?.name ?? 'Nessie',
      assetOrigin: origins.admin, document, language, pictures, previewText: args.previewText ?? '', stopUrl,
      subject: args.subject })
    rendered.set(language, copy)
    const binding: SubscriberEmailBinding = { agentId: context.agentId, approvalId, sendId,
      subscriptionId: recipient.subscriptionId, userId: recipient.userId, version: 1 }
    await queueOutboundEmail({ config: runMailbox.config, files, humanAuthorityAdmission: context.humanAuthorityAdmission,
      prisma, transport: runMailbox.transport }, {
      approvalId, conversationId: null, html: copy.html, mailboxId: plan.mailbox.id, organizationId,
      runId: context.run.id, sendKey: `${sendKey}:${recipient.userId}`, subject: args.subject, text: copy.text,
      to: [recipient.email], uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      sendContext: { subscriberEmail: binding,
        ...(pictures.inlineImages.length ? { signatureInlineImages: pictures.inlineImages } : {}) },
    })
    queued += 1
  }
  return {
    inputSummary: args.subject,
    outputPreview: `Queued "${args.subject}" from ${runMailbox.address}: one copy to each of the ${queued} `
      + `${queued === 1 ? 'person' : 'people'} who switched your emails on`
      + `${approvalId ? ', as the person who reviewed it approved' : ''}. Delivery shows in your mailbox's Sent.`,
    toolName: EMAIL_SUBSCRIBERS_SEND_TOOL_ID,
  }
}
