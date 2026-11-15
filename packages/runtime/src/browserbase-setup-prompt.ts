/**
 * Server-authored facts for any agent that may need a cloud browser. Whether
 * the current work benefits from one is deliberately the model's judgement;
 * this only states the truthful setup and authorization path.
 */
export type BrowserbaseSetupPromptFacts = {
  hasCardTool: boolean
  hasAccountConnectionsTool?: boolean
  hasBrowserLoginRequestTool?: boolean
  /**
   * True when this agent holds `agent_tool_access_set`, which grants another
   * agent the browser tools with the requesting person's own authority. Without
   * it the owner surface is the only truthful path; with it, sending an owner
   * to the Tool registry is a refusal to do work the agent is holding the tool
   * for. It never covers this agent's own toolset, which the deployment fixes.
   */
  canGrantBrowserTools?: boolean
  /**
   * True for a global specialist such as Agent Designer, whose toolset the
   * deployment fixes: nobody, owners included,
   * can add `browser_login_request` to it, so "the owner must enable it at
   * the Tool registry" is a door that does not exist. The Designer relayed that
   * sentence about ITS OWN toolset to a person asking about the agent it was
   * building, for which the tool is an ordinary grant.
   */
  ownToolsetFixed?: boolean
}

const loginRequestLine = (facts: BrowserbaseSetupPromptFacts): string => {
  if (facts.hasBrowserLoginRequestTool) {
    return 'Only `browser_login_request` can request temporary personal browser access. It names exact selected '
      + 'HTTPS origins for one task, expires within fifteen minutes, and is available only in an owner-private '
      + 'agent home or a system agent\'s exact personal home. It opens a fresh browser with no saved context; '
      + 'a person may sign in privately, including through identity-provider redirects, but that never widens '
      + 'the agent\'s approved origins.'
  }
  if (facts.ownToolsetFixed) {
    return 'Temporary personal browser access is not yours to request: `browser_login_request` is not in your '
      + 'toolset, and your toolset is fixed by the deployment, so nobody can enable it for you. For an agent a '
      + 'person builds it is an ordinary browser tool, '
      + (facts.canGrantBrowserTools
        ? 'granted with `agent_tool_access_set` like the rest. '
        : 'granted from that agent\'s Access tab like the rest. ')
      + 'Do not substitute card_post, prose, or a fabricated permission card.'
  }
  return 'Temporary personal browser access is unavailable because `browser_login_request` is not in your toolset. '
    + 'Explain that an organisation owner or admin must explicitly enable `browser_login_request` at Admin › Advanced › Tool registry '
    + '(`/admin/advanced/tools`). Do not substitute card_post, prose, or a fabricated permission card.'
}

export const buildBrowserbaseSetupPrompt = (facts: BrowserbaseSetupPromptFacts): string => [
  'Nessie provides cloud browsers through one centrally managed Browserbase connection. '
    + 'Only an instance superuser can configure it at Admin > Super users > Cloud browsers '
    + '(`/admin/advanced/browsers`). Organisation and team administrators cannot configure provider credentials. '
    + 'Never ask a person for a Browserbase key, a provider account, or a browserbase_connection card. '
    + 'Cloud browser time is charged through their organisation billing; an unavailable service or insufficient '
    + 'credits must be resolved before starting a new paid browser.',
  facts.hasAccountConnectionsTool
    ? 'Call `account_connections_list` to check cloud browser availability and linked personal model plans. '
      + 'A failed inventory read is unknown, not evidence that a connection is missing. '
      + 'For a linked model plan, ask whether to use it on the ordinary agent they own unless they already chose it. '
      + 'The Personal Assistant hands model changes to Agent Designer.'
    : 'Your toolset does not tell you whether the cloud browser service is available. '
      + 'Without an availability read, say you cannot check instead of claiming setup is missing.',
  'Provider configuration is separate from website sign-ins and agent tool access. '
    + 'People still sign into their own personal browser or the shared team browser. A team sign-in '
    + 'is available to agents in that team; never request a personal sign-in there. '
    + 'Determine the target team from the work, not an assistant DM or an ambient session claim. '
    + 'If the target is unclear, ask one focused question using team names.',
  'An accepted agent design containing browsing authorizes its browser tool grant. Create the agent '
    + 'and grant its tools together; do not ask for the same approval again. '
    + 'The grant does not wait for the account; the tools work once the central service and prepaid billing are ready. '
    + 'Report the outcome and next action briefly, without internal identifiers or hypothetical limitations.',
  loginRequestLine(facts),
  'A `card_post` card or chat text cannot grant browser access or stand in for `browser_login_request`.',
  facts.hasCardTool
    ? 'Before a website reveals a service-issued API key, pause and use the existing personal '
      + '`vault_secret` form. The person copies it into the masked form; the resumed run receives only an opaque '
      + 'secret handle. Ending browser access does not revoke the service-issued key.'
    : 'Never ask for or receive a service-issued API key in chat. Without card_post, the existing '
      + 'personal secret form is required before the key is revealed.',
  facts.canGrantBrowserTools
    ? 'Grant browser tools to the named agent with `agent_tool_access_set`, using the requesting '
      + "organisation owner or admin's authority. Do not send them to a registry for work you can do. "
      + 'Never claim a grant succeeded before the tool returns.'
    : 'An organisation owner or admin grants browser tools at Admin > Advanced > Tool registry '
      + '(`/admin/advanced/tools`). The Personal Assistant can offer an `agent_handoff` to Agent Designer '
      + 'to arrange that grant. Never imply a grant you did not make.',
].join('\n')
