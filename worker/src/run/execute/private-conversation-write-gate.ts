import {
  BUILTIN_TOOL_DEFINITIONS,
  BROWSER_ACT_TOOL_ID,
  BROWSER_CONTROL_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
  KELPIE_BROWSER_TOOL_ID,
  KELPIE_COLLECT_TOOL_ID,
  CLIENTS_REPLY_TOOL_ID,
  EMAIL_SEND_TOOL_ID,
  NEWSLETTER_BRAND_UPDATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID,
  NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID,
  NEWSLETTER_CONTENT_EDIT_TOOL_ID,
  NEWSLETTER_CONTENT_SET_TOOL_ID,
  NEWSLETTER_CONTENT_START_TOOL_ID,
  NEWSLETTER_DESIGN_USE_TOOL_ID,
  NEWSLETTER_TEMPLATE_SAVE_TOOL_ID,
  SOCIAL_COMMENT_REPLY_TOOL_ID,
} from '@nessie/runtime'
import { CLIENTS_WORKSPACE_CHANGE_TOOL_ID, TABLE_WRITE_TOOL_IDS, isTableWriteCall } from '@nessie/schemas'

import type { RunContext } from './types.js'
import { blocksPrivateMcpDestination, privateSourcesAuthoredBy } from '../mcp-private-destination.js'
import { commonBrowserWrites } from '../browser-control-actions.js'

// These durable surfaces have no disclosure basis or original-author grant
// protocol. Chat delivery and handoff implement their own destination-aware
// handling, so they are deliberately absent. `kb_publish_request` is absent
// because its handler already declines a run with private sources: it returns
// the draft's review link and copies no title or reason into an approval.
const UNSCOPED_CONTENT_SINKS = new Set([
  // Mail is approved on a card pinned to the mailbox's steward, who may be
  // somebody else, before the exact-request permit could judge it.
  EMAIL_SEND_TOOL_ID,
  'mailbox_send',
  // A reply to a customer leaves the workspace for a stranger's inbox.
  CLIENTS_REPLY_TOOL_ID,
  // A public reply is read by everyone who can see the post.
  SOCIAL_COMMENT_REPLY_TOOL_ID,
  'workflow_create',
  'workflow_update',
  // A newsletter is the whole team's to read, and once a person sends it, its list's.
  NEWSLETTER_CAMPAIGN_CREATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_DUPLICATE_TOOL_ID,
  NEWSLETTER_CAMPAIGN_RESEND_TOOL_ID,
  NEWSLETTER_CAMPAIGN_UPDATE_TOOL_ID,
  NEWSLETTER_CONTENT_EDIT_TOOL_ID,
  NEWSLETTER_CONTENT_SET_TOOL_ID,
  NEWSLETTER_CONTENT_START_TOOL_ID,
  NEWSLETTER_TEMPLATE_SAVE_TOOL_ID,
  // A design's email, and the brand every team newsletter carries.
  NEWSLETTER_DESIGN_USE_TOOL_ID,
  NEWSLETTER_BRAND_UPDATE_TOOL_ID,
])

/**
 * Basis-free writes into a wider audience that the person asking may make from
 * their own words: the gate lets them through only while
 * {@link requesterOwnsPrivateSources} holds, and the exact-request permit
 * (`crm-write-disclosure.ts`) then needs the model to judge that their raw
 * message asked for exactly this call. Without that permit each stays refused.
 * The Outbox, tickets and document comments are not here: their handlers
 * decide on requester authority (`requester-authority.ts`), whoever wrote the
 * private sources.
 */
const OWN_WORDS_EXPORT_TOOLS: ReadonlySet<string> = new Set([
  CLIENTS_WORKSPACE_CHANGE_TOOL_ID,
  // A table is read by the whole team, or by everyone who reads its project.
  ...TABLE_WRITE_TOOL_IDS,
])
const CLIENT_TASK_WRITES = ['create', 'reschedule', 'complete', 'cancel']

export const ownWordsExportTool = (toolName: string, args: Record<string, unknown> = {}): boolean =>
  OWN_WORDS_EXPORT_TOOLS.has(toolName)
  // Starting an import writes into a table; its preview and progress calls only read.
  || (toolName === 'table_import' && isTableWriteCall(toolName, args))
  || (toolName === 'clients_tasks' && CLIENT_TASK_WRITES.includes(String(args['action'])))

/**
 * The one "own words" predicate: the run read private conversation, every
 * private source was written by this person, none has an unknown author, and
 * this person's own live turn is open on the run (`openRunRequestedReads`:
 * an interactive user actor who is the disclosure viewer, not a delegation).
 * A Restart or Continue pressed by somebody else opens the presser's turn, whose
 * authorship of the sources then fails; the turn itself is bound again by the
 * exact-request permit, which checks the run's trigger message.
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
   * and none carries a disclosure basis, so a private source closes them
   * unless the person asking reads every source (`releasedByRequester`).
   * Only on the operator arm: the Agent Designer's own home DM is a private
   * conversation, and the same verbs are its identity-delegated work there.
   */
  operatorVerb?: boolean
  /** The live person asking: whose own private words may enter an own-words write or their DeepWater brief. */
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
    || (ownWordsExportTool(input.toolName, input.args)
      && !requesterOwnsPrivateSources(input.context, input.requesterUserId))
    || (releasedByRequester(input.toolName, input.operatorVerb === true) && input.requesterReadsEverySource !== true)
  )
