# Saved CRM record watch verification

The eye in each DeepCRM record header opens the shared watch dialog. Run
`DATABASE_URL=… pnpm exec turbo run test:crm-record-watch --filter=@nessie/api --concurrency=2`
against an isolated migrated PostgreSQL database. This covers record/schema admission,
optimistic revisions, outage-safe pausing, resume cursors, mutation-group deduplication,
message/push outbox atomicity, transient recovery, configuration races, structural
filters and revoked-source notices. Re-run `test:crm-journal` for the shared anchor read.

Run `pnpm --filter @nessie/admin test:e2e:crm-record-watch` headless on this
worktree’s exclusive dev ports. It clicks the real person/business headers at
1280×900 and 390×900, saves/reloads watches, chooses custom criteria and an agent,
retries a failed save, reloads conflicting settings, pauses/resumes and recovers
from failed settings reads. Set `CRM_WATCH_SHOTS_DIR` outside the checkout for
evidence; `CRM_WATCH_BEFORE=1` captures the matching base headers. This suite is
local-only and must never be added to CI.
