# Sign-in during tenant session restoration

A pending session read or a rate-limited renewal can keep a tenant on
“Opening your team…”. The old curtain offered no action, and its 30-second
timeout offered only a reload. Reloading could repeat the same wait.

The wait offers the shared tenant Sign in action once it has run eight
seconds. The timeout retains the organisation's branding and offers the same
action beside Try again.
Automatic restoration and server cooldowns continue. No session is cleared by
showing the action, and no team content mounts until admission succeeds.

## Browser evidence

The actual admin runs headlessly on Maxis with intercepted API/provider
responses. `entry-stalled` begins at an organisation root with `/auth/me`
pending. `entry-throttled` begins at `/design/projects/<project>/board` on that
organisation's host with a ten-minute `Retry-After` on renewal. Both use a
stale saved bearer and named API cookies.

Before captures use product revision `293b450bc9`. After captures use
`aba9c58102`. The viewport sizes are 1280×900 and 390×844, with matching
English copy and the default light theme.

Each case captures the initial curtain and the 30-second timeout. The final
journey clicks Sign in from the curtain, checks the shared login's exact
return URL, revisits the same tenant entry to exercise the timeout's Sign in
action, then completes the organisation-scoped provider fixture and callback.
One handoff restores the selected account at the destination. Reload and a
new visit to the organisation root must open the team without another sign-in.
The root continues to `/design/channels`; desktop then opens its default
channel, while phone shows the channel list.

The blocked base journey cannot reach the subsequent login, provider,
callback, destination or reopening states. Those recovered steps have no
reachable Before equivalent in this failure fixture. The provider screen is
explicitly synthetic; it is not a screenshot of UOA.

## Verification

- Maxis: focused admin Turbo `test:tenant-handoff` passed all 28 tests with no skips. These are unit tests; no API/database suite was run.
- Maxis: translation lint passed all seven languages; navigation gates and focused ESLint passed.
- Headless Edge on Maxis: all four Before cases reproduced the inaccessible curtain and reload-only timeout.
- Headless Edge on Maxis: all six final cases passed — stalled entry, throttled entry and delayed return validation, each at desktop and phone widths.
- The four recovery cases click both loading-state and timeout Sign in controls, complete one organisation-scoped sign-in, return to the intended destination, then reload and reopen the organisation directly.
- Delayed return validation retains the requested team profile route until it is verified; shared entry cannot replace it with another destination.
- The complete 26-case browser suite was not rerun. Actual Safari reached the real UOA sign-in form; completing and reopening that live session still requires the user to sign in.
- No local native build was needed. No server authorization, refresh policy or identity storage changed.

See [the browser gate](../tenant-session-handoff.md) for commands. These local
fixtures do not establish that a real Safari/UOA session has completed sign-in.
No browser suite runs in CI.
