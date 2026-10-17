# Clients People integration proof

This reruns Clients loading and the lifecycle editor after integrating main's
People navigation with the menu-loading work. People owns the contact lifecycle
links and uses `view=people`; record lists remain separate product concepts.

The failed dd82 attempt reached desktop loading, count-independent menu labels,
retained Inbox refresh and stage refusal, then the People page hit an unbound
`tComms` translation function. `failed-dd82/` preserves its log and error-screen
capture. Integration commit `f3004aaea2` restores the existing translation hook;
its cherry-pick is `4434d3f695`. The final complete rerun uses that corrected
product with the strict harness checkpoint `73dadb4448`.

The installed dependencies were refreshed with frozen offline pnpm install,
without lifecycle scripts or a compiler. The first cold warm-up overlapped this
refresh; that failed attempt is retained and does not count as accepted proof.
The final run starts a fresh browser and Vite process after the refresh.

`dd82-browser-dependencies.json` records the integration owner's normal
prerequisite builds: schema and client-core source trees and every artifact
hash. This worktree matched both source trees and the lock SHA256, copied only
its own dist files, and verified every copied hash. No compiler ran in this
worktree. The integration owner separately owns unit gates and typechecks.

Both suites run serially with headless Chromium on this worktree's fixed
API/admin ports 5884/5885. API responses are HTTP fixtures; no API process or
live CRM is used. The actual Vite application runs, verified HTTP 200 with
`@vite/client`. Every scenario asserts zero unknown fixture/shell requests,
zero page errors and zero React console errors. Only the exact browser messages
for intentionally refused 401/403/404/503 responses are accepted; no endpoint
wildcard fills unknown responses. Manifests list every final capture and hash.

Coverage includes desktop/phone pending labels before counts, persisted folds,
People lifecycle labels, stage filters, retained rows and visible refresh
notices above long lists, refresh retry, provider unavailable state, access
refusal without Retry, cold error/recovery, conversation detail, and the
DeepCRM/HubSpot lifecycle editor at both widths. No live provider, production
latency, native build or unrelated full-workspace build is claimed.

Two later harness attempts are retained as diagnostics: the long-list wrapper
tried to transform an error body without `data`, and the next attempt reached
People but its synthetic CRM record rows still carried the contact-only `id`
field. The actual strict schema rejected those rows. The final harness keeps
record and conversation variants distinct, leaves legitimate empty secondary
lists unchanged, forwards error bodies unchanged, and logs unknown requests.
A small browser preflight then passed People with 19 schema-valid rows at both
widths (zero unknown requests and zero browser/React errors) before the complete
final commands. These fixture failures do not establish a product defect.

Server logs include refused unload-heartbeat proxy requests on the intentionally
unused fixture API port. They are retained. They are separate from the strict
browser/React and unknown-request assertions; no such errors are cleared for
acceptance.

Commands: `pnpm --filter @nessie/admin test:e2e:clients-loading` with
`CLIENTS_PEOPLE_PREFLIGHT=1` selects the small People doorway check; unset it for
the complete loading suite. Then run
`pnpm --filter @nessie/admin test:e2e:clients-lifecycle` serially. The checked-in
harness assertions fail on unknown transport, caught React errors, lost rows,
wrong stage navigation, overflow, hidden refresh notices, or failed editor
persistence. `manifest.json` records the exact final source SHA and counts;
logs retain the terminal pass lines rather than inferring success from pictures.

Final result: both complete loading viewports and all four provider/editor
journeys passed at `bf1db1baa49118ddc65f2c2210fcccd87ae8f194`, with zero failed
scenarios, zero unknown requests and zero browser/React errors. The two small
People doorway preflights also passed. All 48 accepted captures are retained;
the two failed-attempt screenshots are separate diagnostics. The final settled
editor for each provider/width, both People doorway screens, both refusal
screens and both retained People refresh notices were personally inspected.
No compiler or unit suite was run by this browser worker; those gates belong to
the integration owner and are reported separately.
