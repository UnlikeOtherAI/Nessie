# Selected-team rendered recovery proof

Accepted run source: `6ef79cc9eab68fe98b70eb759f65b151f3834099`. Production startup repair:
`878e8dedafaa747978f3fdd5abaa70a2adb72029`; strict admission and recovery contract is inherited from
`68225fc19785a635ce8970951fe7913d7b97a718`. These 50 original PNGs are the
current accepted inventory; all are from one default ALL run at the same source.
`browser-results.json` records `phase: all`, `complete: true`, **14/14 passing**
scenarios (seven at each width), empty unexpected-route/caught-error arrays and
actual auth request receipts. Original screenshot bytes are hashed in `manifest.json`.

## Command and environment

Local Windows Minis, headless Chromium, actual Vite source and real product UI:
`pnpm --filter @nessie/admin test:e2e:selected-team-recovery`.
`NESSIE_API_PORT=5924`, `NESSIE_ADMIN_PORT=5925`,
`NODE_OPTIONS=--max-old-space-size=5120`, `SELECTED_TEAM_RECOVERY_PHASE=all`,
`SELECTED_TEAM_RECOVERY_EVIDENCE_DIR` set to this absolute evidence directory,
and `NAV_E2E_SERVER_LOGS=1`. CSS viewports are 1280×800 and 390×844.
The runner verifies a fresh strict-port Vite server through real HTTP readiness
and the actual browser document's `/@vite/client` script. No API server runs on
5924: all mounted API responses are controlled synthetic HTTP contracts.

## Assertions and results

- A valid selected B remains B across ordinary persisted-pageshow restoration,
  with no refresh and the same generation. The directory's actual safe B read
  is persisted before testing revocation; nothing manually seeds a snapshot.
- Typed Me 401 and generic expired Me 401 trigger the actual restoration path.
  In-document resume and fresh reload both remove B UI and saved product reads
  before the canonical refresh is released. The renewable bearer remains then.
- An old B paged read is admitted inside the fixture handler before denial,
  held, then delivered as HTTP 200 after retirement. All eight relevant cases
  recorded HTTP 200, not a later 403. Immediately after that receipt, while A
  proof is still held, B UI/disk remain absent and A content remains absent.
- Source A 503 preserves the simulated rotated HttpOnly source cookie and the
  renewable bearer, without reviving B or admitting A. A later existing
  browser-resume restoration succeeds. Definitive source A 401 clears the
  bearer and displays the existing sign-in surface without product content.
  That frame does not prove external SSO availability or settled sign-in options.
- Successful canonical proof applies the normal A SessionPayload, followed by
  separately held A product reads. Only releasing those reads displays A rows.
  Each attempted renewal makes exactly one refresh; the 503 recovery case makes
  two total (failed attempt plus later successful attempt). Resource
  403/UOA_SELECTED_TEAM_REQUIRED follows the same one-renewal path; new A
  product reads belong to the newly admitted context.
- Existing team list/profile/create/picker doorways exclude the local-only
  supplemental team and automatic-membership claims for UOA-bound teams. The
  real picker POST contains the verified external organisation/team target;
  no local switch-context call occurs. The existing Manage people link remains.
- Every capture waits for applicable canonical navigation settling and finite
  animations, and rejects horizontal page overflow. No manual auth/content
  activation, generation grant, snapshot purge or private React state is used.

Me request counts per width are resume 4, startup 5, unavailable 5, forbidden 4,
resource 3, generic401 4 and doorways 9; detailed method/path/team receipts are
retained in the result JSON. Source-scoped TS/TSX/MJS product checks belong to
the implementation owner. This worker's new MJS ESLint and diff checks passed
through `6ef79cc9eab68fe98b70eb759f65b151f3834099`; no compiler was started for this evaluation.

## Inputs, diagnostics and limits

The initial worktree had stale generated schema/client-core outputs. Existing
verified dist artifacts were copied read-only from the integration worktree
into this worker's own dist after exact package tree and lock matching. Every
copied file was SHA256-compared; the two copy manifests under
`../rendered-attempts/` retain provenance (831 schema and 39 client-core files).
Schemas tree `b33dc28abe406eb9ff70d9b2a834d953e2e75c9e`, client-core tree
`6afea7c88d359af25f81db7b247a010910690209`, lock blob
`06948498da73adac973873c99279955b85619d81` remained unchanged for the final run.

`../rendered-attempts/` is diagnostic only: startup import failure, incorrect
old local preference echo, real startup disk-retirement failure before 878,
missing explicit mounted sign-in/owner-shell contracts and rail-label mismatch.
Earlier partial runs are not accepted ALL results. Their late HTTP 403 receipts
are not claimed as successful-old-read proof. `../doorway-preflight/` is separate
supporting proof at 3bd (two scenarios), excluded from these 50 accepted images.

Synthetic HTTP does not establish real UOA authorization, signing, refresh-cookie
rotation or production latency; API/unit/PostgreSQL verification owns those
boundaries. The structural fixture JWT is only a deletion-scope hint; actual
provider HTTP results admit content. The deliberately short cursor fixture may
show Page 2 of 1; this is not a product pagination evaluation. Expected 401/403/
404/503 resource errors and unload heartbeat proxy ECONNREFUSED appear in logs;
empty caught-React/unknown-route arrays do not mean zero console errors.

The runner exited 0 and its finally block closed Chromium and stopped Vite.
The shutdown receipt confirms no listener on 5924/5925. No foreign process was
killed. No native build, production admin build, new UI or broad identity
migration was part of this work. No worker PR is created.
