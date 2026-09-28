import type { ToolSchemaDescriptor } from '@nessie/runtime'

/** Public setup instructions, fetched by the model only for the relevant area. */
const INTEGRATION_GUIDES = {
  email: {
    summary: 'Personal Google/Microsoft accounts, connected IMAP/SMTP mailboxes, and agent-owned mail.',
    steps: [
      'Check the manageable email-account inventory before claiming an account is missing. Reuse its exact kind and id.',
      'To connect personal email, open the secure address-first email form. The form chooses OAuth or IMAP/SMTP; '
        + 'never collect passwords, server credentials or OAuth codes in chat. Shared team mailboxes use IMAP/SMTP. '
        + 'Google accounts and their permissions are managed at /settings/google.',
      'Connection, per-mailbox agent access, and tool grants are separate. Offer the missing access for the named agent; '
        + 'hand protected tool changes to Agent Designer when you cannot make them.',
      'Gmail tools act as the requesting person; mailbox tools act on a connected mailbox; email tools act on the '
        + 'agent’s own hosted address. Do not substitute one identity for another. Sends keep their existing approval gates.',
      'Microsoft native mail currently imports messages read-only. Do not promise Outlook send, calendar or Teams support '
        + 'from that connection. Explain an unavailable action or look for a suitable App.',
    ],
    tools: ['email_account_list', 'email_account_connect', 'email_account_check', 'email_account_disconnect',
      'email_account_agent_access', 'gmail_search', 'gmail_draft_create', 'mailbox_search', 'mailbox_compose',
      'mail_present', 'agent_list', 'agent_handoff'],
    settings: '/settings/accounts',
  },
  calendar: {
    summary: 'Google Calendar, contacts and Meet, with separate provider capabilities.',
    steps: [
      'Check the email-account inventory for an existing Google account. A connected account does not imply every '
        + 'Calendar, contacts or Meet permission is granted.',
      'For initial setup, open /settings/google. Its picker requests only the capabilities the person selects.',
      'For an actual task, inspect and call only its available calendar/contact/meeting tool. A missing Google capability '
        + 'opens the existing permission card; let the person finish consent, then retry that task.',
      'Ask which account when the service reports ambiguity. Check availability before proposing times; '
        + 'booking or ringing people requires the person’s request.',
    ],
    tools: ['email_account_list', 'calendar_list', 'calendar_events_list', 'calendar_freebusy',
      'calendar_event_create', 'contacts_search', 'meeting_link_create', 'call_start', 'agent_handoff'],
    settings: '/settings/google',
  },
  communications: {
    summary: 'Personal Slack, Google and Microsoft communication connections.',
    steps: [
      'Use the native communication connection card for the provider the person chose. Select that provider only, '
        + 'instead of offering unrelated accounts. The card starts the authenticated provider flow.',
      'Google and Microsoft email state is in the email-account inventory. Slack state appears on the card and Connected accounts. '
        + 'An MCP connector inventory does not establish whether a native communication account is connected.',
      'Slack imports permitted messages; Microsoft imports Outlook mail read-only. Native Teams messaging is not implemented. '
        + 'Do not promise send or calendar actions just because a provider sign-in succeeded.',
    ],
    tools: ['comms_connect_card', 'email_account_list'],
    settings: '/settings/accounts',
  },
  apps: {
    summary: 'Other services through the Apps catalogue and remote MCP connectors.',
    steps: [
      'Check reachable connector installs first. Reuse or repair an existing connection before installing another.',
      'Search Apps for the needed service or capability and offer real returned candidates through the app connection card. '
        + 'For a custom remote service, search the connector library or discover the person’s supplied endpoint.',
      'Install only a chosen candidate at the requested scope; personal is the default. Shared scopes require the caller’s '
        + 'management rights. A listed candidate is not a tested or connected account.',
      'OAuth uses the returned provider sign-in link. API keys use card_post with a masked secret block whose destination '
        + 'kind is connector_credential and whose instanceId came from the install or inventory. Never ask for a key in prose '
        + 'or pass it through a model tool argument. If the card tool is unavailable, open Apps settings.',
      'After consent or secure credential capture, test the exact instance and report the returned state. Shared tools may '
        + 'still need review or an agent grant. A connection does not grant every operation.',
      'For use, find relevant connector tools, load only the selected names, and drop them when done. Newly installed tools '
        + 'may require the next conversation turn to appear in the run’s directory; do not claim an absent tool was loaded.',
    ],
    tools: ['connector_list', 'app_search', 'app_connect_request', 'connector_library_search', 'connector_discover',
      'connector_install', 'connector_authorize', 'connector_test', 'card_post', 'mcp_find_tools', 'mcp_load_tools',
      'mcp_drop_tools', 'agent_handoff'],
    settings: '/admin/apps',
  },
  browser: {
    summary: 'Saved Browserbase accounts, agent browser grants and temporary private sign-in.',
    steps: [
      'Read account_connections_list with area browser and reuse an active connection for the intended work. A matching team or organisation '
        + 'connection satisfies setup. An active connection with no recorded error needs no repair; a failed read means unknown.',
      'Use the target project or channel to identify the team, not the assistant’s own DM or ambient session. '
        + 'Mention scope only when a real mismatch requires a decision. Report the outcome and next action without setup reassurance.',
      'Offer browser access for the named agent when it is not already authorised. An accepted design containing browsing '
        + 'already authorises creation and its browser grant; complete both through the Designer.',
      'A new key belongs in the secure Browserbase form or a masked browserbase_connection card. '
        + 'Temporary private website sign-in uses the dedicated browser-login request, never a generic card.',
    ],
    tools: ['account_connections_list', 'agent_handoff', 'agent_tool_access_inspect', 'agent_tool_access_set',
      'card_post', 'browser_login_request'],
    settings: '/settings/accounts?tab=browsers',
  },
  model_plans: {
    summary: 'Personal model subscriptions, including Kimi for Coding.',
    steps: [
      'Read account_connections_list with area model_plans before asking to connect a plan. A saved plan needing attention is not an absent plan.',
      'Connect or repair a plan through Connected accounts → Your AI plans. Never collect its credential in chat.',
      'Ask whether to use a linked plan on the ordinary agent the person owns, unless they already chose it. '
        + 'The Personal Assistant hands model selection to Agent Designer. Nessie-managed agents keep their managed model.',
    ],
    tools: ['account_connections_list', 'agent_handoff', 'agent_read', 'agent_update'],
    settings: '/settings/accounts?tab=ai',
  },
  computers: {
    summary: 'Paired computers and their owner-approved resources.',
    steps: [
      'List reachable computers and inspect the chosen computer’s current readiness before promising local access.',
      'Open the existing pairing flow if needed. The companion and the person complete pairing; chat does not do it.',
      'Prepare the exact requested agent/resource permission for the computer owner to review. Pairing, local resource '
        + 'permission and a conversation’s access are separate; discovery grants none of them.',
    ],
    tools: ['executor_list', 'executor_inspect', 'executor_pair', 'executor_agent_access_prepare'],
    settings: '/admin/computers',
  },
} as const

export const INTEGRATION_GUIDE_AREAS = Object.keys(INTEGRATION_GUIDES)

export const buildIntegrationGuide = (
  area: unknown,
  descriptors: readonly ToolSchemaDescriptor[],
): Record<string, unknown> | null => {
  if (typeof area !== 'string' || !Object.hasOwn(INTEGRATION_GUIDES, area)) return null
  const guide = INTEGRATION_GUIDES[area as keyof typeof INTEGRATION_GUIDES]
  const byName = new Map(descriptors.map((tool) => [tool.toolName, tool]))
  return {
    area, summary: guide.summary, steps: guide.steps, settings: guide.settings,
    availableTools: guide.tools.flatMap((name) => byName.has(name) ? [name] : []),
    instruction: 'Only availableTools are callable in this run. Fetch exact schemas for the next needed tools with '
      + 'tool_spec names; do not fetch this whole family. If a required operation is unavailable, use the settings '
      + 'doorway or permitted specialist handoff. This guide reads no accounts and grants no access.',
  }
}

export const INTEGRATION_ROUTING_INSTRUCTION =
  'When external access is needed, call tool_spec with integration set to email, calendar, communications, apps, '
  + 'browser, model_plans or computers. Fetch only the next needed schemas with tool_spec names. '
  + 'Check existing connections and reuse a suitable authorised account; setup is for missing or broken connections. '
  + 'A failed read means unknown. Mention scope only when it changes the next action. Use secure forms or provider '
  + 'consent and verify the result. Find and load relevant MCP tools, then drop them when done. '
  + 'Choose from the conversation; do not load guides or accounts for unrelated work.'
