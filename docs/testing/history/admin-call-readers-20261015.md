# Completed Admin call-reader evidence — 2026-10-15

Preserved from [the Admin audit evidence](../admin-audit-remediation.md#n03-interactive-call-readers). The evidence below is unchanged; its completed scope remains separate from later Clients consumer work.

## N03 interactive call readers

The owning surfaces remain the app-wide IncomingCallProvider dialog and the
existing channel caller dialog/banner. Their doorways are incoming user-scoped
events, the existing internal incomingCall/acceptCall navigation intents and
the channel Call/Join controls. No additional screen or identity store is added.
The nullable contract prerequisite is Identity de80de31c / parent b164c5af7.

Bound live and replay incoming frames are reduced synchronously for ordering
and terminal tombstones, then held out of presentation and sound until the
current channel-call GET supplies an admitted caller and caption. A separate
admitted action never advances the SSE cursor again. Per-call incoming event
IDs fence superseded reads, including equal revisions; unrelated newer call
facts do not invalidate an otherwise valid admission. URL intent reads also
check that incoming generation before publishing. Account, selected-team
generation and session are checked before presentation and late callbacks.
The existing quiet-hours, focus, local event behavior and meeting actions stay
in their original paths. The nullable caller uses the shared unknown user
label. Null names no longer remove the channel Join banner; caller invite rows
use the same label and the caller caption comes from its admitted CallRecord.

Bound start/cancel ACKs retain structural success but never enter the call
query as display data. They await the existing invalidation/refetch before
caller presentation; null/refused reads clear old data. Local ACK behavior is
preserved. The persisted-query allowlist is unchanged, with an explicit
memory/legacy-hydration exclusion regression for call people.

Maxis local headless verification passed all 26 focused cases with the actual
provider, shared SSE fanout, dialogs, useChannelCall hooks and CallBanner:
named/null incoming and caller/banner at 1280/390; 403/404/503/null admission;
terminal-vs-read and same-revision superseding reads; account/team/session
changes; real Last-Event-ID replay; terminal incoming/accept URL intents and
superseding URL reads; late accept/decline session completions; focus/quiet
hours and local no-IdP behavior. The suite checks no copied event/ACK caption
or stale avatar request, no pre-admission sound/dialog, and stable meeting URI
and action IDs. HTTP/render barriers settle delayed completions before race
assertions. Ringtone evidence uses an AudioContext stub, not physical audio.
Harness corrections supplied the real event envelope/caller ID, used existing
localized text and activated fixture controls behind a modal directly.
All eight settled incoming/caller screenshots were inspected. A four-case
caller-only follow-up closes the existing dialog to expose the banner; its
four additional screenshots were inspected at both widths. The close selector
was narrowed to the existing labelled header control after the two Close
buttons made the initial screenshot-only assertion ambiguous. Evidence lives
outside the worktree under admin-audit-20261014/call-readers. Changed-file
lint/whitespace passed; browser/Vite children and 5584/5585 listeners are zero.

The focused unit gate is Admin test:call-readers (exactly call-reader-admission,
read-query-cache and shared-event-stream); the browser entry is
test:e2e:call-readers and stays outside CI. Unit/typecheck results are pending
the shared compiler allocation. Controlled API/session fixtures do not prove
live UOA, server admission or background publisher/push storage; those remain
separate work. Wider N03 remains open.

### Same-event replay verification race

Parent review identified a separate case from equal-revision/new-event-ID
replacement: reconnect can replay the identical SSE ID while its first GET is
still pending. A second refused read then left the older successful read able
to admit and ring. The actual shared-stream reconnect fixture reproduced the
dialog reopening after the second GET returned 403 and the first returned a
newer revision. Its failure screenshot is retained externally as
390-same-event-refusal-failure.png.

Scoped incoming state now increments a per-call verification attempt on every
verification, including replay of an unchanged SSE ID. Admission checks that
attempt as well as the original event/revision/scope guards; sound is enabled
only when that exact admitted object survived the reducer. SSE ordering and
tombstones are unchanged. The focused unit regression covers null/403/503
replacement results and the current attempt's valid newer GET. Only the
affected same-event reconnect browser case was rerun: it passed with no dialog
and zero oscillator starts after both reads settled. The settled screenshot
was inspected; the original failure image remains. No 26-case matrix,
unrelated journey, unit/compiler or native task was rerun for this correction.
Owned browser/Vite child and 5584/5585 listener counts returned to zero.

### URL intent versus same-event replay

Follow-up review found the equivalent race in URL intent GETs, whose old guard
captured only the incoming event ID. The controlled shared-stream fixture
first observes SSE ID 1, starts and holds an incomingCall URL GET, renews the
connection with Last-Event-ID 1 and replays the identical ID. After the newer
replay GET returns 403, the older URL GET returns revision 9. This reproduced
the reopened dialog; the inspected failure image is retained externally as
390-url-same-event-Incoming link-failure.png.

Bound URL reads now begin a verification attempt through the same scoped
reducer and per-call sequence as stream reads. The URL result must match that
attempt before either displaying a dialog or initiating acceptCall's POST.
Deep-link presentation retains the attempt for render-time checks, and late
URL accept completions check it as well. Starting a newer URL verification
also fences an earlier SSE read; successful acceptance keeps its existing
terminal-invite/open-call behavior because completion checks the attempt,
rather than interpreting that acceptance as a fresh admission failure.

The added focused unit regression covers null/403/503 replacement results,
unchanged SSE ID/cursor, pre-presentation/pre-accept eligibility and the
reverse URL-over-SSE ordering. It is authored, not yet run. Only this affected
headless race ran after the fix, in Incoming link and Accept link variants:
both passed after all three reads settled, with no dialog, zero oscillator
starts and zero mutation writes. Both settled screenshots were inspected and
the original failure image remains. The 26-case matrix, earlier passing
journeys and unit/compiler tasks were not rerun. Changed-file lint and
whitespace checks pass; owned browser/Vite children and listeners on 5584/5585
are zero. The shared compiler allocation remains pending.

### Combined call-reader validation

Both frontend gates ran on clean frozen
da212151c6f264df8478639f1cfc6adcf99e5c6e, tree
af9d283e8e96cb527d57fd22e1cdafb3e777fa08 identical to parent d5ea98ea5.
Admin test:call-readers selected exactly call-reader-admission,
read-query-cache and shared-event-stream: 41 tests passed, zero failures or
skips; all 10 Turbo tasks succeeded, 8 cached, 7.238 seconds, exit zero.
Client-core's dependency build and the focused tests actually ran. This
includes the same-event replay and URL-attempt regressions, refused/null
refresh behavior and call-cache serialization/hydration exclusion.

The subsequent serial Admin typecheck passed all 11 tasks, 9 cached,
35.257 seconds, exit zero. Client-core and Admin actually ran. Both commands
used Maxis, the normal Turbo dependency chain, concurrency 1, a 5 GiB heap,
TZ=UTC and an exported frontend dummy DATABASE_URL. No PostgreSQL, live UOA
or server-reader coverage is claimed by these frontend gates. No source
changed while either gate ran, and no earlier suite, browser matrix or native
task was repeated. Logs are preserved externally with the call-reader browser
evidence as test-call-readers.log and admin-typecheck.log.

After completion the frozen worktree remained clean, both runner sessions
exited, owned-worktree node/pnpm/Turbo child count and 5584/5585 listener count
were zero, and the compiler/test allocation was explicitly released. A
premature message incorrectly stated that the global process list was empty;
it was corrected immediately. The release audit is scoped to this worktree's
owned processes, not unrelated machine activity. The held UOA reservation
was untouched. Wider N03/background attribution work remains open.

