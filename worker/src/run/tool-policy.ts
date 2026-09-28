import type { ToolSchemaDescriptor } from '@nessie/runtime'
import { AGENT_HANDOFF_TOOL_ID, type BuiltinToolDefinition } from '@nessie/runtime'
import { isPersonalAssistantToolEligible } from '@nessie/schemas'
import {
  buildBuiltinToolsetView,
  resolveBuiltinInlineToolLimit,
} from './builtin-toolset-deferred.js'

type ToolPolicy = Record<string, boolean>

export type AgentKind = 'personal_assistant' | 'shared'

/**
 * A reduced PA-context run is the PA itself, or a delegated child carrying a
 * per-run principal. Both are reduced outside the PA DM, so a shared-channel
 * PA trigger cannot regain the owner's private toolset while delegated children
 * retain the same reduction.
 */
export const isPersonalAssistantPresenceRun = (input: {
  agentKind: AgentKind
  principalUserId?: string | null
  systemChannelType: string | null | undefined
}): boolean =>
  input.systemChannelType !== 'personal_assistant'
  && (input.agentKind === 'personal_assistant' || input.principalUserId != null)

type ResolvedToolSet = {
  descriptors: ToolSchemaDescriptor[]
  allowedIds: Set<string>
  stubbedIds: Set<string>
  toolSpecEnabled: boolean
}

// These reads normally resolve through the PA owner's personal audience. A PA
// presence runs in a shared destination, so keeping their schemas out of that
// run is the safe default until a request is elevated through the existing
// approval path. Memory recall itself is separately destination-contained.
export const PA_PRESENCE_PRIVATE_READ_TOOL_IDS = new Set([
  'attachment_list',
  'attachment_read',
  'authored_message_search',
  'history_lookup',
  'kb_comments_list',
  'kb_list',
  'kb_page_diff',
  'kb_page_read',
  'kb_search',
  'message_history',
  'message_search',
  // A shared-channel PA presence can answer in the room, but it cannot use
  // owner-scoped communication mutations as side channels. The normal final
  // reply remains the one run-owned delivery path and is stamped on behalf.
  'message_edit',
  'message_delete',
  'react',
  'send_message',
  'team_search',
])

/**
 * A PA presence acts as its principal while anyone in the room may be the one
 * asking, so it keeps none of the reach the PA holds only as its person's own
 * delegate: its person-only verbs, the owner-scoped reads above, and every
 * explicit-grant builtin — the principal's Gmail, calendar, mailboxes, signed-in
 * browser, sends — unless its policy explicitly allows one, exactly as before
 * the PA held them without an allow.
 */
const isWithheldFromPersonalAssistantPresence = (
  tool: BuiltinToolDefinition,
  agentToolPolicy: ToolPolicy | null,
): boolean =>
  tool.personalAssistantOnly === true
  || PA_PRESENCE_PRIVATE_READ_TOOL_IDS.has(tool.id)
  || (tool.requiresExplicitGrant === true && agentToolPolicy?.[tool.id] !== true)

export type ToolDenialReason =
  | 'agent_policy_denied'
  | 'global_agent_handoff_denied'
  | 'live_requester_required'
  | 'parent_agent_subtask_denied'
  | 'personal_assistant_only'
  | 'shared_agent_only'
  | 'tool_not_granted'
  | 'unknown_tool'

/**
 * A temporary worker has no saved specialist roster or live human to hand off.
 * Further temporary branching is bounded by the durable job's depth, fan-out,
 * cancellation and shared spend envelope, rather than by an ancestry ban.
 */
const SUBTASK_CHILD_DENIED_TOOL_IDS = new Set([
  'agent_specialist_delegate', AGENT_HANDOFF_TOOL_ID,
  'outcome_job_start', 'outcome_job_open', 'outcome_job_design', 'outcome_job_propose', 'outcome_job_present',
  'outcome_job_approve', 'outcome_job_artifact', 'outcome_job_access_block',
  'outcome_job_save_team', 'outcome_job_finish',
])

export type ToolAuthorizationDecision =
  | { allowed: true }
  | { allowed: false; reason: ToolDenialReason }

export type ToolAuthorizationOptions = {
  /** Project tools granted to an ordinary agent for this proven requester run. */
  projectDelegatedToolIds?: ReadonlySet<string>
  /**
   * `personalAssistantOnly` tool ids this run may exercise even though its
   * agent is not the Personal Assistant (D3).
   *
   * Resolved once per run by `resolveIdentityDelegatedToolIds`
   * (`./delegated-identity.ts`), which is where the surface and
   * interactive-human conditions live: a set arrives here only when the run is
   * a DM-homed global agent, on its own home DM, on an interactive turn from a
   * live human requester. Keeping those conditions out of this function is
   * deliberate — it stays pure, and toolset assembly and per-call
   * authorization consume the same resolved answer instead of re-deriving it
   * and risking disagreement.
   */
  identityToolIds?: ReadonlySet<string>
  /**
   * The project-operator verbs this run may call: non-empty only for an
   * ordinary shared agent holding the explicit `project_operator` grant, on a
   * live requester's interactive turn in a channel it is bound to — resolved
   * once per run by `resolveRunProjectOperatorToolIds`
   * (`./project-operator-admission.ts`), which is where those conditions live,
   * for the same reason `identityToolIds` keeps its conditions out of here.
   */
  projectOperatorToolIds?: ReadonlySet<string>
  /**
   * A live person's own interactive turn (a user actor, `interactive`), which
   * a `requiresLiveRequester` verb needs on every arm. Absent is false, as on a
   * sub-agent's calls.
   */
  liveRequester?: boolean
  /**
   * `Agent.systemSlug` — set only on a global agent's per-organisation row.
   *
   * The one input `agent_handoff`'s loop bound needs. A global agent cannot
   * hand off: not to itself, and not to a future global peer, because the
   * target's own conversation could hand back and the pair would trade
   * briefings forever. Structural, in the authorization layer, exactly like
   * `spawn_subtask`'s recursion refusal — never a string check inside the
   * handler, which would leave the tool offered in the model's schema array.
   */
  agentSystemSlug?: string | null
}

const hasPolicyDeny = (agentToolPolicy: ToolPolicy | null, toolId: string): boolean =>
  agentToolPolicy?.[toolId] === false

export const authorizeToolCall = (
  toolId: string,
  enabledToolIds: Set<string>,
  allToolDefinitions: BuiltinToolDefinition[],
  agentToolPolicy: ToolPolicy | null,
  parentAgentId: string | null,
  agentKind: AgentKind,
  options: ToolAuthorizationOptions = {},
): ToolAuthorizationDecision => {
  const definition = allToolDefinitions.find((tool) => tool.id === toolId)
  if (!definition) {
    return { allowed: false, reason: 'unknown_tool' }
  }

  // The Personal Assistant is its person's own delegate, so it holds every
  // builtin it is eligible for whatever its policy says: no `false` takes one
  // away, no explicit allow is needed to add one, and a builtin added later is
  // held from the deploy that adds it. What still bounds it is structural and
  // checked below or around this gate: the organisation's registry switch
  // (`enabledToolIds`), the live-requester rule, a presence's withholding, a
  // run's withheld set and a sub-agent's limits.
  const personalAssistantHolds = agentKind === 'personal_assistant'
    && isPersonalAssistantToolEligible(definition)

  // A tool whose handler refuses anything but an ordinary agent is never
  // offered to the PA, even where a policy written before this rule allows it.
  if (agentKind === 'personal_assistant' && definition.sharedAgentOnly) {
    return { allowed: false, reason: 'shared_agent_only' }
  }

  if (!personalAssistantHolds && hasPolicyDeny(agentToolPolicy, toolId)) {
    return { allowed: false, reason: 'agent_policy_denied' }
  }

  // "Act as the user" tools are reserved for agents that are a person's
  // explicit delegate. Any other agent is denied so a user's identity/authority
  // cannot be exercised by an agent it never delegated to (e.g. one pulled into
  // a channel by an @mention).
  //
  // The Personal Assistant, and a global agent whose blueprint declares this
  // exact tool id AND whose run satisfied every condition in
  // `resolveIdentityDelegatedToolIds` (own home DM, interactive, live human
  // requester). Neither the policy nor the model can widen the set — it comes
  // from code that ships with the deployment.
  //
  // `identityDelegatedOnly` removes the first arm for a tool the deployment has
  // moved to a specialist: creating and redesigning agents is the Agent
  // Designer's work, and the PA reaches it through `agent_handoff` rather than
  // by carrying the design catalogue in its own context.
  //
  // Beside them, two arms for an ordinary shared agent: a project board tool
  // lent for a person's turn in its project channel, and — the third arm — a
  // project-operator verb on a live requester's turn, for an agent holding
  // the explicit `project_operator` grant (`resolveRunProjectOperatorToolIds`).
  // Both are resolved at run setup from structural facts; the operator's never
  // opens on a trigger, a schedule, ticket work or any other unattended run.
  const operatorAdmitted = definition.projectOperator === true
    && options.projectOperatorToolIds?.has(toolId) === true
  if (
    definition.personalAssistantOnly
    && !(agentKind === 'personal_assistant' && definition.identityDelegatedOnly !== true)
    && !options.identityToolIds?.has(toolId)
    && !(definition.projectDelegatedOnly && options.projectDelegatedToolIds?.has(toolId))
    && !operatorAdmitted
  ) {
    return { allowed: false, reason: 'personal_assistant_only' }
  }

  // Standing work — arming, installing or starting a workflow, and the verbs
  // the project-operator capability added — never runs as somebody who is not
  // there, whichever arm admitted it: the Personal Assistant's opens on the
  // schedules it fires for its owner too.
  if (definition.requiresLiveRequester && options.liveRequester !== true) {
    return { allowed: false, reason: 'live_requester_required' }
  }

  // Explicit-grant tools are OFF by default: they surface only when the agent's
  // policy carries an explicit allow (`=== true`). An absent/inherited verdict
  // is a denial (the opposite of ordinary builtins, which are allowed unless the
  // policy sets `false`). This is the per-agent "allow this agent" gate for
  // powerful integration builtins such as `deep_water_run_update` on an
  // ordinary agent; the Personal Assistant holds them without one (above). On
  // the operator arm the explicit grant is `project_operator` itself (already
  // required to admit it), so an operator verb such as `ticket_board_create`
  // needs no second allow of its own.
  if (
    definition.requiresExplicitGrant
    && !personalAssistantHolds
    && agentToolPolicy?.[toolId] !== true
    && !operatorAdmitted
  ) {
    return { allowed: false, reason: 'tool_not_granted' }
  }

  if (parentAgentId && SUBTASK_CHILD_DENIED_TOOL_IDS.has(toolId)) {
    return { allowed: false, reason: 'parent_agent_subtask_denied' }
  }

  if (toolId === AGENT_HANDOFF_TOOL_ID && options.agentSystemSlug) {
    return { allowed: false, reason: 'global_agent_handoff_denied' }
  }

  if (!enabledToolIds.has(toolId)) {
    return { allowed: false, reason: 'tool_not_granted' }
  }

  return { allowed: true }
}

export const resolveAgentTools = (
  enabledToolIds: Set<string>,
  allToolDefinitions: BuiltinToolDefinition[],
  agentToolPolicy: ToolPolicy | null,
  parentAgentId: string | null,
  agentKind: AgentKind,
  options: ToolAuthorizationOptions & {
    inlineToolLimit?: number
    isPersonalAssistantPresence?: boolean
    /**
     * Tools this run withholds whatever the policy says — to-dos on an agent
     * that has them off, `delegate` on a DeepWater launch turn. Removed before
     * the deferred view is built, so a withheld tool can neither spend the
     * promotion budget nor count as a stub that keeps `tool_spec` offered.
     */
    withheldToolIds?: ReadonlySet<string>
  } = {},
): ResolvedToolSet => {
  const allowedIds = new Set<string>()
  for (const tool of allToolDefinitions) {
    if (
      !options.withheldToolIds?.has(tool.id)
      && !(options.isPersonalAssistantPresence && isWithheldFromPersonalAssistantPresence(tool, agentToolPolicy))
      &&
      // The same resolved answer the per-call gate uses, so an identity tool
      // the run may not exercise is OMITTED from the model's schema array
      // rather than offered and then denied.
      authorizeToolCall(
        tool.id,
        enabledToolIds,
        allToolDefinitions,
        agentToolPolicy,
        parentAgentId,
        agentKind,
        {
          ...(options.identityToolIds ? { identityToolIds: options.identityToolIds } : {}),
          ...(options.projectDelegatedToolIds ? { projectDelegatedToolIds: options.projectDelegatedToolIds } : {}),
          ...(options.projectOperatorToolIds ? { projectOperatorToolIds: options.projectOperatorToolIds } : {}),
          ...(options.liveRequester ? { liveRequester: true } : {}),
          ...(options.agentSystemSlug ? { agentSystemSlug: options.agentSystemSlug } : {}),
        },
      ).allowed
    ) {
      allowedIds.add(tool.id)
    }
  }

  const allowedDefinitions = allToolDefinitions.filter((tool) => allowedIds.has(tool.id))
  // What this agent was deliberately given arrives with its schema rather
  // than as a stub: the project tools this run was lent first (a board turn
  // opens with them), then every other tool its policy sets `true` or its
  // `project_operator` grant opened. Both in definition order so the array is
  // byte-stable; the view caps how much this may add
  // (`BUILTIN_PROMOTED_SCHEMA_BUDGET_CHARS`).
  const lent = options.projectDelegatedToolIds
  const operator = options.projectOperatorToolIds
  const promotedIds = [
    ...allowedDefinitions.filter((tool) => lent?.has(tool.id)),
    ...allowedDefinitions.filter((tool) => !lent?.has(tool.id)
      && (agentToolPolicy?.[tool.id] === true || operator?.has(tool.id))),
  ].map((tool) => tool.id)
  const view = buildBuiltinToolsetView(
    allowedDefinitions,
    options.inlineToolLimit ?? resolveBuiltinInlineToolLimit(),
    {
      promotedIds,
      // The PA handles many unrelated services. An access grant must not load
      // all their schemas into every conversation; summaries remain discoverable.
      deferredIds: agentKind === 'personal_assistant' || allowedIds.has('agent_tool_catalog')
        ? new Set(allowedDefinitions.filter((tool) => [
          'apps', 'email-calendar', 'agent-mailbox', 'browser', 'calls', 'executors',
        ].includes(tool.category)).map((tool) => tool.id))
        : undefined,
    },
  )

  return {
    allowedIds,
    descriptors: view.descriptors,
    stubbedIds: view.stubbedIds,
    toolSpecEnabled: view.toolSpecEnabled,
  }
}
