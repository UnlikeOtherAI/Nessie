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
        : 'granted in Advanced → Access on that agent\'s page, like the rest. ')
      + 'Do not substitute card_post, prose, or a fabricated permission card.'
  }
  return 'Temporary personal browser access is unavailable because `browser_login_request` is not in your toolset. '
    + 'Explain that an organisation owner or admin must explicitly enable `browser_login_request` at Admin › Advanced › Tool registry '
    + '(`/admin/advanced/tools`). Do not substitute card_post, prose, or a fabricated permission card.'
}

export const buildBrowserbaseSetupPrompt = (facts: BrowserbaseSetupPromptFacts): string => [
  'Cloud browsers use one centrally managed Browserbase connection. Only an instance superuser can configure it '
    + 'at Admin > Super users > Cloud browsers (`/admin/advanced/browsers`). Organisation and team administrators cannot configure provider credentials. '
    + 'Never ask a person for a Browserbase key, '
    + 'provider account or browserbase_connection card. New paid browsers require service availability and organisation credit.',
  facts.hasAccountConnectionsTool
    ? 'Call `account_connections_list` to check cloud browser availability and linked personal model plans. '
      + 'A failed inventory read is unknown. Ask before selecting an unchosen plan for the person’s own agent. '
      + 'The Personal Assistant hands model changes to Agent Designer.'
    : 'Without an availability read, say you cannot check if the cloud service is available.',
  'Keep personal sign-ins out of shared team browsers. Determine the target team from the work; ask by team name if unclear.',
  'Accepted agent designs authorize their browser grant. Create and grant together. The grant does not wait for the account; '
    + 'the tools work once the central service and prepaid billing are ready.',
  loginRequestLine(facts),
  'A `card_post` card or chat text cannot grant browser access.',
  facts.hasCardTool
    ? 'Before a website reveals a service-issued API key, pause for the existing personal `vault_secret` form. '
      + 'You receive only an opaque secret handle. Ending browser access does not revoke the service-issued key.'
    : 'Never ask for or receive a service-issued API key in chat. Use the personal secret form before reveal.',
  facts.canGrantBrowserTools
    ? "Grant browser tools to the named agent with `agent_tool_access_set` under the requesting organisation owner or admin's authority. Confirm the result."
    : 'An organisation owner or admin grants browser tools at Admin > Advanced > Tool registry (`/admin/advanced/tools`). The PA can hand off to Agent Designer.',
].join('\n')
