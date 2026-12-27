# Calls authority and presentation

The owning surfaces remain the channel call banner, caller dialog and recipient
incoming-call dialog. The channel call action and PA call tools reach the same
shared creation path; notification clicks reach the authenticated channel doorway.

Run `test:calls` through Turbo on `@nessie/team-admin`, `@nessie/api`,
`@nessie/worker` and `@nessie/admin`, with `DATABASE_URL` set to an isolated
PostgreSQL database. The API gate exercises real call transitions, opaque original
UOA custody, canonical selected-team membership without local mirrors, endpoint
renewal, invite single use and foreign-scope refusal. Shared tests cover provider
links, local mode and content-free realtime. Worker tests cover delayed timeout,
ring delivery and PA selected-team continuity. Admin unit tests validate recipient
read responses and service-worker actions; component rendering is not in this gate.

The browser ring fixture uses a fixed P-256 scalar with a leading zero byte,
encoded at its full 32-byte width. `ECDH.getPrivateKey()` drops leading zeros;
using its random-width output as VAPID credentials made this dispatch test
intermittently fail before the mocked provider send.

Run `pnpm --filter @nessie/admin test:e2e:calls` locally with the worktree’s fixed
API/admin ports. This headless journey uses the real application over controlled
HTTP/SSE, plus the existing caller dialog in a presentation fixture. At 390 and
1280 pixels it verifies nullable caller/invitee names, recipient fetch before a
ring, unavailable reads, a terminal event racing a delayed fetch, decline, and
caller cancellation. It holds the first decline pending, refuses it and checks
that the next press retries Decline. In the overlap case, Design ends while
Decline is pending. The Research invitation must be usable immediately and
stay usable when the first response fails. In the second overlap case, Decline reports
that Design has stopped ringing. Confirm Join stays available until the
meeting ends, then Research replaces the old dialog without a click. Repeat
with two synthetic rings on iOS and Android. The earlier invitation keeps ringing until answered or
dismissed, then the next live invitation can sound. Check that opening a
notification alone stays silent. The notification fixture also covers
retrying Accept without opening a second tab and expiry without a live stream.
To check caller controls, use `/e2e/calls/index.html?scenario=start-cancel`
or `?scenario=start-end`. Start the synthetic call. The first Cancel or End
fails. Close keeps Join available. The header's Join call button must reopen
the controls without the old error or a new tab. Repeat Cancel or End. Join must disappear before the delayed
channel read completes. The default identity fixture has a permanent banner.

Check `?scenario=start-accepted` and `?scenario=start-declined` without following
any links. An invitee who accepted can reopen End call from the header. The
declined invitee retains the web meeting link. On iOS and Android check that
the same sheet shows End only for the caller or an accepted invitee, and
offers Cancel during ringing only for the caller.

In `?scenario=start-replaced`, start a call and press End call. The fixture
replaces the meeting and refuses the old request. The first dialog closes
and the banner and reopened controls both point to the replacement, with
no error from the first meeting. Inspect the links without following them.
On iOS and Android, check the same handoff between two simulated calls.
The database case in `api/test/call-action-response.test.ts` ends A, starts
and accepts B in the same room, then replays End for A. Expect a 409 and B
still active.

In `?scenario=start-refresh` every read after Start returns 503. Start the
synthetic call, close the dialog and reopen it from the header. Press End
call. The fixture now confirms the meeting has already ended. Join must
disappear even though the following read fails too. Repeat on native with
simulated read failures. A 403 or 404 on the channel read must clear Join.

For start failures, use `/e2e/calls/index.html?scenario=start-google`,
`?scenario=start-teams` or `?scenario=start-offline`. Press Start a call.
The first two should offer Connected accounts and Microsoft 365 respectively.
The last one should offer only Close. Check the link destination without
opening the provider. Repeat on iOS and Android with synthetic start failures.

Use `/e2e/calls/index.html?scenario=decline`, `?scenario=accept` or
`?scenario=expires`. The last one expires after eight seconds. Check the same
three outcomes with synthetic invitations on iOS and Android.
Screenshots are saved under `e2e/screenshots/call-identity`
or `NESSIE_IDENTITY_READER_ARTIFACTS_DIR`. This browser suite never runs in CI.

These fixtures do not certify a live Google Meet account or push provider. The
reviewed UOA cutover must also account for historical call realtime profile fields
and copied missed-call notices; changing the producer does not erase old records.
