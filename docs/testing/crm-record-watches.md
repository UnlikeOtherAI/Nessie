# Saved CRM record watch verification

The eye in each DeepCRM record header opens the shared watch dialog. Run
`DATABASE_URL=… pnpm exec turbo run test:crm-record-watch --filter=@nessie/api --concurrency=2`
against an isolated migrated PostgreSQL database. This covers record/schema admission,
optimistic revisions, outage-safe pausing, resume cursors, mutation-group deduplication,
message/push outbox atomicity, transient recovery, configuration races, structural
filters and revoked-source notices. Re-run `test:crm-journal` for the shared anchor read.

The worker database case also advances the judgement clock beyond a 60-second
receipt, across two mutation groups. It checks one judgement per group, refresh
from the original saved source, expiry during lock acquisition, revoked refresh
and unavailable refresh with a future retry. A fresh receipt must be consumed
by the real persistence transaction before any matching message is written.

Run `pnpm --filter @nessie/admin test:e2e:crm-record-watch` headless on this
worktree’s exclusive dev ports. It clicks the real person/business headers at
1280×900 and 390×900, saves/reloads watches, chooses custom criteria and an agent,
retries a failed save, reloads conflicting settings and changed record/schema
metadata before retrying Save, pauses/resumes and recovers
from failed settings reads. Set `CRM_WATCH_SHOTS_DIR` outside the checkout for
evidence; `CRM_WATCH_BEFORE=1` captures the matching base headers. This suite is
local-only and must never be added to CI.

The shared recipient picker has a single-recipient mode for the watch field;
other compose/address-bar uses keep their existing layout and selection behaviour.
Conflict recovery disables Save and offers Reload latest settings, explicitly
warning that this replaces draft edits. Paused and stopped watches retain the eye
with a visible state label. Errors handled in the dialog claim their mutation error
so the global toast does not repeat it. New watches, resumes and saves start from
now; both paused and stopped gaps are skipped. Model-based criteria disclose team
credit use. The journey includes significant/custom-empty states, unobscured
paused/stopped headers and a 390×660 recovery check.
The short-phone checks assert that Save/Reload is visible immediately after a
failure. Both Save and Pause are disabled during a settings conflict. A team
without an eligible agent has an explicit Message me recovery path.
Cold-load outage checks open both person and business URLs without a native
catalog or record response, reach the same eye/dialog, pause without native
metadata, reload the paused preference and retry the record before resuming.
The loading case holds native reads open, shows a loading notice without Retry,
and pauses through the independent preferences API before releasing those reads.

`pnpm --filter @nessie/admin test:e2e:crm-watch-recovery` clicks a saved custom watch
on desktop and phone, renders its temporary-check notice, and keeps the dialog open
until its ordinary polling recovers. It asserts that criteria, revision and write
count stay unchanged: recovery needs no Save or new watch. `CRM_WATCH_BEFORE=1`
captures the matching base notice. The database watch gate runs the real locked
sweep through 429, 503 and transport failures, then delivers the pending group
exactly once. Evidence failures, credit/access refusals and unknown paid outcomes
remain stopped with one notice and no further model attempt.

Native schema events have no record snapshot. The sweep regression verifies a current
authorized display-name read for personal notices, retry without cursor loss when
that read fails, Markdown escaping, and no extra read on a quiet sweep or agent target.
Schema-before-delete/merge cases retain both pending groups, while changed visibility
between the live read and delivery must pass fresh native feed admission.
The paginated schema-before-erase case advances both pages without recovering an
erased name. The tool-boundary regression checks NOT_FOUND/ERASED, denied/malformed
answers, and explicit `redirected_from` proof for merge survivors.
