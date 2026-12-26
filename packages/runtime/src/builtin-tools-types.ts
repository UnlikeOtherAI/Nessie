import type { GoogleCapabilityId, MicrosoftCapabilityId, ToolCategoryId } from '@nessie/schemas'
import type { ZodTypeAny } from 'zod'

export type BuiltinToolDefinition = {
  id: string
  summary: string
  description: string
  label: string
  /**
   * Where this tool belongs in every surface that lists tools. Required, and
   * deliberately so: the admin used to guess a category from the id prefix and
   * sweep the remainder into one bucket that grew to hold 75 of 116 builtins.
   * A new tool now has to say where it lives, or it does not compile.
   */
  category: ToolCategoryId
  /**
   * The tool only reads a calendar: the requesting person's own, or the team's
   * week as each person allows. It sends, books and changes nothing and asks
   * about no address outside the team. An agent working for a supervised
   * member keeps these while the rest of the `email-calendar` category is
   * withheld (docs/standards/member-agent-rules.md → "Calendar reading").
   */
  calendarRead?: true
  /** Provider capability checked by the Google credential selector before this operation. */
  googleCapability?: GoogleCapabilityId
  /** Provider capability checked by the Microsoft credential selector before this operation. */
  microsoftCapability?: MicrosoftCapabilityId
  parameters: {
    type: 'object'
    properties: Record<string, unknown>
    required?: string[]
  }
  safe: boolean
  /**
   * When true, only the personal assistant (`agentKind = 'personal_assistant'`)
   * may call this tool. These are the "act as the user" tools — they write or
   * search using the acting user's own identity/authority (e.g. sending a
   * message as the user, joining the user to a channel, reading the user's
   * authored messages, managing channels with the user's admin rights). Ordinary
   * shared agents are denied them, so a user's delegated authority cannot be
   * exercised by an agent the user did not delegate to.
   */
  personalAssistantOnly?: boolean
  /**
   * Narrows `personalAssistantOnly` to the identity-delegated arm alone: the
   * tool acts as the requesting person, but the Personal Assistant may NOT call
   * it — only a global agent whose blueprint names it in `identityToolIds`,
   * inside its own home DM, on an interactive human turn.
   *
   * This is how a capability is moved from the PA to a specialist without
   * deleting it: designing an agent is the Agent Designer's job, and the design
   * catalogue is large enough that it belongs in one agent's context. The PA
   * keeps the operational verbs on agents that already exist (list, bind,
   * schedule) and routes creation and redesign through `agent_handoff`.
   *
   * Meaningless without `personalAssistantOnly` — it only ever removes the
   * kind-based arm — so the two are declared together.
   */
  identityDelegatedOnly?: boolean
  /**
   * Only an ordinary shared agent can use it: its handler refuses every other
   * kind of agent by construction (a bounded request to a peer bound to the
   * same project channel). It is the one declaration that keeps a tool out of
   * the Personal Assistant's otherwise complete toolset
   * (`isPersonalAssistantToolEligible` in `@nessie/schemas`), so the PA is
   * never offered, or shown as holding, a tool that can only refuse it.
   */
  sharedAgentOnly?: boolean
  /** Personal connector discovery is withheld from supervised runs. */
  personalConnectorDiscovery?: boolean
  /** Creating or adding agents to a roster is withheld from supervised runs. */
  agentManagement?: boolean
  /**
   * Allows an explicitly granted shared agent to use this user-authorized
   * project tool only from a live project conversation or its bounded durable
   * peer delegation. The worker re-reads the requester and project entitlement
   * before every call; a model argument never supplies this authority.
   */
  projectDelegatedOnly?: boolean
  /**
   * One of the project-operator verbs. Beside its `personalAssistantOnly`
   * arms, an ordinary shared agent whose policy carries the explicit
   * `project_operator` grant may call it — acting as the live person talking
   * to it, on an interactive turn in a project channel it is bound to, and on
   * no other run (`worker/src/run/project-operator-admission.ts`). The grant
   * stands in for the tool's own explicit allow on that arm alone.
   *
   * Meaningful only with `personalAssistantOnly`: it widens that gate by
   * exactly one arm, as `identityDelegatedOnly` narrows it by one.
   */
  projectOperator?: boolean
  /**
   * Only a live person's own interactive turn may call it, on every arm —
   * the Personal Assistant's included, whose arm otherwise also opens on a
   * schedule it fires for its owner. Set on the verbs that arm, install or
   * start standing work (the workflow writes) and on the project-operator
   * verbs this capability added, so none of them runs as somebody who is not
   * there. The identity and operator arms are live-only already.
   */
  requiresLiveRequester?: boolean
  /**
   * When true, the tool is OFF for every agent by default and is exposed ONLY
   * to an agent whose per-agent `toolPolicy` carries an explicit allow
   * (`toolPolicy[id] === true`). Unlike the ordinary builtin default (enabled
   * unless the policy sets `false`), an absent/inherited verdict does NOT expose
   * the tool. Use for powerful integration builtins (e.g. `deep_water_run_update`)
   * that must be granted deliberately to an ordinary agent. The Personal
   * Assistant needs no allow: it holds every builtin it is eligible for
   * (`isPersonalAssistantToolEligible`).
   */
  requiresExplicitGrant?: boolean
  /** This explicit grant also applies to the PA; it never inherits the tool on deployment. */
  requiresPersonalAssistantGrant?: boolean
  /**
   * The call must pass a human (or auto-review) approval gate before it runs.
   * Declared here in code rather than as a seeded `PolicyRule`, because the
   * policy evaluator's default verdict is `allow` — a purely data-driven gate
   * is absent in any organization whose seed never ran, which is every
   * organization created before the rule existed.
   */
  requiresApproval?: boolean
  /**
   * Optional Zod input schema. Slice F (MCP universal connector) tools require
   * this so the worker can validate args before invoking the handler. Existing
   * builtin tools predate the schema and continue to rely on `parameters`.
   */
  inputSchema?: ZodTypeAny
  /** Server-only catalogue conversion uses this canonical schema instead of maintaining nested JSON twice. */
  deriveParametersFromInputSchema?: true
  /**
   * Optional Zod output schema. When present, the handler's structured output
   * is validated against this schema before being returned to the agent.
   */
  outputSchema?: ZodTypeAny
}
