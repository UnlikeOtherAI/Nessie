# Board card tool coverage

Run `pnpm exec turbo run test:mcp-ticket-operations --filter=@nessie/api` with an
exclusive migrated `DATABASE_URL` for paired-MCP discovery, board creation and
copying, concurrent retries, epic and child ticket creation, checklist and Eval
readback, selected-team human
and agent assignment, unassignment, denied scope/access, directory failure and
managed-source refusal. The local headless admin
`test:e2e:site-agent-cards` journey drives the production page MCP dispatcher
for ticket/epic opening and independent column scrolling on desktop and phone, including
read-only boards and stale/private/hidden targets. An overflowing Archived track
must expose its column and card references, reach/open its last card, and refuse
moves into its synthetic column. Keep
`SITE_AGENT_CANVAS_EVIDENCE_DIR` outside the checkout. Repeat with
`SITE_AGENT_CARDS_NATIVE=1` and `CHROMIUM_PATH` to operate those same real cards
through installed Chrome’s native WebMCP `getTools`/`executeTool`; absence fails
that run instead of installing a substitute API.

`nessie_task_assignee_list`, `nessie_task_assign` and an agent assignee on
`nessie_task_create` act as the person, admitted with `admitMcpAgentActor` as
the agent tools are. The endpoint's team actor carries no prepared human
authority, and a UOA team's agent entitlement reads only a prepared one, so
without it the list held people and no agents while `nessie_agent_list` showed
the account its agents. `test/mcp-task-assignment-uoa-db.test.ts`, in the same
gate, uses a UOA-shaped team: its own agent is listed, assigned and replayed
without a second event; another team's agent and someone else's private agent
are refused; a UOA outage answers `AUTHORIZATION_UNAVAILABLE` and an identity
outside the team `NOT_A_MEMBER`, never an empty list.

The browser SDK `test` covers single-owner first-party/drop-in publication and
bridge disposal. Its local `test:e2e:capabilities` gate with
`SITE_AGENT_NATIVE_WEBMCP=1` and `CHROMIUM_PATH` requires a real native WebMCP
implementation; a browser lacking the API is not a native conformance pass.

The local headless `test:e2e:site-agent-host-bridge` gate uses the real first-party
host and embed page with controlled authentication HTTP. It proves public bridge
publication, protected-frame handoff, a normal field write and retirement of the
old bridge on a selected-team change. Set `SITE_AGENT_PILOT_EVIDENCE_DIR` outside
the checkout. It does not claim a live identity-provider sign-in or a model run.

A crowded production board can truncate the bounded generic page scan. The card
journey deliberately includes 240 additional ordinary page controls and requires
that truncated observation to retain executable scoped card tools. Native tools
without an application scope and genuinely incomplete capability registries
remain ineligible. Fingerprints, privacy, current scopes and argument validation
still apply; generic observation limits do not increase.

`test:site-agent-tool-scopes` on API through Turbo verifies the same eligibility
at model-tool selection and preserves exact invocation bindings. It runs
without database reads. Procedure publication still requires a complete index.
