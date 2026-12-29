import { BUILTIN_TOOL_DEFINITIONS, CAPABILITY_USE_TOOL_ID, LIVE_PROGRESS_TOOL_DEFINITIONS,
  PROJECT_DRIVE_SET_TOOL_ID, TODO_TOOL_DEFINITIONS } from '@nessie/runtime'
import {
  BOARD_ISSUE_ARRIVED_PURPOSE, SUPPORT_TRIAGE, CLIENTS_SERVICE_RESULT_TOOL_ID, TABLE_TOOL_IDS, TICKET_WORK_PURPOSE,
  ticketInheritedToolPolicyValue, type CommsAgentMode, type InternalEventDefinition,
} from '@nessie/schemas'
import { clientsAccessWithheldToolIds, resolveAgentClientsAccess } from './clients-agent-access.js'
import { withheldForInternalEvent } from './internal-event-run-setup.js'
import {
  TICKET_WORK_PERSON_TOOL_IDS, TICKET_WORK_PROJECT_TOOL_IDS, TICKET_WORK_UNAVAILABLE_TOOL_IDS,
} from './ticket-work-setup.js'
import {
  CONFINED_RUN_MEMORY_TOOL_IDS, PRIVATE_TICKET_HISTORY_TOOL_IDS, TICKET_WORK_STANDING_WITHHELD_TOOL_IDS,
} from './run-tool-restrictions.js'
import { CLIENTS_REPLY_WITHHELD_TOOL_IDS, CLIENTS_TOOL_ID_SET, WEBSITE_CHAT_SERVICE_TOOL_IDS,
  WEBSITE_CHAT_WITHHELD_TOOL_IDS } from './clients-reply-setup.js'
import { newsletterWithheldToolIds, type NewsletterRunAccess } from '../pa-tools/newsletter-access.js'

const DELEGATE_TOOL_ID = 'delegate'
/** The public-comment tools, by the category they declare: withheld from a run that reaches no channel's comments. */
const SOCIAL_TOOL_IDS = BUILTIN_TOOL_DEFINITIONS.filter((tool) => tool.category === 'social').map((tool) => tool.id)
const TODO_TOOL_IDS = new Set(TODO_TOOL_DEFINITIONS.map((tool) => tool.id))
/**
 * The project tools a shared agent may be lent in its project channel. Editing
 * or deleting a comment and removing a file stay off it: a shared agent may
 * only change what it authored, and v1 keeps those to the Personal Assistant.
 */
export const PEER_PROJECT_TOOL_IDS: ReadonlySet<string> = new Set([
  'ticket_research_ready',
  'ticket_list', 'ticket_search', 'ticket_read', 'ticket_board_read', 'ticket_board_create',
  'ticket_create', 'ticket_update', 'ticket_assign', 'ticket_move', 'ticket_transition',
  'ticket_checklist_read', 'ticket_checklist_apply', 'ticket_checklist_step_update',
  'ticket_evals_read', 'ticket_evals_update', 'ticket_verify_live', 'ticket_dependencies_update',
  'ticket_labels_read', 'ticket_label_create', 'ticket_comment_list', 'ticket_comment_add',
  'ticket_attachment_list', 'ticket_attachment_add', 'ticket_document_link_add',
])

/**
 * Whether a run may be lent project tools at all, before the binding is
 * checked: a shared agent, in a project's channel, on a turn a real person
 * started (or a bounded durable peer request carried).
 *
 * A `ticket.work` run is decided by its own arm, first, so it can never be
 * admitted through the person-started arms below: it acts as the agent with
 * no person behind it, whatever its actor context says. It is admitted when a
 * shared agent works a ticket of this channel's own project — the work record
 * run setup re-read (`ticketWorkProjectId`) — and the caller still checks the
 * agent's live binding here (docs/standards/ticket-work.md → "A `ticket.work`
 * run acts as the agent").
 */
export const isProjectDelegatedRun = (run: {
  agentKind: string
  channelProjectId: string | null
  actorType: string
  interactive: boolean
  purpose?: string | null
  /** The project of the work record a `ticket.work` run serves; null when none matched. */
  ticketWorkProjectId?: string | null
  privateTicketWorkAuthority?: boolean
}): boolean => {
  if (run.purpose === BOARD_ISSUE_ARRIVED_PURPOSE || run.purpose === SUPPORT_TRIAGE) {
    return run.agentKind === 'shared' && run.actorType === 'agent' && run.channelProjectId !== null
  }
  if (run.purpose === TICKET_WORK_PURPOSE) {
    if (run.privateTicketWorkAuthority && run.ticketWorkProjectId) return true
    return run.agentKind === 'shared'
      && run.channelProjectId !== null
      && run.ticketWorkProjectId === run.channelProjectId
  }
  return run.agentKind === 'shared'
    && run.channelProjectId !== null
    && run.actorType === 'user'
    && (run.interactive || run.purpose === 'agent.peer_delegation'
      || run.purpose === 'agent.specialist_delegation' || run.purpose === 'channel.policy')
}

/**
 * The project tools admitted for this run: none unless the run is a real
 * project delegation, and then only the peer set's tools the agent's policy
 * explicitly grants — for a `ticket.work` run, only those with an agent task
 * actor (`TICKET_WORK_PROJECT_TOOL_IDS`). Pure, so the admission can be pinned
 * without a run.
 */
export const resolveProjectDelegatedToolIds = (
  projectDelegation: boolean,
  toolPolicy: Record<string, boolean> | null,
  ticketWork = false,
): Set<string> => new Set(
  projectDelegation
    ? BUILTIN_TOOL_DEFINITIONS
      .filter(
        (tool) =>
          PEER_PROJECT_TOOL_IDS.has(tool.id)
          && (!ticketWork || TICKET_WORK_PROJECT_TOOL_IDS.has(tool.id))
          && tool.projectDelegatedOnly
          && ticketInheritedToolPolicyValue(tool.id, toolPolicy) === true,
      )
      .map((tool) => tool.id)
    : [],
)

/**
 * Whether the run was offered a lent project tool that writes — the fact
 * memory recall narrows on (`requiresProjectWriteRecallContainment`).
 * Structural: a lent, offered id whose definition is not `safe`.
 */
export const holdsProjectWriteTools = (
  projectDelegatedToolIds: ReadonlySet<string>,
  resolvedToolIds: ReadonlySet<string>,
): boolean => BUILTIN_TOOL_DEFINITIONS.some(
  (tool) => !tool.safe && projectDelegatedToolIds.has(tool.id) && resolvedToolIds.has(tool.id),
)

/**
 * Tools this run withholds whatever its policy grants, so the model is never
 * shown a tool it cannot call: `delegate` on a DeepWater launch turn (the
 * handoff guard refuses the call, so result delivery cannot hide inside a
 * sub-agent), the to-do builtins on an agent whose owner has to-dos off (an
 * owner-configured capability, not a registry grant), the Clients tools from
 * an agent with no channel, the Clients reads from a run that may read nothing
 * of Clients and the channel writes from a `read` role
 * (`resolveAgentClientsAccess`), everything but the Clients tools and knowledge
 * reads from a customer's wake, and what an internal event's wake may not
 * hold — `event_result_submit` from every run but a wake of an event that
 * takes a result, and everything its entry's categories do not name from an
 * untrusted event's wake (`internal-event-run-setup.ts`), and the newsletter
 * tools from a run with nobody to act for (`newsletter-access.ts`).
 *
 * Handed to `resolveAgentTools` so unavailable operations never enter the
 * run's unified catalog, its capability guide, or its provider projection.
 */
export const resolveWithheldRunToolIds = (input: {
  isHandoffTurn: boolean
  todosEnabled: boolean
  /** A bounded Designer may inspect and save one inert setup proposal, but cannot apply it. */
  outcomeDesign?: boolean
  outcomeJobId?: string | null
  /** A `ticket.work` run: never the tools that act for a person (`ticket-work-setup.ts`). */
  ticketWork?: boolean
  /** A standing `ticket.work` run: nothing that reaches past Nessie either (`ticket-work-standing-gate.ts`). */
  ticketWorkStanding?: boolean
  privateTicketWork?: boolean
  /**
   * Whether the agent holds an access row on a connected Clients channel.
   * Required, so no caller can forget it: without one the four Clients tools
   * are withheld and never enter the catalog.
   */
  clientsChannels: boolean
  /**
   * The roles of those rows, when run setup read them: all `read` withholds the
   * channel writes. Absent, `clientsChannels` stands for one writing role.
   */
  clientsChannelModes?: readonly CommsAgentMode[]
  /** A person at the keyboard: keeps their record read for an agent with no channel. */
  liveRequester?: boolean
  /** A customer's wake (`clients.reply`): only what `clients-reply-setup.ts` allows. */
  clientsReply?: boolean
  /** A website visitor's wake: only the six tools `clients-reply-setup.ts` names for one. */
  websiteChat?: boolean
  /** A visitor's wake whose channel offers a service that keys on nobody: the two service tools too. */
  websiteChatServices?: boolean
  /** The event whose wake this run is (`internalEventEntryOfRun`); null or absent for any other run. */
  internalEvent?: InternalEventDefinition | null
  /**
   * A customer service's run (`clients.service`): its own withholding is
   * `clientsServiceWithheldToolIds`. Every other run withholds
   * `clients_service_result`, the service run's one way to speak.
   */
  clientsService?: boolean
  /**
   * Whether the run reaches a channel's public comments — its own in a
   * comment's wake, or one its person manages (`runHasSocialReach`), which
   * run setup always asks. `false` withholds the three comment tools, so they
   * never enter the catalog; every call re-resolves the reach all the same.
   */
  socialReach?: boolean
  /**
   * Who the newsletter tools could act for (`newsletterRunAccess`): a person
   * holds them all, a follow-up wake its own campaign's reads, anything else
   * none of them. Absent withholds nothing; every call resolves it again.
   */
  newsletterAccess?: NewsletterRunAccess
  /**
   * The filesystem builtins that would refuse by construction here
   * (`unusableFilesystemBuiltinIds`): not offered, so no turn is spent on them.
   */
  filesystemToolsWithoutRoots?: ReadonlySet<string>
  /**
   * Tables are on in this deployment (`NESSIE_TEAM_DATA`, `settings.enabled`).
   * Anything but true withholds every table tool, so a deployment without
   * Tables never offers one.
   */
  tablesEnabled?: boolean
}): ReadonlySet<string> => new Set([
  ...(input.filesystemToolsWithoutRoots ?? []),
  ...(input.tablesEnabled === true ? [] : TABLE_TOOL_IDS),
  ...(!input.liveRequester && !input.outcomeJobId && !input.outcomeDesign
    ? BUILTIN_TOOL_DEFINITIONS.filter(tool => tool.id.startsWith('outcome_job_')).map(tool => tool.id) : []),
  ...(input.outcomeDesign ? BUILTIN_TOOL_DEFINITIONS.filter((tool) => !tool.safe
    && tool.id !== 'outcome_job_propose').map((tool) => tool.id) : []),
  ...(input.isHandoffTurn ? [DELEGATE_TOOL_ID, CAPABILITY_USE_TOOL_ID] : []),
  ...(input.todosEnabled ? [] : TODO_TOOL_IDS),
  // They put something on the phone of the person asking, so nobody asking is nobody to put it there for.
  ...(input.liveRequester ? [] : LIVE_PROGRESS_TOOL_DEFINITIONS.map((tool) => tool.id)),
  // Changing autonomous project drive requires a person's own live chat message, never a background or ticket wake.
  ...(input.liveRequester && !input.ticketWork ? [] : [PROJECT_DRIVE_SET_TOOL_ID]),
  ...(input.ticketWork ? TICKET_WORK_PERSON_TOOL_IDS : []),
  ...(input.ticketWork ? TICKET_WORK_UNAVAILABLE_TOOL_IDS : []),
  ...(input.ticketWorkStanding ? TICKET_WORK_STANDING_WITHHELD_TOOL_IDS : []),
  ...(input.privateTicketWork ? PRIVATE_TICKET_HISTORY_TOOL_IDS : []),
  ...(input.clientsChannels ? [] : CLIENTS_TOOL_ID_SET),
  ...clientsAccessWithheldToolIds({
    access: resolveAgentClientsAccess({
      channelModes: input.clientsChannelModes ?? (input.clientsChannels ? ['on_request'] : []),
      clientsReply: input.clientsReply === true || input.websiteChat === true,
      internalEvent: input.internalEvent ?? null,
    }),
    liveRequester: input.liveRequester === true,
    confined: input.clientsReply === true || input.websiteChat === true
      || input.internalEvent?.trust === 'untrusted' || input.clientsService === true,
  }),
  ...(input.clientsReply ? CLIENTS_REPLY_WITHHELD_TOOL_IDS : []),
  ...(input.websiteChat ? WEBSITE_CHAT_WITHHELD_TOOL_IDS : []),
  ...(input.websiteChat && !input.websiteChatServices ? WEBSITE_CHAT_SERVICE_TOOL_IDS : []),
  ...withheldForInternalEvent(input.internalEvent ?? null),
  ...(input.clientsService ? [] : [CLIENTS_SERVICE_RESULT_TOOL_ID]),
  ...(input.clientsReply || input.internalEvent?.trust === 'untrusted' ? CONFINED_RUN_MEMORY_TOOL_IDS : []),
  ...(input.socialReach === false ? SOCIAL_TOOL_IDS : []),
  ...(input.newsletterAccess ? newsletterWithheldToolIds(input.newsletterAccess) : []),
])
