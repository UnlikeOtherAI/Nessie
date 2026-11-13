# Codex MVP qualification

## 12 November 2026

On Maxis/Windows 11, an isolated PostgreSQL 17 database, the actual Nessie
API/worker, Vite admin, paired Computer and installed, signed-in Codex
`0.167.0-alpha.3.2` exercised both supported entry points. No provider response
was mocked. The Computer candidate used the tree now committed as `b56c1308ccfa`;
the first successful browser journey used server tree `70313cb11244`.
A fresh session on integrated server tree `88955d7ff162` also opened without
the first-inventory race and passed follow-up, interrupt, recovery and Close.
The fixture checks also passed New session and its recovery paths at 1280 and
390 pixels, including the current main branch’s empty-Computer setup doorway.

- The Personal Assistant used its explicitly selected local Codex host and
  funding binding. Sending a prompt through its chat returned exactly
  `NESSIE_CHAT_OK`; persisted inference attempts completed with first-frame and
  terminal timestamps and no failure.
- Dev → Computer → New session created a Codex session in the reviewed
  `verification` folder. Its first reply was `NESSIE_SESSION_OK`, and a
  follow-up recalled the supplied word `marigold`. Interrupting a long reply
  then sending a new prompt produced `NESSIE_RECOVERED`. Close returned to Dev;
  the Computer recorded the session closed with no agent process retained.
- That original session initially remained invisible because one unrelated
  native session title exceeded the wire limit after path redaction. Bounding
  projected titles recovered the same session without changing its state.
- The real Windows native helper completed the signed launch-consumption
  handshake after pipe reads were made demand-driven. Speculative reads on a
  duplicated synchronous handle had prevented the consume challenge write.

The final scoped server lint/typecheck/build batch passed 138 tasks, and
translation validation passed. The final 50-task database/contract batch passed
663 tests with no skips,
including startup, replay, native effect transport, private assignments, owner
confirmation and declaration boundaries. Markdown structure, migration immutability and
release-note gates passed on dictator. A later CI preparation race was fixed by
ordering T3 source typecheck after its build in both Turbo graphs. A cold source
archive check at public tree `115312f` passed all four tasks with concurrency two;
the runtime code exercised above is unchanged by that build-only correction.

The direct installed-Codex driver check also passed four turns, context resume,
early interrupt, recovery and close. Windows native tests passed 79 unit and
five process cases; macOS native tests passed 76. The public full suite earlier
passed 1,691 cases with 46 platform skips; affected lint/typecheck/build and
focused projection/session checks were rerun after changes. Server authority,
assignment and confirmation suites use the migrated database, including the
future-owner migration; they do not adopt legacy session history.

Evidence is retained outside the worktree under
`C:\Users\ondre\.local\state\nessie-verification\pr1670-20261112`.
The browser checks used source/debug candidates, not a signed installed Nessie
Computer release. Protected T3 activation, Claude, history/fork and production
rollout are outside this proof. Screenshots were waived for this MVP.

## 13 November 2026 — build and integration checks

The CI API heap failure reproduced on Maxis with Node 22.23.5 and the unchanged
5 GiB heap cap. Moving the typed T3 transport into `@nessie/t3-session-gateway`
gave it a separate compilation boundary while retaining the API's Fastify
routes and credential/broker composition. Cold builds with incremental
compilation disabled passed: TypeScript reported 2,096,492 KiB for the gateway
and 4,804,149 KiB for the API. This is compiler evidence on Windows; the Linux
production image still requires its own CI pass.

The scoped lint/typecheck/build run passed all 141 tasks on Maxis, with 121
unchanged tasks restored from cache. It included the API, admin, Computer
management and extracted gateway dependency graphs, with each compiler still
limited to 5 GiB.

A production-style admin build included the Sentry SDK and debug metadata,
the production API URL and a synthetic public ingestion URL. It passed the
unchanged budgets: the entry was 4,131,871 raw / 1,253,753 gzip bytes, and the
initial load was 4,791,326 raw / 1,458,264 gzip bytes. The Computer run dialog
loads on opening instead of contributing to startup. Sentry source-map upload
was not exercised locally.

The full Computer-management run passed 438 of 440 cases. Its two remaining
fixtures were corrected to index generated session IDs consistently and to
place signed closure evidence beyond the heartbeat clock-skew margin. All 44
cases in the affected close/withdrawal gate then passed, including both failed
cases; no tests were skipped. The scoped fixture lint also passed. These runs
used the isolated PostgreSQL 17 instance with pgvector on Maxis.

The API's 698 declaration-boundary checks and 23 HTTP/WebSocket transport
checks passed without skips. A fresh Vite server on Maxis served the final
launcher implementation at 1280 and 390 pixels: the dialog module loaded only
after pressing Run on a computer, the unavailable-computer state rendered,
Escape closed it, reopening worked, and the draft survived both closes.
The browser reported no page errors or unexpected fixture requests. This
check used the real composer with fixture API responses and captured no images.

## 13 November 2026: package CI corrections

The package failures on `ebc8a98` had six causes: two stale schema fixtures,
missing explicit-grant expectations for Personal Assistant tools, an oversized
Computers category, a standing-policy test without its author context, and an
archive omitted by a cached source build. The fixes keep current source
validation, authorization and the category-size ceiling intact.

On Maxis, the public source package passed lint, build and typecheck. Removing
its source archive before rerunning through Turbo produced a build cache hit,
recreated the archive with its locked SHA-256, and passed all 60 package tests
without skips. The verified public tree is `cc9345fcde5737f0cf2b86884caa6fde38d510fe`,
committed as `573127e1758d36709b41e8b2c56d614618350907`.

The real local API and Vite admin served Agent → Advanced → Access at 1280 and
390 pixels. Coding sessions was a separate, initially closed group. Granting
Read coding sessions persisted after reload while Direct coding sessions stayed
off. Revoking the grant persisted too; a simulated 403 save kept it off in the
UI after reloading. Neither viewport had page errors or
horizontal overflow. The run used this task's isolated local database, created
no provider request, captured no images and retired its fixture agent through
the normal deletion route. This is local Access verification, not production
or installed-native acceptance.

The private package gates passed all 816 schema tests, 51 runtime/catalog tests
and 39 standing-policy tests against PostgreSQL, with no skips. All 90 scoped
lint/typecheck/build tasks passed, along with app translation validation, fixture
lint and the release-note gate. The website build rendered 2,214 pages across
41 languages. The final source snapshot was `ee1dc0a5b61c307c5bf640bf327d0874ef3243f4`;
the delivery commit adds this qualification record to that tested source.

The final Sentry-instrumented admin build passed on Node 22.23.5 with the
existing `--max-old-space-size=5120` limit. Its initial load was 4,792,008 raw /
1,458,416 gzip bytes, under the unchanged 4,800,000 / 1,460,000 limits. Source-map
upload was not exercised. Logs, scripts, browser results and source bundles
are retained outside the worktree in Maxis’s `nessie-verification/pr1670-20261112/package-corrections`
state directory.

## 13 November 2026: API and worker CI fixtures

The nine API failures and two worker failures on `ebc8a98` came from outdated
test setup. The shared successful roster contained a malformed UOA subject;
the expiry case rewrote an immutable continuation deadline; and the worker
fixtures omitted admitted actor context and accepted local pairing provenance.
The real bridge also requires the pairing metadata to match its persisted
record, so its fixture now uses the normal immutable pairing-source writer.
Production authorization is unchanged. Refusal cases cover malformed subjects,
permissions attached to a malformed roster, absent actors and absent pairing
provenance. The expiry case requires the specific expiry error after advancing
the mocked clock, then restores the clock.

On Maxis, `test:sso-route-contracts` passed all 78 API cases without skips on
`3a20bd77543e2a3de6e210384a88fcae4fb59661`. The gate now includes every route suite
using the shared roster fixture. `@nessie/worker`'s `test:executor-sessions`
passed all 34 cases without skips on `c3d2a390e346476c374e17043fb17307791b6746`;
the only change between those snapshots was the worker fixture's persisted
pairing setup. Both runs used Turbo prerequisites and the isolated PostgreSQL 17
database with pgvector. Fixture lint, translations and release-note checks passed.
The bridge lifecycle uses the scripted coding agent, not a live provider account.

The integrated source includes private main `cd6cadec19d93fea5a460a0290f80256b2627d0c`.
The Computer pin is merged public commit `56d576c0b52c778a92ac91a0873bf44196e5adf5`,
which contains both #31 and #45 and has the same source tree as the previously
qualified `573127e1758d36709b41e8b2c56d614618350907`. The pin also contains private
main's earlier Computer revision; resolving the gitlink conflict drops no changes.
Logs, scripts and source bundles remain outside the worktree under Maxis's
`nessie-verification/pr1670-20261112/api-worker-fixtures-integrated` and
`api-worker-fixtures-final` state directories.

The merged admin lint/typecheck run passed all 50 tasks on Maxis, with 39
unchanged prerequisites restored from cache.
The Sentry-instrumented production-style bundle also passed on Node 22.23.5
with the unchanged 5 GiB heap cap: 4,100,475 raw / 1,244,618 gzip entry bytes
and 4,760,002 raw / 1,449,147 gzip initial bytes. The limits remain 4,200,000 /
1,280,000 for the entry and 4,800,000 / 1,460,000 for the initial load. No
source-map upload was performed. The delivery commit adds this record to the
tested source; it makes no further runtime changes.

## 13 November 2026: Computer HTTP fixture contracts

The remaining five API shard failures on `ebc8a98` were stale fixture assumptions.
Close now expects the generic not-found response for an unknown session or a
mismatched owner key. A conflicting snapshot changes the reported owner, while
the indexed original owner stays immutable. The conversation fixture admits
both people to the selected team, then verifies that withdrawing the reader's
membership blocks viewing despite a retained share. Pairing supplies the selected
team and verifies that a teamless claim cannot create a Computer. Review-card
expiry advances the clock between the two real transaction reads and verifies
that neither stored deadline changed. Production authorization is unchanged.

The focused `@nessie/api` `test:executor-route-contracts` Turbo gate passed all
21 cases without skips on Maxis against isolated PostgreSQL 17 with pgvector.
Its source snapshot is `80120f8c1a15918afd4ac4d53e469acf6fdd95ea`; the delivery
commit adds this record. All 44 prerequisite/test tasks passed, with 42 restored
from cache. Lint passed for all four route suites and the extracted database
fixture. The fixture extraction preserves every setup and cleanup statement.

The earlier broad Windows session gate passed 143 of 166 cases. One Close
expectation was corrected and passed in the focused run. The other 22 failures
were native effect-transport fixtures started through plain Node without the
required adjacent Windows ACL helper; that broad gate is not claimed as passed.
No native app was rebuilt for this fixture-only correction. The HTTP tests use
real routes and database transactions; no new browser, installed-native or
production acceptance is claimed. Logs, scripts and source bundles are retained
outside the worktree under Maxis's
`nessie-verification/pr1670-20261112/api-session-fixtures` and
`api-session-fixtures-final` directories.

## 13 November 2026: worker unit contracts

The worker-unit leg on `ebc8a98` reported twelve failures. Its T3 test imported
an undeclared package directly; it now uses the same identifier schema through
the worker's declared schemas dependency. Coding-tool fixtures now supply the
actor and explicit unbound-local owner, team, membership and generation records
consumed by the real owner-receipt implementation. Negative cases retain refusal
for missing actors, revoked membership, mismatched generations, other people,
shared machines and absent reviewed facts. No authority receipt is fabricated.

The receipt key-ring test accepts the current route arguments and supplies the
binding projection for its ordinary file-list result. It still rejects the
authentication signing secret as a decryption key. Clients schema assertions
cover the Clients category; retained-source tools keep their separate canonical
schemas. Live-requester and PA tests now require the protected per-agent grant
in addition to a person's live turn. Runtime authorization is unchanged.

On Maxis, `test:worker-tool-contracts` passed all 49 cases without skips on
`bae661a978ee6621e24c8afb87826141149f9a28`. All 113 scoped lint, typecheck,
build and test tasks passed, with 108 cache hits and the existing 5 GiB heap cap.
Fixture lint passed too. These are unit contracts, not new browser, native or
provider acceptance. The aggregate CI `Test` job had no separate defect: it
reported the failed test legs and remains dependent on fresh green results.
The delivery commit adds this record to the tested source. Logs, scripts and
source bundles remain outside the worktree under Maxis's
`nessie-verification/pr1670-20261112/worker-tool-fixtures` and
`worker-tool-fixtures-final` directories.

## 13 November 2026: callable discovery coverage

The worker-unit leg on `85276d6` passed 2,989 cases and failed two category
coverage assertions. They compared the callable discovery fixture with the
whole Access vocabulary, which now includes coding-session permission entries.
Both banks now require every callable builtin category and every actual
synthetic catalog group. A regression checks that coding-session permission
entries cannot load as tools without the granted dynamic adapters. The frozen
case banks, prompts, catalog and production authorization are unchanged.

The focused harness initially exceeded the 5 GiB compiler cap because its
configuration followed dependency source instead of built declarations. Its
separate `tsconfig.typecheck.json` now inherits the existing worker declaration
map. The boundary regression resolves that harness's dependencies and checks
that its ordinary runtime configuration still imports implementations.

On Maxis, snapshot `6e9726a3cfdc8315039ecfa53836ae5654caa059` passed all 89
worker and 51 runtime `test:tool-groups` cases without skips. All 114 scoped
lint, typecheck, build and test tasks passed, with 108 cache hits. The declaration
gate passed 821 tests without skips and all 44 tasks, with 42 cache hits.
Fixture lint passed. A cold Node 22.23.5 harness compile passed with the same
5 GiB cap and reported 3,541,168 KiB of memory used. The supported evaluation CLI
plan was exercised by the focused gate without inference or real tool effects.
No new browser, installed-native, provider or production acceptance is claimed.

The delivery commit adds this record to the tested source. Logs, scripts,
compiler diagnostics and source bundles remain outside the worktree under
Maxis's `nessie-verification/pr1670-20261112/worker-catalog-coverage` and
`worker-catalog-coverage-final` directories.
