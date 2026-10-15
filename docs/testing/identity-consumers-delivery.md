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
