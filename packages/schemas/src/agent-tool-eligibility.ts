/** Structural eligibility for an ordinary shared agent's tool policy. */
export const isSharedAgentToolEligible = (tool: {
  personalAssistantOnly?: boolean
  projectDelegatedOnly?: boolean
}): boolean => tool.personalAssistantOnly !== true || tool.projectDelegatedOnly === true

/**
 * Whether the Personal Assistant holds a builtin. It is its person's own
 * delegate, so it automatically holds eligible builtins whatever its policy
 * says. `requiresPersonalAssistantGrant` excludes a builtin from that automatic
 * set: retained source management needs the person's explicit per-agent allow.
 *
 * Other exceptions are declared on the tool rather than listed here: a
 * built-in specialist's verbs (`identityDelegatedOnly` — the Agent Designer's,
 * which the PA reaches through `agent_handoff`) and an ordinary agent's own
 * collaboration verbs (`sharedAgentOnly`). It is asked of callable builtins
 * only; a capability grant (`project_operator`) or a workflow-only step tool
 * is no tool an agent holds.
 */
export const isPersonalAssistantToolEligible = (tool: {
  identityDelegatedOnly?: boolean
  sharedAgentOnly?: boolean
  requiresPersonalAssistantGrant?: boolean
}): boolean => tool.identityDelegatedOnly !== true && tool.sharedAgentOnly !== true
  && tool.requiresPersonalAssistantGrant !== true
