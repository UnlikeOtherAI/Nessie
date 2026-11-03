# Attended website learning in the browser SDK

A host may use `window.NessieSiteAgent.learning({ classify, signal })` for a
person-started navigation pass. The host owns the toolbar, route catalogue,
progress, storage and permission checks. The SDK supplies current element
references and the same page executor used by chat.

`classify(element)` returns a stable host-owned navigation key or `null`. It
must approve the actual control and its effective link destination. A familiar
label, same-origin URL or read-only metadata alone is not approval. Only primary
activation is available; the learning facade cannot fill, submit, select, blur
or execute business capabilities.

`inspect()` returns approved `{ ref, key }` targets, unreviewed-link count,
truncation, gaps and the structural capability fingerprint. It returns no page
text, record labels, hrefs or executable elements. The host must retain gaps in
its coverage report. A discovered target is not a visited page.

`click(ref)` retains the exact element and classification key from inspection.
The normal executor checks the current page, reference, session, foreground
root and cancellation after asynchronous preparation. Its driver reclassifies
immediately before dispatch, including after focus. A changed element,
destination or key refuses the action. `stop()`, the caller's signal and SDK
disposal retire the learning session. Ordinary browser-local `mcp.call` also
accepts an optional third `AbortSignal`, combined with its existing lifetime
and eight-second deadline.

This is a host-local JavaScript interface, not a remote browser grant or an
MCP policy override. Callbacks never enter model input or a server request.
The KiloMayo host in PR 6665 owns its canonical structural map and exposes its
permission-checked reader through the same business MCP factory as WebMCP.
No map is copied into private Nessie agent documents or shared procedures.
Your Guy's ordinary browser permission remains independent and can stay off.

The SDK change has no Nessie page of its own: its doorway is the consuming
host's learning toolbar. Existing chat and generic teaching publication keep
their current authority.

## Verification

Run `test`, `typecheck` and `lint` for `@nessie/site-agent-browser` through Turbo.
The package's `test:e2e:learning` command uses installed headless Chromium from
`CHROMIUM_PATH`. At 1280 px and 390 px it exercises real DOM observation and
click dispatch, Stop during delayed preparation, changed policy and href,
human input, excluded external/logout/unknown controls, and absence of private
page content from learning results. These synthetic checks do not prove a
customer's login, host permission policy, persistence or complete site coverage.
