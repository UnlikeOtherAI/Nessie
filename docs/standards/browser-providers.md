# Personal Kelpie and configured computer browsers

This is an unshipped implementation checkpoint. The unified home/picker, local
console configuration, packaged Windows payload and real-mode acceptance journeys
are unfinished; the existing account Kelpie surface remains the usable UI.

Connected accounts → Browsers is the planned home of the browser inventory. The conversation
composer's globe is its in-context doorway. A reference identifies either an
account Kelpie installation or an executor and its reviewed browser handle.
It contains no endpoint, path, launch command or credential. The adapters retain
their existing authorities: UOA issuer/subject for account Kelpie; the selected
team, current agent assignment, operation grants and signed executor revision
for computer browsers. Selecting a browser never grants an agent access.

The executor stores `playwrightBrowsers` configuration on the computer, per
paired team. Modes are a managed visible browser, a native Playwright browser
server WebSocket, and Chromium CDP. Endpoint headers and executable paths remain
owner-only local configuration. Nothing discovers or dials a private endpoint
from hosted Nessie. A managed browser has its own requester/agent/conversation
profile. Attached modes create an adapter-owned context and do not take the
external browser's default context, tabs or cookies. A session held by another
person or conversation reports busy. Teardown closes owned contexts and
disconnects the adapter, leaving the independent browser server running.
Stop retires the configured adapter immediately; a deliberate new request starts
another session for that exact configured target. Losing the Nessie connection
retires configured browser adapters, including one still starting, while ordinary
owner-configured MCP programs retain their existing lifecycle. Full daemon shutdown
still closes every MCP program. Missing explicitly configured executables fail
without substituting a Playwright default browser.

Computer browser calls use the existing MCP catalogue, signed commands and
durable executor receipt engine. Reserved requester/agent/thread authority is
server-stamped beside model arguments. Calls bind an exact tab and document
version. An action requires a fresh snapshot and its observed element reference;
it consumes that observation before execution. Failure instructs reconciliation,
and uncertain mutation is never automatically replayed. The generic catalog is
the pinned upstream tools, narrowed to browser operations and augmented with
these identity fences. It is independent of Kelpie's native operation inputs.
The checkpoint inventory parses the canonical local MCP report array and uses
each matching server’s observation time, bounded to 300 seconds (two 120-second
reporter passes plus a minute of transport headroom), alongside heartbeat liveness.
Catalog availability means configured, not proof of a launched or reachable browser.
A fixed conversation agent must hold current access; a channel with no fixed agent
may express the person’s choice, while actual dispatch still checks that agent.

A server-stamped structured message reference and a durable run intent pin refuse
provider, computer or handle substitution, including cloud and VM browser calls.
The pin shares a transaction advisory lock at the structural continuation root for
the same agent/thread/trigger message. A new human trigger begins another intent;
query row order cannot choose its lock. Ordinary MCP programs remain unaffected.
Same-key sends retain the original immutable reference even if the target later
goes offline. Route/retry acceptance tests and rendered selection evidence remain
unverified at this checkpoint.

The public executor contract retains its exports while separating identity,
operation arguments, signed descriptors, daemon transport and management DTOs.
Local CLI parsing, policy proposals, state validation and DeepTest grant storage
likewise retain their existing entry points in separate responsibility modules.

The packaged server is official `@playwright/mcp` **0.0.83**, with its exact
Playwright **1.64.0-alpha-1790635538000** dependency. Runtime preparation stages all three Apache-2.0 packages and their upstream
LICENSE/NOTICE/assets. The Windows MSI still lacks dependency-tree harvesting,
so installed payload inclusion is not yet verified. The adapter uses the staged
pinned dependency; it does not download or invoke `npx`. Preparation embeds dependency file hashes in
the verified CLI bundle, checked before importing the adapter. Native Playwright
servers must use a compatible client/server version. CDP is Chromium-only.
Existing-profile extension mode is not offered: its confirmation and ownership
journey has not been verified. Computer targets advertise no local extraction.
Kelpie local-model collection continues through its existing asynchronous job
and atomic resume contract.

An owner's existing `kelpie` MCP entry remains an ordinary opaque program, with
its launch configuration intact. First-party executor LAN scanning and special
nearby-device prompting are retired. Older signed daemon reports are accepted
at wire admission during rolling upgrades, but their LAN inventory is stripped
before persistence and hosted projection. No account Kelpie call falls back to
an executor program.

Implementation and acceptance evidence are tracked in the
[approved implementation brief](../plans/2026-10-11-executor-playwright-browsers.md).
