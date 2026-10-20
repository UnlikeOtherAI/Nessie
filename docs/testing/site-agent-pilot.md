# Site agent first-party pilot

The pilot lives in each authenticated page's existing Help rail. Help and Chat
use the shared `TabBar`; switching them retains the conversation. The screen
header opens the same drawer on pages without written help. The fallback Help
tab says that the page has no written help. An installation must be configured
and admitted by `/api/site-agent/pilot` before the chat doorway appears.

The browser registry in `@nessie/site-agent-browser` owns seven operations:
`page_inspect`, `page_click`, `page_fill`, `page_select`, `page_scroll`,
`help_show` and `page_back`. The same descriptors serve the in-page pilot and
the document-first WebMCP producer API. Native registration is optional;
unsupported browsers use the registry directly without a fake native API.
Registration uses an AbortSignal and is removed on team retirement.
The WebMCP API follows the [October 2026 draft](https://webmachinelearning.github.io/webmcp/).

Inspection traverses bounded rendered DOM. It excludes hidden/inert retained
screens, private/ignored nodes, passwords, payment/authentication fields,
contenteditable surfaces and the assistant's conversation. It reads only the
top visible product overlay when one is open. It does not read application
stores, query caches, other routes, frames or background APIs. Selects disclose
their bounded option list only in the explicit first-party inspection mode.
Clicks use observed references and the existing control handlers. Text fields
dispatch native input/change events. Navigation therefore uses each control's
existing framework path rather than accepting arbitrary destinations.

`SiteAgentProvider` is inside the selected-team remount boundary. Route and
product-overlay changes invalidate control references and teaching observations.
The server receives only a declared route template, never resource identifiers
in that field. `SITE_AGENT_ROUTE_TEMPLATES` is a wire allowlist generated from
the existing authenticated route declarations, with a totality regression test.

Each user turn runs at most eight stateless rounds through `/api/site-agent/chat`.
The browser checks the response page epoch before dispatch. A stopped or retired
turn cannot perform another action. A route reached by the agent gets a fresh
snapshot before another round; the old page snapshot/result is discarded.
Conversation text stays in memory for the selected team and is never written
to browser storage or a shared knowledge store.
The readable transcript stays in the drawer across navigation. The model's
separate history resets at each page epoch, carrying only the current human
goal into an agent-driven navigation; earlier page-derived replies and results
are not sent on the next page.

An eligible teacher sees an agent-proposed procedure and **Save procedure** in
the Chat tab. The save carries the exact observed page snapshot and server
observation receipt. The server owns eligibility, current-page fencing, Jev
review, optional anonymization and durable publication. The drawer reports only
saved/refused, and never treats a candidate as saved before the server answers.

The third-party websocket prototype and subscription activation remain separate
release gates in [the integration map](../site-agent-toolbox.md). The first-party
pilot does not claim that an arbitrary third-party installation is ready.

Run `test:site-agents` through Turbo for the admin and browser package unit tests
with the same exported test database as the server gate. The local-only
`@nessie/admin test:e2e:site-agent-pilot` journey runs at 1280 and 390 px and
uses controlled HTTP/model answers. Set `SITE_AGENT_PILOT_EVIDENCE_DIR` outside
the worktree. It checks the real shared Help rail, native WebMCP registration
boundary, native-absent in-page operation, password/payment/retained-page
exclusion, current-dialog scope, stale references, click/fill/select from the
phone drawer, reviewed-save receipt, multi-page goal continuity without old-page
facts, fallback help and selected-team/unsupported-route retirement.
