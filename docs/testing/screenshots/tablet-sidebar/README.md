# Tablet navigation evidence

Captured on Windows Maxis with headless Chromium, the production admin router,
and the connected-mail HTTP fixture. The native bridge reports iPad or Android
tablet; native controls outside the WebView are not rendered in these captures.
Before uses admin sources from c53dc58e04. After uses this change. Both show
/admin/agents, the default fixture theme, and the same signed-in account.

Viewports: portrait 768×1024, landscape 1024×768, keyboard-height window
768×400, narrow multitasking window 480×800.

Run the final flow with pnpm --filter @nessie/admin test:e2e:tablet-sidebar.
For base captures, run that script against base admin sources with
TABLET_SIDEBAR_BASELINE=1. This is a screenshot mode, not a passing feature test.

The test enters Clients, selects Admin from the rail, resizes the window,
and returns to Clients. Phone checks retain the native tab class and omit
the web rail/top bar. Native iOS/Android bundles compile on Maxis; no signed
app installation or physical-device interaction was performed. Native builds
need the private Firebase config files absent from this worktree.
