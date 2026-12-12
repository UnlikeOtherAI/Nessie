import { Prisma } from '@prisma/client'
import { publishMessageEnvelope } from '@nessie/runtime'
import { parseThreadId } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'

const CONNECTABLE_PROVIDERS = ['slack', 'google', 'microsoft'] as const
type ConnectableProvider = (typeof CONNECTABLE_PROVIDERS)[number]

const DEFAULT_PROVIDERS: ConnectableProvider[] = ['slack', 'google']

const normalizeProviders = (value: unknown): ConnectableProvider[] => {
  if (!Array.isArray(value)) return DEFAULT_PROVIDERS
  const selected = value.filter((entry): entry is ConnectableProvider =>
    (CONNECTABLE_PROVIDERS as readonly unknown[]).includes(entry),
  )
  const deduped = [...new Set(selected)]
  return deduped.length > 0 ? deduped : DEFAULT_PROVIDERS
}

const postConnectCard = async (
  context: BuiltinToolRuntimeContext,
  input: {
    card: Record<string, unknown>
    content: string
    inputSummary: string
    /** What the form does next, for the model's own words about it. */
    note?: string
    toolName: string
  },
): Promise<ToolExecutionResult> => {
  const threadId = context.run.threadId
  const thread = await context.prisma.thread.findUnique({
    where: { id: threadId },
    select: { channel: { select: { id: true, systemChannelType: true } } },
  })
  if (!thread) {
    throw new Error('Unable to resolve the current thread.')
  }

  const message = await context.prisma.message.create({
    data: {
      content: input.content,
      role: 'assistant',
      agentId: context.agentId,
      threadId: parseThreadId(threadId),
      metadata: { card: input.card } as Prisma.InputJsonValue,
    },
    select: { id: true },
  })

  await publishMessageEnvelope(
    context.realtimeTransport,
    buildRealtimeScopesForChannel({
      channelId: thread.channel.id,
      organizationId: context.channel.organizationId,
      systemChannelType: thread.channel.systemChannelType,
    }),
    {
      channelId: thread.channel.id,
      message: {
        agentId: context.agentId,
        content: input.content,
        id: message.id,
        role: 'assistant',
      },
      threadId,
    },
  )

  return {
    inputSummary: input.inputSummary,
    outputPreview: [`Presented the secure connection form; messageId=${message.id}.`, input.note]
      .filter(Boolean).join(' '),
    toolName: input.toolName,
  }
}

/**
 * Thin presentation tool: post a `comms_connect` card into the current thread
 * so the user can link their Slack / Gmail / Microsoft accounts. This carries
 * NO connector logic — the card's buttons drive the authenticated
 * `/api/v1/comms/connections/:provider/start` flow client-side. The PA uses this
 * to offer connection options in-chat.
 */
export const runCommsConnectCardTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const providers = normalizeProviders(args.providers)
  const content =
    'Connect your communication accounts so I can help across your messages.'
  return postConnectCard(context, {
    card: { kind: 'comms_connect', providers },
    content,
    inputSummary: `providers=${providers.join(',')}`,
    toolName: 'comms_connect_card',
  })
}

const PRIVATE_CONNECT_NOTE = 'The person enters the address in the form. For an address they connected for '
  + 'Clients themselves, the form offers it as their private mailbox with the stored password and asks for none; '
  + 'its Clients channel stays as it is. A private mailbox starts with their Personal Assistant allowed.'

/** The one chat doorway into the same address-first email form as Settings. */
export const runEmailAccountConnectTool = (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const scope = args.scope === 'team' ? 'team' : 'user'
  return postConnectCard(context, {
    card: { kind: 'email_account_connect', scope },
    content: scope === 'team'
      ? 'Connect a shared team email account securely.'
      : 'Connect an email account securely.',
    inputSummary: `scope=${scope}`,
    // Without this the assistant told a person to type a password the form never asks for.
    ...(scope === 'user' ? { note: PRIVATE_CONNECT_NOTE } : {}),
    toolName: 'email_account_connect',
  })
}
