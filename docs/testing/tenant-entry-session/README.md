# Sign-in during tenant session restoration

A pending session read or a rate-limited renewal can keep a tenant on
“Opening your team…”. The old curtain offered no action, and its 30-second
timeout offered only a reload. Reloading could repeat the same wait.

The curtain now includes the shared tenant Sign in action. The timeout retains
the organisation's branding and offers the same action beside Try again.
Automatic restoration and server cooldowns continue. No session is cleared by
showing the action, and no team content mounts until admission succeeds.

## Browser evidence

The actual admin runs headlessly on Maxis with intercepted API/provider
responses. `entry-stalled` begins at an organisation root with `/auth/me`
pending. `entry-throttled` begins at a team project board with a ten-minute
`Retry-After` on renewal. Both use a stale saved bearer and named API cookies.

Before captures use product revision `c004348f7c`. After captures use
`8a65469666` on desktop and `8c74e8077c` on phone; the product code is
identical at both revisions. The viewport sizes are 1280×900 and 390×844, with matching
English copy and the default light theme.

Each case captures the initial curtain and the 30-second timeout. The final
journey clicks Sign in from the curtain, checks the canonical login's exact
return URL, revisits the tenant to exercise the timeout's Sign in action,
then completes the organisation-scoped provider fixture and canonical
callback. One handoff restores the selected account at the destination.
Reload and a new visit to the tenant root must open the team without another
sign-in. On desktop, the organisation root continues into its default channel; on
phone it shows the channel list.

The blocked base journey cannot reach the subsequent login, provider,
callback, destination or reopening states. Those recovered steps have no
reachable Before equivalent in this failure fixture. The provider screen is
explicitly synthetic; it is not a screenshot of UOA.

See [the browser gate](../tenant-session-handoff.md) for commands. This local
fixture does not establish that a real Safari/UOA session has completed
sign-in, and no browser suite runs in CI.

## Verification

- Maxis: focused admin Turbo `test:tenant-handoff` passed all 28 tests with no skips. These are unit tests; no API/database suite was run.
- Maxis: translation lint passed all seven languages; navigation gates and focused ESLint passed.
- Headless Edge on Maxis: all four Before cases reproduced the inaccessible curtain and reload-only timeout.
- Headless Edge on Maxis: four final desktop cases passed (`entry-stalled`, `entry-throttled`, `return`, `invalid`). Five final phone cases passed (the same four plus the throttled handoff that waits and obtains a fresh proof).
- The four new recovery cases click both loading-state and timeout Sign in controls, complete one organisation-scoped sign-in, return to the intended destination, then reload and reopen the tenant directly.
- The complete 22-case browser suite was not rerun. Actual Safari reached the real UOA sign-in form; completing and reopening that live session still requires the user to sign in.
- No local native build was needed. No server authorization, refresh policy or identity storage changed.
