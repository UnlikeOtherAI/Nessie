import { createHash } from 'node:crypto'

import type { Prisma } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import {
  AGENT_SUBSCRIBER_EMAILS_PER_DAY,
  subscriberEmailBindingOf,
  type SubscriberEmailBinding,
} from '@nessie/schemas'
import { EMAIL_SUBSCRIBERS_SEND_TOOL_ID } from '@nessie/runtime'
import {
  buildSubscriberEmailDocument,
  newsletterOrigins,
  renderSubscriberEmail,
  subscriberEmailPictureIds,
  SubscriberEmailArgsSchema,
  subscriberEmailStopUrl,
} from '@nessie/team-admin'

import { queueOutboundEmail } from '../../control/agent-email/outbound.js'
import { planSubscriberEmail, type SubscriberEmailScope } from '../execute/subscriber-email-gate.js'
import { fileServiceFor } from '../file-service.js'
import { personUiLanguage } from '../person-ui-language.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { hashJsonValue } from '../tool-util.js'
import { resolveRunTeamId } from './access.js'
import { agentMailDeployment } from './agent-email-context.js'
import { prepareSubscriberEmailPictures } from './subscriber-email-content.js'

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
const approvedCall = async (
  context: BuiltinToolRuntimeContext,
  raw: Record<string, unknown>,
): Promise<string | null> => {
  const approvalId = context.actorContext.approval?.approvalId
  const approvalProof = context.actorContext.approval?.approvalProof
  if (!approvalId || !approvalProof) return null
  const approval = await context.prisma.approvalRequest.findFirst({
    select: { id: true, runId: true },
    where: {
      agentId: context.agentId,
      argsHash: hashJsonValue(raw),
      continuationToken: approvalProof,
      id: approvalId,
      organizationId: context.channel.organizationId,
      proofConsumedAt: { not: null },
      status: 'approved',
      toolName: EMAIL_SUBSCRIBERS_SEND_TOOL_ID,
    },
  })
  if (!approval?.runId) return null
  const run = await context.prisma.run.findUnique({ select: { continuationOfRunId: true },
    where: { id: context.run.id } })
  return run?.continuationOfRunId === approval.runId ? approval.id : null
}

/** Distinct sends this agent made to its subscribers in the last day. */
const sendsToday = async (
  db: Pick<Prisma.TransactionClient, 'emailMessage'>, mailboxId: string, agentId: string,
): Promise<Set<string>> => {
  const rows = await db.emailMessage.findMany({
    select: { sendContext: true },
    where: { createdAt: { gte: new Date(Date.now() - DAY_MS) }, direction: 'outbound', mailboxId,
      sendContext: { equals: agentId, path: ['subscriberEmail', 'agentId'] } },
  })
  return new Set(rows.flatMap((row) => {
    const binding = subscriberEmailBindingOf(row.sendContext)
    return binding ? [binding.sendId] : []
  }))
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
  // The address sends with the consent of the person who turned it on, checked again when each copy is
  // queued and sent; whoever asked in this run need not manage the mailbox.
  const plan = await planSubscriberEmail(prisma, scope, context.humanAuthorityAdmission)
  if (!plan) {
    throw new Error('Not sent: your own email address is not switched on to send. A team owner or admin '
      + '(in a family, a parent) allows your emails on your card, which turns it on.')
  }
  if (!plan.recipients.length) {
    return { inputSummary: args.subject, outputPreview: 'Not sent: nobody in the team has switched your emails on '
      + 'yet. Each person switches them on for themselves, on your card (in a family: Helpers). Tell them what '
      + 'you would send, in chat, and say where to switch it on.', toolName: EMAIL_SUBSCRIBERS_SEND_TOOL_ID }
  }
  const approvalId = plan.restrictions.length ? await approvedCall(context, raw) : null
  if (plan.restrictions.length && !approvalId) {
    throw new Error('Not sent: this run read something one of the people it goes to may not read, so a person '
      + 'has to review it first.')
  }

  const sendKey = `${context.run.id}:${context.toolCallId ?? 'call'}`
  const sendId = sendIdOf(sendKey)
  // The day's allowance, read here to refuse before any picture is published, and again for each copy inside the
  // queue's transaction, which holds the agent's mailbox row: two runs in different threads cannot both take it.
  const withinAllowance = async (db: Pick<Prisma.TransactionClient, 'emailMessage'>) => {
    const sends = await sendsToday(db, plan.mailbox.id, context.agentId)
    if (!sends.has(sendId) && sends.size >= AGENT_SUBSCRIBER_EMAILS_PER_DAY) {
      throw new Error(`Not sent: you have already sent ${AGENT_SUBSCRIBER_EMAILS_PER_DAY} emails to your `
        + 'subscribers in the last 24 hours. Send it tomorrow, or say it in chat.')
    }
  }
  await withinAllowance(prisma)

  const pictures = await prepareSubscriberEmailPictures(context, subscriberEmailPictureIds(document))
  const agent = await prisma.agent.findUnique({ select: { name: true }, where: { id: context.agentId } })
  const origins = newsletterOrigins(loadConfig())
  const stopUrl = await subscriberEmailStopUrl(prisma, { admin: origins.admin, agentId: context.agentId,
    familyOrigin: process.env.NESSIE_FAMILY_ORIGIN, teamId })
  const files = fileServiceFor(prisma)
  const deployment = agentMailDeployment()
  const rendered = new Map<string, ReturnType<typeof renderSubscriberEmail>>()
  let queued = 0
  for (const recipient of plan.recipients) {
    const language = await personUiLanguage(prisma, recipient.userId)
    const copy = rendered.get(language) ?? renderSubscriberEmail({ agentName: agent?.name ?? 'Nessie',
      assetOrigin: origins.admin, document, language, pictureUrl: (id) => pictures.get(id) ?? null,
      previewText: args.previewText ?? '', stopUrl, subject: args.subject })
    rendered.set(language, copy)
    const binding: SubscriberEmailBinding = { agentId: context.agentId, approvalId, sendId,
      subscriptionId: recipient.subscriptionId, userId: recipient.userId, version: 1 }
    await queueOutboundEmail({ config: deployment.config, files,
      humanAuthorityAdmission: context.humanAuthorityAdmission, prisma, transport: deployment.transport }, {
      approvalId, conversationId: null, html: copy.html, mailboxId: plan.mailbox.id, organizationId,
      runId: context.run.id, sendKey: `${sendKey}:${recipient.userId}`, subject: args.subject, text: copy.text,
      to: [recipient.email], uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      sendContext: { subscriberEmail: binding }, prepare: withinAllowance,
    })
    queued += 1
  }
  return {
    inputSummary: args.subject,
    outputPreview: `Queued "${args.subject}" from ${plan.mailbox.address}: one copy to each of the ${queued} `
      + `${queued === 1 ? 'person' : 'people'} who switched your emails on`
      + `${approvalId ? ', as the person who reviewed it approved' : ''}. Delivery shows in your mailbox's Sent.`,
    toolName: EMAIL_SUBSCRIBERS_SEND_TOOL_ID,
  }
}
