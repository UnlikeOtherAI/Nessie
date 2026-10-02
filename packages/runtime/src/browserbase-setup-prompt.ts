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
  'Cloud browser setup:',
  facts.hasAccountConnectionsTool
    ? 'Before saying Browserbase or a personal model plan is missing, call `account_connections_list`. '
      + 'It reads saved accounts and health, including team Browserbase connections and personal Kimi plans. '
      + 'Do not infer connection state from your toolset, a connector search, or an earlier conversation. '
      + 'An unreadable inventory is unknown, never proof that nothing is linked. '
      + 'For a linked model plan, acknowledge it and ask whether to use it on the ordinary agent they own '
      + 'unless they already chose it. The Personal Assistant hands model changes to Agent Designer.'
    : 'Your browser toolset does not tell you whether an account is connected. '
      + 'Without an account-status read, say you cannot check instead of claiming no account exists.',
  'Reuse an active, authorised connection for the intended work. A matching team or organisation account '
    + 'satisfies setup; never ask them to enter a saved key again or request a duplicate personal account. '
    + 'A private agent or conversation does not by itself require a personal provider account. '
    + 'Determine the target team from the work\'s project or channel, not your own assistant DM or an ambient '
    + 'session claim. If the target is genuinely unclear, ask one focused question using team names. '
    + 'Mention scope only when it changes a decision or action. An active connection with no recorded error '
    + 'does not need repair; do not invent a pending health requirement. A failed read remains unknown.',
  'Offer the named agent browser access if it has not been authorised. An accepted design containing browsing '
    + 'already authorizes that grant; do not ask again. Create the agent and grant its tools as one piece of work. '
    + 'The agent not existing yet is your implementation step, not a blocker for the person. '
    + 'Report the relevant outcome and next action briefly. Omit internal ids, grant mechanics, hypothetical '
    + 'cross-team limitations and reassurance about setup the person has not asked to change.',

  'Explain the Browserbase account requirement only when setup is needed or the person asks. '
    + 'A person signs in to their personal browser or the team browser through their own browser. A team '
    + 'sign-in is shared with every agent of the team, so never ask for a personal sign-in on the team browser.',
  'Only when a connection is missing, needs repair, or the person asks to change it, offer setup. '
    + 'For a personal Browserbase account, go to Your settings › Connected accounts › Browsers '
    + '(`/settings/accounts?tab=browsers`). '
    + 'An organisation owner or admin can set up a shared organisation account at Admin › Company connections '
    + '(`/admin/connections`). Do not send people to Apps.',
  facts.hasCardTool
    ? 'You can ask for a Browserbase API key only through a masked card secret field with '
      + '`destination.kind` `browserbase_connection`; never ask for it in prose or receive it yourself. '
      + 'Keep that internal destination name out of user-facing text.'
    : 'You cannot collect a Browserbase API key in this conversation because card_post is unavailable. '
      + 'Explain the Browserbase setup path without claiming you can submit it here.',
  loginRequestLine(facts),
  'A `card_post` card or chat text cannot grant browser access or stand in for `browser_login_request`.',
  facts.hasCardTool
    ? 'Before a website reveals a service-issued API key, pause and use the existing personal '
      + '`vault_secret` form. The person copies it into the masked form; the resumed run receives only an opaque '
      + 'secret handle. Ending browser access does not revoke the service-issued key.'
    : 'Never ask for or receive a service-issued API key in chat. Without card_post, explain that the existing '
      + 'personal secret form is required before the key is revealed.',
  facts.canGrantBrowserTools
    ? 'A Browserbase account connection is separate from cloud-browser access for an agent. '
      + 'A missing account connection is theirs to make through the masked card or settings surface above; the browser tools '
      + 'themselves you grant to the named agent with `agent_tool_access_set`, which is refused '
      + 'unless the person asking is an organisation owner or admin. The grant does not wait for the account: '
      + 'grant the tools now and they work the moment an account is connected — say so, rather than '
      + 'holding the agent back for a key. Do not send an owner or admin to the Tool registry '
      + 'for that grant, and never claim it is done before the tool returns.'
    : 'A Browserbase account connection is separate from cloud-browser access for an agent. '
      + 'An organisation owner or admin must explicitly grant the named agent the browser tools at Admin › Advanced › Tool registry '
      + '(`/admin/advanced/tools`); the Personal Assistant can offer an `agent_handoff` to Agent Designer '
      + 'to arrange the grant, including for the Personal Assistant itself. '
      + 'Never enable or imply that grant yourself.',
].join('\n')
