import {
  requiresDirectDisclosureAccess,
  BUILTIN_TOOL_DEFINITIONS,
  BROWSER_ACT_TOOL_ID,
  BROWSER_CONTROL_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
  KELPIE_BROWSER_TOOL_ID,
  KELPIE_COLLECT_TOOL_ID,
  CLIENTS_REPLY_TOOL_ID,
  EMAIL_SEND_TOOL_ID,
  SOCIAL_COMMENT_REPLY_TOOL_ID,
} from '@nessie/runtime'

import type { RunContext } from './types.js'
import { blocksPrivateMcpDestination, privateSourcesAuthoredBy } from '../mcp-private-destination.js'
import { commonBrowserWrites } from '../browser-control-actions.js'

/**
 * Sends to people outside the team. A private source closes them unless the
 * live person asking can read every source right now (requester authority,
 * `requesterReadsEverySource`), whoever wrote it; then each goes on to its own
 * approval gate as any send does (`email-send-gate.ts`, `mailbox-send-gate.ts`,
 * `clients-send-gate.ts`, `social-comment-gate.ts`). None of those lets a live
 * person's run send without a person's approval.
 */
const OUTSIDER_SENDS: ReadonlySet<string> = new Set([
  EMAIL_SEND_TOOL_ID,
  'mailbox_send',
  'mailbox_compose',
  'gmail_draft_create',
  'gmail_draft_update',
  'gmail_draft_send',
  'm365_compose',
  'm365_send',
  'calendar_event_create',
  'calendar_event_update',
  'calendar_event_cancel',
  'calendar_event_respond',
  'mail_calendar_rsvp',
  'slack_message_post',
  'teams_chat_message_send',
  'teams_channel_message_send',
  'excel_rows_append',
  'excel_range_update',
  'google_docs_create',
  'google_docs_append',
  'google_sheets_append',
  'google_sheets_update',
  // A reply or SMS to a customer leaves the workspace for a stranger's inbox/phone.
  CLIENTS_REPLY_TOOL_ID,
  'clients_text',
  // A public reply is read by everyone who can see the post.
  SOCIAL_COMMENT_REPLY_TOOL_ID,
])

// A durable surface with no disclosure basis that requester authority cannot
// release. Chat delivery and handoff implement their own destination-aware
// handling, so they are deliberately absent. `kb_publish_request` is absent
// because its handler already declines a run with private sources: it returns
// the draft's review link and copies no title or reason into an approval.
const UNSCOPED_CONTENT_SINKS = new Set([
  // A workflow is the organisation's catalogue, read by its owners and admins
  // across every team. Requester authority stops at the team boundary, so a
  // private source keeps it closed whoever asks.
  'workflow_create',
  'workflow_update',
])

/**
 * The run read private conversation, every private source was written by this
 * person, none has an unknown author, and this person's own live turn is open
 * on the run (`openRunRequestedReads`: an interactive user actor who is the
 * disclosure viewer, not a delegation). Managed DeepWater asks it; a personal
 * MCP account and the browser compare authors with the session's or account's
 * owner (`privateSourcesAuthoredBy`). Every other write decides on requester
 * authority (`requester-authority.ts`).
 */
export const requesterOwnsPrivateSources = (
  context: Pick<RunContext, 'consumedSources'>, requesterUserId: string | null | undefined,
): boolean => {
  const sources = context.consumedSources.privateConversationSources()
  return Boolean(requesterUserId) && sources.length > 0
    && context.consumedSources.requester()?.userId === requesterUserId
    && privateSourcesAuthoredBy(sources, requesterUserId)
}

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
  return !privateSourcesAuthoredBy(sources, ownerUserId)
}

// A `safe` builtin only reads (`project_list` among the operator verbs).
const SAFE_BUILTIN_TOOL_IDS = new Set(BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.safe).map((tool) => tool.id))

/**
 * A ticket and a document's comment or note: read by everyone who can open
 * the project or the document, and decided in the handler on requester
 * authority (`assertProjectWriteDestination`, `assertAnnotationReleasable`).
 */
const PROJECT_SURFACE_WRITES: ReadonlySet<string> = new Set([
  'ticket_create', 'ticket_update', 'kb_comment_add', 'kb_comment_reply', 'kb_note_add',
])

/**
 * The writes a private source closes only while the person whose live turn
 * this is cannot read every source right now: a project surface, and every
 * operator verb that writes (a project, a team, a channel, a board, a column,
 * a label, a space, a trigger, a workflow's install, trigger or run; workflow
 * authoring stays with the unscoped sinks above). Each acts with that person's
 * own authority on a place they reach, so what they could paste there by hand
 * may go in; a run with nobody asking stays closed. An operator read stays open.
 */
const releasedByRequester = (toolName: string, operatorVerb: boolean): boolean =>
  PROJECT_SURFACE_WRITES.has(toolName) || (operatorVerb && !SAFE_BUILTIN_TOOL_IDS.has(toolName))

/**
 * A standalone MCP call may carry private words to its credential's account.
 * Only that account owner's private words may enter their personal account,
 * and a shared credential has no owner to compare.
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
   * and none carries a disclosure basis, so a private source closes them
   * unless the person asking reads every source (`releasedByRequester`).
   * Only on the operator arm: the Agent Designer's own home DM is a private
   * conversation, and the same verbs are its identity-delegated work there.
   */
  operatorVerb?: boolean
  /** The live person asking: whose own private words may enter their DeepWater brief. */
  requesterUserId?: string | null
  /**
   * The live requester can read every source right now (`requesterReadsEverySource`,
   * `requester-authority.ts`). Computed by the authorizer only when a shared
   * agent read private conversation; absent means no.
   */
  requesterReadsEverySource?: boolean
  toolName: string
  args?: Record<string, unknown>
  /** The session a browser write targets (`browserWriteTarget`). */
  browserTarget?: { kind: 'personal' | 'team' | 'private'; ownerUserId: string | null } | null
  /**
   * The external call is managed DeepWater. Its brief and report keep the
   * run's sources and private lineage (docs/standards/deepwater.md), so it is
   * the live requester's own destination while they wrote every private source.
   */
  managedResearch?: boolean
}): boolean =>
  isBrowserWriteTool(input.toolName, input.args)
    ? blocksPrivateBrowserWrite(input.context, input.browserTarget ?? null)
    : input.context.consumedSources.privateConversationSources().length > 0
  && input.context.agent.agentKind === 'shared'
  && (
      (input.isExternal && blocksPrivateMcpDestination({ agentKind: input.context.agent.agentKind,
        consumedSources: input.context.consumedSources,
        ownerUserId: input.managedResearch === true
          ? (requesterOwnsPrivateSources(input.context, input.requesterUserId) ? input.requesterUserId : null)
          : input.personalMcpOwnerUserId }))
    || UNSCOPED_CONTENT_SINKS.has(input.toolName)
    || (OUTSIDER_SENDS.has(input.toolName) && input.requesterReadsEverySource !== true)
    || (releasedByRequester(input.toolName, input.operatorVerb === true) && input.requesterReadsEverySource !== true)
  )

const PUBLIC_NETWORK_TOOL_IDS = new Set([
  'web_search',
  'web_fetch',
  'web_picture_save',
  'http_fetch',
  'connector_discover',
  'connector_install',
  'dashboard_source_probe',
  'dashboard_source_create',
])

/** A direct document or Dev permission supplies no external recipient. */
export const blocksExactSpaceEgress = (input: {
  context: { consumedSources: Pick<RunContext['consumedSources'], 'list'> }
  isExternal: boolean
  operatorVerb?: boolean
  toolName: string
  args?: Record<string, unknown>
}): boolean => input.context.consumedSources.list().some(requiresDirectDisclosureAccess) && (
  input.isExternal
  || isBrowserWriteTool(input.toolName, input.args)
  || PUBLIC_NETWORK_TOOL_IDS.has(input.toolName)
  || OUTSIDER_SENDS.has(input.toolName)
  || UNSCOPED_CONTENT_SINKS.has(input.toolName)
  || releasedByRequester(input.toolName, input.operatorVerb === true)
)
