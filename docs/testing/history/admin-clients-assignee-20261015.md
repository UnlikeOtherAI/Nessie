# Completed Clients assignee evidence — 2026-10-15

Preserved from [the Admin audit evidence](../admin-audit-remediation.md#clients-historical-assignee-presentation). The completed source, gates and retained browser failures below are unchanged.

## Clients historical assignee presentation

Prerequisite Identity 0237eff4a / parent b4dbdc515 keeps the existing nullable
assignedUserLabel contract and stable assignedUserId after admitted historical
display lookup. The owning surfaces remain the Clients Inbox row's assignee
slot and the conversation reader header's assignee picker; the existing row
link is the in-context doorway. No screen, roster source or action is added.

queueRowOwner now gives a retained human ID priority over answering/helping
agents even when its canonical label is null. Text/title uses the shared
localized unknown-user label; raw nullable names go to UserAvatar, with image
resolution suppressed immediately for null. This also removes an already
resolved picture when the same holder's admitted name becomes null. The
picker's current roster options, selected-ID checks, permission gates and
claim/assign/unassign ID/revision payloads are unchanged. A former assignee
remains displayed but is not introduced as a selectable roster entry.

ACK inspection found no identity cache insertion: existing useCommsMutation
ignores ACK display data and invalidates list/detail queries. Comms queries
remain outside the persisted-query allowlist. Neither path needs a cache-policy
change, fallback or new authority. Other Clients author/preview/roster work is
outside this slice, as is Agent Store.

The focused unit gate is Admin test:comms-assignee-people, selecting only
comms-channel-presentation.test.ts. Its authored regressions cover null-named
human priority across agent states, multilingual/local names, absent-ID stale
labels, genuine agent/help and unassigned distinctions. The authored local
headless fixture uses the actual list/detail hooks, CommsQueueRow and
CommsAssigneePicker at 1280/390 for named/null holders, a same-ID named-to-null
transition, current eligible options and stable assignment/unassignment writes;
it supplies copied ACK labels to prove they do not become presentation data.
Changed-file lint and whitespace checks pass. Unit/typecheck and Vite/browser
execution await explicit shared-resource allocation; no runtime proof is
claimed at this source checkpoint.

Before runtime allocation, harness review tightened evidence/resource handling:
every Clients assignee run creates a unique run-* directory under its existing
external evidence root, so reruns retain earlier failures. Browser startup is
inside the server's try/finally, and nested cleanup stops Vite even if browser
startup or close fails. Per-context cleanup remains in place. Source lint and
whitespace checks pass; no server, browser, unit or compiler was started for
this correction. The Admin gate signpost shares the existing related people
paragraph in AGENTS.md instead of increasing its line count.

### Clients focused gate and initial browser fixture correction

On clean frozen 9df0582e891ed91db7d0b66fc72acbe764b0643c, tree
8ec187d477a8b52721ca4068a3ffc8288a4b94cc identical to parent 6f806b397,
Admin test:comms-assignee-people ran exactly comms-channel-presentation.test.ts:
7 tests passed, zero skips/failures, 10 Turbo tasks succeeded, 9 cached,
1.693 seconds, exit zero. Serial Admin typecheck passed all 11 tasks,
10 cached, 32.988 seconds, exit zero; Admin actually ran. Both used Maxis,
normal Turbo dependencies, concurrency 1, a 5 GiB heap, TZ=UTC and an exported
frontend dummy DATABASE_URL; no PostgreSQL or live UOA coverage is claimed.
Source remained frozen throughout both gates and the subsequent browser run.

The single allocated four-case browser run stopped at its first 1280 named
case: the fixture displayed its read-failure alert instead of the assignee.
The inspected screenshot is retained under external
comms-assignee-people/run-dHjXvU/1280-named-failure.png; gate logs are preserved
under the same evidence root with the gate-9df0582e8 prefix. Own Vite health
was 200 with @vite/client before the failure. This was a fixture protocol
error: open is a list filter, while the DTO's actual state must be needs_reply
(or another declared conversation state). Only that fixture DTO value was
corrected; the request's open filter and production source are unchanged.

After the failed run, both runner/browser sessions ended and the owned-process
and gate-window ancestry audit found zero compiler/test/Vite/browser children,
zero descendants of scoped shells and zero listeners on 5584/5585. The slot
was explicitly released before source repair. No subsequent headless, unit,
typecheck or earlier suite was rerun at this correction checkpoint; browser
verification awaits a fresh explicit allocation. The held UOA reservation
and unrelated processes were untouched.

The corrected browser-only retry froze fead3cf10ec7e6b7c7a36505ec89b9ab46465414,
tree b7497689603f05718d6cc7b90ee029d6501ee426 identical to parent 27e013883.
Its unique run-b48qVR retained the 1280 named resting, same-ID canonical-null
and failure screenshots; all three were inspected. The name and portrait
retired correctly on null and the picker visibly offered Assign to me, the
eligible person and Unassigned. The run stopped before mutation because its
eligible-person selector incorrectly anchored the accessible name at the
visible label. Avatar/presence accessibility content precedes that label.
The harness now matches the eligible person's name anywhere in its accessible
name, as the established Clients presence journey does; production code is
unchanged. Both old failure directories remain preserved. Own Vite again
returned 200 with @vite/client. After runner exit, the owned command-line and
browser-window ancestry audit returned zero children, zero descendants of
scoped shells and zero 5584/5585 listeners; the slot was released before this
selector repair. No browser rerun or unit/typecheck repeat occurred at this
correction checkpoint. The original 7-test/11-task typecheck passes remain
recorded; four-case browser completion still awaits explicit reallocation.

### Clients completed browser verification

The final allocated browser-only run froze clean
26844f9b3b123984cde255ea8f79a1d593887f9f, tree
e1bd656ca97795e79027581227676f840385d281 identical to the integrated parent.
All four named/null cases passed at 1280/390, exit zero. Own Vite health was
200 with @vite/client; the documented source aliases ran the fixture without
a production bundle. All ten new screenshots in external
comms-assignee-people/run-5NsM7A were inspected: named/null resting holders and
menus at both widths, plus both same-ID named-to-null transitions. The menu
is the existing popover on desktop and bottom sheet on phone. Neither
previous failed run was overwritten or removed.

The run verified the retained human slot with an answering agent attached,
localized unknown-user captions, immediate removal of a resolved picture on
canonical null and no new avatar request for that null holder. A retained
former holder was not offered as a roster option, Unassigned was not falsely
selected, and current eligible people and Assign to me remained available.
Choosing the eligible person or Assign to me used the existing PATCH endpoint
with the selected stable ID and expectedRevision 7; a retained null-named
holder was not mistaken for a claimable unassigned conversation. Unassigned
then sent null with revision 8 and restored the genuine agent owner slot.
Copied ACK labels never appeared; the real hooks reread list/detail data.

The runner and browser/Vite children exited. The final command-line/ancestry
audit found zero owned worktree children and zero 5584/5585 listeners. Its
time-window candidates included platform MCP helpers; their commands and
parent chains were inspected, attributed to Codex connector launchers and
left untouched. No owned test/compiler/browser descendant remained, and the
browser slot was explicitly released. Only evidence changes followed.
The previously passing 7-test focused gate and 11-task Admin typecheck were
not repeated for either harness-only correction. These controlled frontend
fixtures do not establish live UOA, API/entitlement or PostgreSQL coverage.
Other Clients author/preview/roster work, Agent Store and wider N03 remain
outside this completed consumer slice.

