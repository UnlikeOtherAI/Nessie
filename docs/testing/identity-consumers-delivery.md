# Invitation and announcement consumers

This source slice starts at reviewed parent
8dec514ed7561e7543618c085fc54036953cd598, tree
55ec8e3f78814ef4feaa4e11220ced1824a60b5e. Its prerequisite is the
[identity reader delivery](identity-readers-delivery.md): nullable invitation
display under original-recipient authority and nullable confirmation names
under the existing roster/receipt rules. Historical donor passes belong to
their original trees; assembled-tree verification is recorded below.

## Homes and contracts

The existing Alerts page owns invitation rows, and the shell bell is its
in-context doorway. Both reuse AlertRow. Canonical teamName may be null;
orgName and invitedBy remain optional/nullable. Stable invitation, organisation,
team and expiry references survive missing labels. The shared invitation label
uses the existing localized Team noun when appropriate, and AlertRow uses the
existing generic invitation caption when both target names are absent. A null
inviter uses the existing anonymous caption. No copied name or avatar is added.

Acceptance takes only the actual invite/org/team IDs it needs. It retains the
same encoded invitation URL, exact organizationId/teamId body, accepted session
switch, accepted-team address lookup, team navigation and alert invalidation.
Named switcher invitations still use the same helper. Cross-organisation
pre-membership invitations are not filtered out by labels or ambient context.

The existing inline View confirmations control owns announcement status.
Its person displayName accepts null and uses the shared userDisplayLabel
presentation utility. Subject IDs, group counts, receipts, timestamps and
reminder state remain unchanged. Own visibility-driven Seen and acknowledgment
keep their separate paths; no membership, invitation or grant is synthesized.

Both the bell rows and confirmation-status body use existing QueryState
loading/error/Retry rendering. A later failed read, including 403 or 503, hides
cached named people and their Accept/reminder actions until successful Retry.
Raw cached records are retained rather than rewritten or removed. The Alerts
page already uses that same error boundary; its rows stay the shared component.
No cache policy, roster expansion, profile/self/avatar reader or call-start work
is part of this slice. Existing Documents/Skills source and proof are retained.

## Focused verification sources

After parent review and explicit allocation, use normal Turbo dependencies,
bounded concurrency/heap, exported DATABASE_URL and TZ=UTC. Frontend-only
gates may use the explicit dummy database; no PostgreSQL proof is implied.

- `test:identity-consumers --filter=@nessie/admin --concurrency=1`: two
  existing focused unit cases cover alert exclusion from durable read-cache
  serialization/hydration, canonical-null replacement and late prior-recipient
  API response rejection. No global read-cache policy is changed.
- Local-only `test:ui:identity-consumers --filter=@nessie/admin --concurrency=1`:
  five invitation helper/actual-row cases plus two actual confirmation-query
  cases. They check nullable captions, immutable metadata, Accept preservation,
  named-to-null groups and cached named 403/503→Retry admission recovery.
  Mutation/query GC timers are bounded by fixture ownership, not force-exit.
  UI tests remain outside CI and the ordinary unit-only test command.
- Admin typecheck checks nullable metadata and the stable-ID acceptance seam
  against the assembled backend schemas.
- Headless `test:e2e:invitation-people`: six existing cases, named/null/refusal
  at 1280/390. They exercise the real bell/query/shared row, exact mark-read,
  same-ID acceptance, recorded session target, actual address lookup and
  navigation; both 403 and 503 hide names/Accept and recover through Retry.
- Headless `test:e2e:announcement-confirmation-people`: four named/null cases
  at 1280/390. With ANNOUNCEMENT_REFUSAL_ONLY=1, only the two additional refusal
  cases run. They retain subject/group facts, own Seen/ack and exact empty
  mutation bodies while hiding failed-read status/reminder actions.

The existing fixture imports only these two new consumer modes beside the
retained Documents modes. It does not copy the historical all-people fixture.
Browser runs use fresh external mkdtemp directories, startup HTTP 200 and
@vite/client verification, strict unexpected-request/page-error checks, stable
ID/action results and nested browser/context/server cleanup. Invitation target
addresses use the real `{url:null}` contract and assert the accepted team ID.
Controlled API responses and recorded session switching are not live UOA or
backend admission proof; those remain the producing-side gates.

## Source checkpoint

This assembly uses only scoped consumer changes from db09adc4d/56468eb5e,
bcadd2e89's complete alert fixture and accepted final invitation/refusal fixture
corrections. The five-line presentation helper is included without unrelated
profile consumers. Source/light checks and final hashes are reported with the
checkpoint. Runtime acceptance requires a fresh
parent-coordinated allocation; prior Documents/Skills and old people suites do
not need repeating for this slice.

## Preserved first consumer gate and bounded correction

The normal Turbo unit gate at f7addea876a4e87152c1259c5f123775222fe409
failed with one pass and one failure of two cases, zero skips, exit 1.
The late-prior-recipient API case passed. The cache case preserved the current
canonical-null object during activation, then incorrectly expected activation
to rewrite the old stored snapshot immediately. Current activation projects
hydration only; flush/stop own snapshot writes. Immediate on-activate legacy
snapshot retirement belongs to the separate held cache-retirement dependency
and is neither included nor claimed here.

The test-only correction keeps the strict current-object identity assertion
immediately after activation, invokes the existing flush writer, retains the
no-copied-inviter disk assertion, and reasserts current-object identity. One
fixed timestamp now drives cache.now, stored snapshot.updatedAt and explicit
setQueryData updatedAt for both rows. This keeps the rows fresh so the initial
serialization assertion exercises projection rather than passing on age alone.
The second unit case and production cache/policy remain unchanged.

Raw evidence lives outside the checkout at
`C:/Users/ondre/.nessie/testing/identity-consumers-delivery/`:

- `gate-f7addea87-unit.log`, SHA256
  `8B819983691A302AF918EB9C90F512DB08B566AD7A200FA7562241C2CD32E77B`.
- `gate-f7addea87-release.json`, SHA256
  `03BE9F4190FBDB4821A65B14379B6C9A11CF0507E3472B231A368DC1ECAF9761`:
  owned processes, listeners and gate-window candidates all zero.

The chain stopped at this failure. UI, typecheck and browser gates remain unrun;
no backend gate was repeated. The correction receives source/light checks only
before parent review and a fresh runtime allocation.

## Corrected gate and first browser failure

At clean 01169e83c585acb67dbc4e7da8288177c7a420ad (tree
02561251af75d735b0524b35d515f6294a5eb769), serial normal Turbo gates passed:
two unit cases (945.0148 ms; 10 tasks, 9 cached, 1.619 s), seven local UI cases
(4618.1921 ms; 10 tasks, 9 cached, 5.214 s), and Admin typecheck (11 tasks,
9 cached, 37.868 s). Unit/UI totals have zero failures, cancellations or skips.
The explicit frontend dummy DATABASE_URL, TZ=UTC, concurrency 1 and 5120 MiB
heap bound were used. No backend or database gate was repeated.

The following headless invitation run stopped at its first 1280/named case:
`locator.click` timed out after 30000 ms waiting for the existing bell selector
`button[aria-haspopup="menu"]`. Zero browser cases completed. Its external
evidence directory is
`C:/Users/ondre/.nessie/testing/admin-audit-20261014/invitation-people/run-bxVZKD`.
`health.json` records HTTP 200 and @vite/client. The inspected failure PNG is
entirely blank, including the fixture heading. The selector exists in the real
component; these artifacts do not establish whether module loading or bootstrap
failed or was delayed. All announcement cases remain unrun.

The bounded harness correction only persists page errors, console errors,
failed-request URLs, body/root state and existing Vite output on failure.
It changes no timeout, selector, assertion, production code or fixture behavior.
This closes the missing-diagnostics gap before a newly allocated attempt.

Raw logs in the same external identity-consumers-delivery directory:

| File | SHA256 |
| --- | --- |
| gate-01169e83c-unit.log | C25811750AD67A17128540EB4C80229645185CB7301A518E75075E1E2D5F249F |
| gate-01169e83c-ui.log | 68E9B3944E37AF016623C7896FF4660E72A4D85EE3D94710648DD21AB0D81A47 |
| gate-01169e83c-typecheck.log | B9BAFF5BFA75EE2A943E5610502016A81C77B8CD4EEAD449F90BECC8BD96CB9C |
| gate-01169e83c-invitation.log | 9C9944017AE111F9EF9805C66DA17D50F1BE31886E1634F204E845727BD090C1 |
| gate-01169e83c-release.json | ECB36C2DA59C3622536E2EC44F9A722E43EA170B50469A633A6CD0D929D9296F |
| gate-01169e83c-release-followup.json | 7DA0799DEC1370E428F25E3BBF15605B06E353934DE887929098D872F2FECD1F |

Release audited worktree-command-line roots and recursive descendants, excluding
the audit shell ancestry: owned processes and 5584/5585 listeners were zero.
The gate-window inventory retained short-lived null-command-line PowerShell
35664 and node 65376 (parent 65752); a read-only followup confirmed all three
gone. Nothing was killed, and no retained tunnel, database or UOA state changed.
Runtime was released before these harness/documentation edits. Passing gates
are retained; no compiler or unit/UI repeat is needed for failure diagnostics.

## Diagnostic browser attempt and fixture-session correction

The browser-only attempt at e47f09d9ef03bca65301ab8a04ecf1d50be8115c,
tree c73c39773f804a4715ac34200770e4743fca205d, again stopped at the first
1280/named bell lookup, with zero completed cases. The retained diagnostic
JSON identifies the actual bootstrap exception: `applyMeResponse is not a
function`. Console errors and failed requests were empty; body/root were empty;
Vite reported ready in 383 ms. Health remained HTTP 200 with @vite/client.
Evidence directory: `C:/Users/ondre/.nessie/testing/admin-audit-20261014/invitation-people/run-hbYweA`.

The real FocusModeProvider calls useSessionMe, whose effect applies the initial
session response immediately. The invitation fixture inherited the sparse
Documents session, which has no applyMeResponse callback. Its correction owns
local `me` state initialized from the outer fixture session and supplies the
stable state setter as applyMeResponse. The real focus/session query remains
mounted. Shared Documents session/modes, production code, selectors, timeouts,
strict action assertions and the accepted-team switch recording are unchanged.

| File | SHA256 |
| --- | --- |
| gate-e47f09d9e-invitation.log | D0A75C6C286C9AA24F50C698434D3FA63AB255677763F83DA6A38CD9914B5521 |
| gate-e47f09d9e-release.json | ABEA09B6315887175C3DAC10997AE665DC2750587E42DE07A6BF3467759F5195 |
| run-hbYweA/1280-named-failure.json | 7D31BF18C620BD3568E52D02EDB6B2A21D2C6541FCF8415E36ECC45BBB8DF6FC |
| run-hbYweA/1280-named-failure.png | CA34CD78D92328321E9349004009DE5172CDA586C5779C5033C2A8508B5D4264 |
| run-hbYweA/health.json | 91E4CE2D9BDCF19CE8601E692E67F1BE091D28749BE5D8E1E69408B5BFC478CA |

The release audit at 14:38:15Z found no owned process/recursive descendant,
5584/5585 listener or gate-window candidate. Runtime was released before the
fixture correction. No retained database/tunnel/UOA state changed; announcements
remain unrun. Existing unit/UI/typecheck passes are retained without repeats.

## Accepted consumer browser proof

The serial headless browser runs at clean/pushed
b7d97a92fe03560d99c7a15cc40b467ed86fc223, tree
ed8802e70c73a5ef779216f4528d25a441df5a2b, all exited 0 on Maxis.
They used fixed API/admin ports 5584/5585, TZ=UTC and a 5120 MiB heap bound.
Each run independently recorded HTTP 200 and @vite/client. The prior 01169
unit/UI/typecheck passes remain the proof for unchanged production sources;
those gates were not repeated for the two browser-harness corrections.

| Journey | Cases passed | Log capture interval (UTC) | Evidence run |
| --- | --- | --- | --- |
| Invitation named/null/refusal at 1280/390 | 6 | 14:40:38.044–14:40:59.787 | invitation-people/run-Bd4vsz |
| Announcement named/null at 1280/390 | 4 | 14:41:10.411–14:41:22.721 | announcement-confirmation-people/run-asjl4H |
| Announcement refusal only at 1280/390 | 2 | 14:41:42.241–14:41:52.969 | announcement-confirmation-people/run-VRYYPX |

Intervals above are raw log creation/last-write timestamps, not per-case
durations. Run directories are under the external
`C:/Users/ondre/.nessie/testing/admin-audit-20261014/` root. All 42 PNGs were
individually inspected: 18 invitation, 10 announcement display and 14 refusal.
At both widths, the actual controls and labels fit; null captions retain
actions, refused reads hide names/Accept/reminders, and successful Retry restores
the names and controls. Own announcement acknowledgment remains available during
status refusal. Earlier failed runs and screenshots remain intact.

Every invitation result retains the same alert ID in mark-read, exact invite
URL and organisation/team body, recorded accepted session target, one address
lookup for inviting-team and navigation to /channels. Every announcement result
retains subject-a/b/c group IDs and exactly one Seen, reminder and acknowledgment
write to the same message ID with empty bodies. Both refusal suites exercise
403 and 503 followed by Retry and canonical-null refresh; strict unexpected
request and page-error assertions passed. No assertion or timeout was relaxed.
These controlled-HTTP consumer journeys do not establish live UOA admission.
The separately accepted backend gate verifies scoped provider fakes and isolated
PostgreSQL consumers; it also makes no live UOA or provider-admission claim.

Raw evidence in the external identity-consumers-delivery directory:

| File | SHA256 |
| --- | --- |
| gate-b7d97a92f-invitation.log | F56129B6A63A50A9C5A1297575DEACBC52AE283F2A9464E5209E5C86A7BA1707 |
| gate-b7d97a92f-announcement.log | BBCB53AA1E4336C390310DDEF6274EC002397887A55F404C8CF6C5A7ABAD9D70 |
| gate-b7d97a92f-announcement-refusal.log | 867F827A14FC6036DD77419FC3A68D5882483888BFE06DC1BEEBBCF83F18C8FC |
| gate-b7d97a92f-release.json | 06C5191DCEE3138341A63791B7FD7E819E74204F2FDED8D92E94F3AA4683FEEF |

The external gate-b7d97a92f-manifest.json records every raw log, health/result
JSON and PNG hash; its SHA256 is
F62EA4435E037CE8DBB53E487C09F98C96C96008EFF5A6973EBE58829E1E1B86.
The explicit all-child release at 14:42:16Z found no owned
command-line root/recursive descendant, no listener on 5584/5585, and no
gate-window runtime candidate. Runtime was released before this evidence-only
documentation update. No backend, previous UI suite, native build, guest
database or UOA operation ran in this allocation; retained tunnels are untouched.
