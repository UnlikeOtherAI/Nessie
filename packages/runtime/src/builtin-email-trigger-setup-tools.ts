import { z } from 'zod'
import { EmailTriggerSetupSchema } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const EmailTriggerSetupReadInputSchema = z.object({ agentId: z.string().uuid().optional() }).strict()
export const EmailTriggerSetupInputSchema = EmailTriggerSetupSchema.extend({ agentId: z.string().uuid().optional() })
export const isEmailTriggerSetupTool = (toolName: string): boolean =>
  toolName === 'email_trigger_setup' || toolName === 'email_trigger_setup_read'

/** Narrow before audit/approval persistence, not only inside the handler. */
export const parseEmailTriggerSetupArgs = (toolName: string, args: Record<string, unknown>): Record<string, unknown> =>
  toolName === 'email_trigger_setup' ? EmailTriggerSetupInputSchema.parse(args)
    : toolName === 'email_trigger_setup_read' ? EmailTriggerSetupReadInputSchema.parse(args) : args

export const EMAIL_TRIGGER_SETUP_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'email_trigger_setup_read', category: 'email-calendar', label: 'Read Email Trigger Setup',
    summary: 'Read registered email choices and existing email wakes for an agent.',
    description: 'Read the same Email received setup shown by the Triggers builder. '
      + 'Returns registered receiving accounts, eligible reading agents, registered correspondents, '
      + 'existing email watches and derived Clients reply roles with their owning links and the resolved agentId. '
      + 'Omit agentId to read your own live private PA; Designer must name the target agent explicitly. '
      + 'Use exact account refs with email_trigger_setup; neither this read nor a preference grants automatic sending.',
    inputSchema: EmailTriggerSetupReadInputSchema,
    parameters: { type: 'object', properties: { agentId: { type: 'string',
      description: 'Optional on the live private PA: defaults to this PA. Designer must name an agent from agent_list.' } } },
    personalAssistantOnly: true, requiresLiveRequester: true, safe: true,
  },
  {
    id: 'email_trigger_setup', category: 'email-calendar', label: 'Set Up Email Trigger',
    summary: 'Set up Email received through the same mailbox or Clients writer as the UI.',
    description: 'On the live requester’s private PA or Designer turn, configure Email received '
      + 'using exact registered choices from email_trigger_setup_read. Review creates or reuses a real event trigger. '
      + 'Shared Review requires the agent binding and the captured person’s current channel membership. '
      + 'A Join refusal gives the channel doorway; do not join the person or grant access silently. '
      + 'Omit agentId for this live private PA and its current exact conversation; Designer must name a target. '
      + 'A private PA watch preserves account routing and legacy notifications. Its senderAccount is the allowed '
      + 'correspondent, never an outgoing From override. Draft or automatic PA reply preferences require that '
      + 'correspondent; automatic sending still needs separate exact owner approval on the trigger page. '
      + 'For an enrolled shared mailbox, draft uses the existing Clients role writer and returns its '
      + 'derived source, never a fake trigger. It does not replace another reader or responder, clear folder rules, '
      + 'grant mailbox/tool access, or approve sending. Clients replies use the agent’s saved Instructions tab. '
      + 'Shared Clients email has no standing automatic option; ordinary drafts require human Send. '
      + 'Use email_account_clients_access to configure Ask colleagues in. Only an intentional human Share answer '
      + 'authorizes its exact fresh customer-question reply without another Send; disclosure review still applies.',
    inputSchema: EmailTriggerSetupInputSchema,
    parameters: { type: 'object', properties: {
      agentId: { type: 'string',
        description: 'Optional on the live private PA: defaults to this PA. Designer must name an agent from agent_list.' },
      account: { type: 'object', properties: { kind: { type: 'string', enum: ['mailbox', 'provider'] },
        id: { type: 'string' } }, required: ['kind', 'id'], description: 'Receiving account from the setup read.' },
      senderAccount: { type: 'object', properties: { kind: { type: 'string', enum: ['mailbox', 'provider'] },
        id: { type: 'string' } }, required: ['kind', 'id'], description: 'Registered correspondent for private PA replies.' },
      name: { type: 'string', description: 'Name for the actual email event trigger.' },
      instructions: { type: 'string', description: 'Instructions for review or a private PA watch, never Clients global edits.' },
      replyBehavior: { type: 'string', enum: ['review', 'draft', 'automatic'], description: 'Preference; review is the default.' },
      targetChannelId: { type: 'string', description: 'Optional already-bound shared channel for Review, or own private PA destination; otherwise the existing destination/home.' },
      targetThreadId: { type: 'string', description: 'Optional existing thread in the chosen shared Review channel, or own private PA child; verified server-side.' },
      conversation: { type: 'string', enum: ['own', 'here'], description: 'In an agent’s direct conversation with one person: '
        + '`own`, a conversation of its own (the default from this chat), or `here`, the thread named in targetThreadId.' },
    }, required: ['account', 'name'] },
    personalAssistantOnly: true, requiresLiveRequester: true, safe: false,
  },
]
