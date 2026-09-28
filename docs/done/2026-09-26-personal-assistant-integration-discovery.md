# Personal Assistant integration map and setup discovery

**Historical design, superseded by the [unified tool catalog](2026-09-28-unified-tool-catalog.md).**
The `tool_spec` and MCP find/load/drop flow below is no longer current.

## Goal and behavior

When a person asks the Personal Assistant to use or connect a service, it
checks the available account state, offers the existing setup or grant flow,
and loads only the instructions and tool schemas needed for that conversation.
The model chooses the area; there is no message keyword router.

The PA prompt has one short routing hint. `tool_spec({ integration })` returns
one public setup guide and the tool names available in that run. It returns no
account records or full schemas. `tool_spec({ names })` then retrieves only the
next needed schemas. Builtins in integration categories stay summary stubs,
even with explicit grants. MCP tools use find/load/drop for every PA toolset.
Authorization is still enforced by the original services and dispatch gates.

## Current map

Verified against the repository on 2026-09-26; the Google doorways were
updated on 2026-09-28, when Personal → Google became their one home. These
are implemented paths, not a claim that every provider has been configured on
the production instance.

| Area | Existing capability and conversation doorway | Owning surface | Limits and next work |
| --- | --- | --- | --- |
| Email | `email_account_list/connect/check/disconnect/agent_access`; secure address-first card; personal Google/Microsoft or IMAP/SMTP; shared IMAP/SMTP; separate agent-owned email tools | Connected accounts (Google: Personal → Google, `/settings/google`), shared Connections, `/mail` | Preserve account identity, mailbox grants and send approval. Microsoft native connection imports mail read-only. |
| Calendar, contacts, meetings | Google tools, capability permission cards, the permission picker on Personal → Google | Personal → Google (`/settings/google`) | Each capability requires consent. Microsoft calendar/contacts/Meet-equivalent actions need additional implementation. |
| Communications | `comms_connect_card` selects Slack, Google or Microsoft; card displays current active connection | Connected accounts | Slack imports permitted messages. Native Teams messaging is absent. Slack metadata is visible in the card/UI but has no dedicated agent inventory tool. |
| Apps and custom services | `app_search`, `app_connect_request`; connector inventory, library search, endpoint discovery, install, OAuth, test and uninstall | Apps (`/admin/apps`) | Availability comes from returned catalogue/registry candidates and a successful probe. A provider name alone does not prove a usable integration. |
| Browser | Saved Browserbase metadata, protected agent grants, secure connection card and private browser-login flow | Connected accounts → Browsers; shared Connections | Account scope and agent access are separate. Team credentials serve that team's runs, including saved browsers. Active rows with no error need no repair. |
| Model subscriptions | Saved plan metadata, including Kimi; Designer handoff for eligible owned agents | Connected accounts → Your AI plans | Managed system agents keep their managed model. A linked plan is not an automatic model switch. |
| Computers | Executor inventory, inspection, pairing and owner-reviewed agent/resource permission | Computers (`/admin/computers`) | Pairing alone gives no resource or conversation access. |
| Research products | Existing DeepWater/DeepSignal integration and specialist flows | Apps/Integrations and their product conversations | Product-managed identity and credentials stay in their dedicated lifecycle. Generic connector setup cannot repair them. |
| Project sources | Existing board source providers and source management | Project board sources | These sync project work; they are not personal communication accounts. Follow the existing project setup tools and UI. |

## Fixes delivered by this change

- Seven compact guides: email, calendar, communications, apps, browser, model
  plans and computers. Each points to the existing surface and in-chat door.
- PA integration schemas remain deferred below the ordinary inline threshold
  and despite explicit grants. Nonempty PA MCP sets always start with only the
  find/load/drop controls. Earlier tool results still follow normal compaction.
- Connector discovery, install and test guidance uses OAuth or the existing
  masked `connector_credential` card. The legacy `connector_set_secret` tool
  and handler are removed, so keys cannot enter that model argument path.
- Existing accounts, capabilities and agent grants are treated separately.
  Unknown or unavailable account state is not described as disconnected.

## Remaining gaps, in priority order

1. **Native communication inventory:** expose Slack's current connection health
   to the assistant through the existing owner-scoped service, recording the
   consumed source. Today the connection card and Settings show it correctly.
2. **Microsoft actions and Teams:** add only the requested scopes and actions,
   with provider consent and the same draft/send review model. Current native
   Outlook import does not authorize writing mail or operating calendars.
3. **Fresh connector directory within a run:** installs and refreshes can add
   tools after the run's immutable directory was built. The guide explains that
   the next turn may be needed. A same-run refresh needs authorization-aware
   directory rebuilding and tests for revoked/changed descriptors.
4. **Additional services:** choose from actual conversation needs and returned
   Apps candidates. Search and test an existing connector before implementing
   another provider. No speculative provider catalogue is injected into prompts.

## Verification

`integration-guides.test.ts` covers guide isolation, denied-tool filtering,
small and explicitly granted PA sets, bounded guide size, raw-key tool removal,
and MCP load/drop isolation. Prompt tests verify only the compact routing hint
is injected. The headless [Designer/PA evaluation](../testing/designer-capabilities.md)
uses the real API, worker and existing email/Slack forms with scripted inference.
It verifies setup reachability without third-party account changes or messages.

The 2026-09-27 follow-up extends integration schema deferral and setup routing
to conversational Agent Designer. Account discovery can select one family with
`area`; setup explanations are conditional on a missing connection, repair or
a requested change. The [prompt review](../plans/2026-09-27-agent-prompt-review.md) records
the broader findings and remaining opportunities.
