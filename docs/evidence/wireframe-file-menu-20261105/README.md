# Wireframe files and component imports

Environment: Windows Maxis, Chrome headless, production admin components. Browser
fixtures stub only HTTP/live boundaries. The final source is `62169781a8`; later
commits add verification only. Engine code is pinned to
`e47bc449dc220b088a00985b3faf7d446e3255bb`.

## Browser acceptance

At 1440×900 and 390×900, create a package through Documents, select its real YAML
files, reload, use browser Back, follow wireframe links, and preview a reusable
component. Configuration files open as source. The phone Files sheet has its own
Back action. A shared component edit updates both open pages. Cards/Lines changes,
conflict retry, reconnect catch-up, collaborator file jumps, private chat reopen,
and exact selected-file context also pass. Project Documents and read-only
Documents pass at desktop width. No page exceptions or sandbox CSP violations.

Before captures use actual base `a7a752b53210534275fd052b6c9852f9fd37090a`
with the same viewport, theme and fixture. The reusable
component preview, source view and phone Files sheet are new states.
The changed states shown are Cards and Lines/presence on desktop and phone,
desktop Columns and Project Docs, component previews and source views on both
widths, and the phone Files sheet. Private chat was exercised; its unchanged
phone UI needs no additional PR screenshot.

## Unmocked local walkthrough

On Maxis, API 5874 and admin 5875 used an isolated migrated PostgreSQL database
and the supported local-owner sign-in. No HTTP interception, forged session,
production identity mutation or model response was used. Package creation,
Home/About links, file selection, reload persistence and opening the private
drawer passed. A supported package delta changed the footer module at revision
4: both the open component preview and another browser's About page refreshed
without reloading. Home/About source strings stayed identical. The observer's
rendered iframe switched between Cards and Lines. Download produced
`File menu verification.wf.zip`, containing `package.json` and the seven logical
content files, including the imported footer module.

## Focused gates

- Wireframe package gate: 46/46 tasks, no skipped tests; API 77 tests.
- Platform skill gate: 42/42 tasks, no skipped tests; API 39 tests.
- Selected admin, knowledge, team-admin, worker and API typechecks passed.
- Existing document-tree model tests: 20/20, no skips.
- Translation, navigation, platform-skill, size and changed-source ESLint gates passed.
- Engine renderer: 140/140; complete CLI: 243/243, no skips, on Maxis.
- Four adversarial review/fix rounds ended with a clean fourth review and ten
  bounded checks, including the prior component expansion bypasses.

The wireframe skill seed remains a draft until normal content review and
publication. Signed-in FullSend publication and a new real DeepSeek turn using
this skill require device/browser access and are separate from the local proof.
No new native app or executor build was required or run.
