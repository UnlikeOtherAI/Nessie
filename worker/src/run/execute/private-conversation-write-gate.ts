import {
  BUILTIN_TOOL_DEFINITIONS,
  BROWSER_ACT_TOOL_ID,
  BROWSER_CONTROL_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
  KELPIE_BROWSER_TOOL_ID,
  KELPIE_COLLECT_TOOL_ID,
  CLIENTS_REPLY_TOOL_ID,
  EMAIL_SEND_TOOL_ID,
  NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID,
  NEWSLETTER_CONTENT_SET_TOOL_ID,
  NEWSLETTER_TEMPLATE_SAVE_TOOL_ID,
  SOCIAL_COMMENT_REPLY_TOOL_ID,
} from '@nessie/runtime'

import type { RunContext } from './types.js'
import { blocksPrivateMcpDestination } from '../mcp-private-destination.js'
import { commonBrowserWrites } from '../browser-control-actions.js'

// These durable surfaces have no disclosure basis or original-author grant
// protocol. Chat delivery and handoff implement their own destination-aware
// handling, so they are deliberately absent.
const UNSCOPED_CONTENT_SINKS = new Set([
  'kb_comment_add',
  'kb_comment_reply',
  'kb_note_add',
  'kb_publish_request',
  EMAIL_SEND_TOOL_ID,
  'mailbox_send',
  // A reply to a customer leaves the workspace for a stranger's inbox.
  CLIENTS_REPLY_TOOL_ID,
  // A public reply is read by everyone who can see the post.
  SOCIAL_COMMENT_REPLY_TOOL_ID,
  'ticket_create',
  'ticket_update',
  'workflow_create',
  'workflow_update',
  // A newsletter is the whole team's to read, and once a person sends it, its list's.
  NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID,
  NEWSLETTER_CONTENT_SET_TOOL_ID,
  NEWSLETTER_TEMPLATE_SAVE_TOOL_ID,
])

// A private source can be placed in a URL or typed into an external page.
const BROWSER_WRITE_TOOL_IDS = new Set([
  BROWSER_ACT_TOOL_ID, BROWSER_OPEN_TOOL_ID, KELPIE_BROWSER_TOOL_ID, KELPIE_COLLECT_TOOL_ID,
])

export const isBrowserWriteTool = (toolName: string, args: Record<string, unknown> = {}): boolean =>
  BROWSER_WRITE_TOOL_IDS.has(toolName) || (toolName === BROWSER_CONTROL_TOOL_ID && commonBrowserWrites(args))

/**
 * The browser's own rule, by the session a write targets
 * (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md):
 *
 * - **Personal or private session:** open only when the session's owner wrote
 *   every private message the run read — a personal session is its owner's
 *   own browser, so their own words may go into it. A private session names
 *   no owner today, so any private read closes it.
 * - **Team session:** closed once a private source was read.
 *
 * The Personal Assistant is not exempt from any arm: a web page is outside
 * its own conversation whichever session shows it. A target that could not be
 * resolved is closed too; the tool refuses that call anyway.
 */
const blocksPrivateBrowserWrite = (
  context: RunContext,
  target: { kind: 'personal' | 'team' | 'private'; ownerUserId: string | null } | null,
): boolean => {
  const sources = context.consumedSources.privateConversationSources()
  if (sources.length === 0) return false
  const ownerUserId = target?.kind === 'team' ? null : target?.ownerUserId ?? null
  return ownerUserId === null || !sources.every((source) => source.sourceAuthorUserId === ownerUserId)
}

// A `safe` builtin only reads (`project_list` among the operator verbs).
const SAFE_BUILTIN_TOOL_IDS = new Set(BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.safe).map((tool) => tool.id))

/**
 * Operator writes whose destination is the person asking's own: a new project
 * has them as its only member. Like a personal browser session, their own
 * private words may go into it — the name they gave it in their direct
 * conversation with the agent — and anybody else's close it.
 */
export const REQUESTER_OWNED_OPERATOR_WRITES: ReadonlySet<string> = new Set(['project_create'])

// A live person's direct request may become their own agent's trigger settings.
// The handler rechecks the live turn, own-agent target and selected team. Recall
// containment remains on: another person's private words still close this path.
const DIRECT_TRIGGER_WRITES = new Set(['agent_trigger_create', 'agent_trigger_update', 'agent_trigger_delete'])

const blocksOperatorWrite = (context: RunContext, toolName: string, requesterUserId: string | null): boolean => {
  if (SAFE_BUILTIN_TOOL_IDS.has(toolName)) return false
  const directTrigger = DIRECT_TRIGGER_WRITES.has(toolName) && Boolean(context.channel.dmKey)
  if ((!REQUESTER_OWNED_OPERATOR_WRITES.has(toolName) && !directTrigger) || !requesterUserId) return true
  return !context.consumedSources.privateConversationSources()
    .every((source) => source.sourceAuthorUserId === requesterUserId)
}

/**
 * A standalone MCP call may carry private words to its credential's account.
 * Only that account owner's private words may enter their personal account.
 * Shared credentials and these builtin writes have no original-author grant.
 * This boundary is deliberately for shared agents: a
 * person's PA continues using that person's private integrations in its own
 * conversation, whose ordinary reply stays destination-contained. Authorized
 * executor calls use their existing binding and policy, without this second veto.
 */
export const blocksPrivateConversationWrite = (input: {
  context: RunContext
  isExternal: boolean
  /** Owner of the actual admitted personal MCP credential, not an agent owner. */
  personalMcpOwnerUserId?: string | null
  /**
   * The call is a project-operator verb this run was admitted to
   * (`projectOperatorToolIds`). Every one that writes names what it creates
   * from the conversation — a project, a channel, a column, a space, a
   * trigger's instructions, a workflow — into a place a wider audience reads,
   * and none carries a disclosure basis, so a private source closes them all.
   * Only on the operator arm: the Agent Designer's own home DM is a private
   * conversation, and the same verbs are its identity-delegated work there.
   */
  operatorVerb?: boolean
  /** The live person an operator verb acts as: whose own private words may enter what they alone own. */
  requesterUserId?: string | null
  toolName: string
  args?: Record<string, unknown>
  /** The session a browser write targets (`browserWriteTarget`). */
  browserTarget?: { kind: 'personal' | 'team' | 'private'; ownerUserId: string | null } | null
}): boolean =>
  isBrowserWriteTool(input.toolName, input.args)
    ? blocksPrivateBrowserWrite(input.context, input.browserTarget ?? null)
    : input.context.consumedSources.privateConversationSources().length > 0
  && input.context.agent.agentKind === 'shared'
  && (
      (input.isExternal && blocksPrivateMcpDestination({ agentKind: input.context.agent.agentKind,
        consumedSources: input.context.consumedSources, ownerUserId: input.personalMcpOwnerUserId }))
    || UNSCOPED_CONTENT_SINKS.has(input.toolName)
    || (input.toolName === 'clients_tasks'
      && ['create', 'reschedule', 'complete', 'cancel'].includes(String(input.args?.['action'])))
    || (input.operatorVerb === true
      && blocksOperatorWrite(input.context, input.toolName, input.requesterUserId ?? null))
  )
