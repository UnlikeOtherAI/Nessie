# Weekly consent from a signed UOA subject

All 52 synthetic owners authorized a weekly count from their own personal calendar. The first fire committed 52 posts. Fifty owners ended their Nessie sessions. The next fire committed another 52 posts against the original grants. Those 50 owners signed in again and withdrew consent. The third fire skipped their tasks and posted for the two owners who still consented. Repeating that fire produced zero calendar reads or posts.

| Scheduled fire at 09:00 Europe/London | Calendar count queries | Committed posts | Skipped deliveries |
| --- | ---: | ---: | ---: |
| October 27, 2027 | 52 | 52 | 0 |
| November 3, after session end | 52 | 52 | 0 |
| November 10, after withdrawal | 2 | 2 | 50 |
| November 10, repeated | 0 | 0 | 0 new |

The test authority exchanged a one-time code for each sign-in. It verified Nessie’s signed subject assertions, selected external organization and team, token version and original assurance reference. It acknowledged each requested refresh-family revocation and kept the synthetic owners enrolled and their original assurance active. A live provider’s assurance policy and browser sign-in remain outside this result. The test advanced the scheduler clock to the scheduled occurrences within one run.

The signed API received 406 in-process Fastify requests. The ordinary login route issued the sessions, and the global auth hook admitted the grant and withdrawal requests. Each logout returned 204 and the ended session’s next grant review returned 401. Each withdrawal used a fresh sign-in for the same subject. The fixture seeded the pre-existing schedules, protected rooms and calendars. The product route wrote every grant and withdrawal.

PostgreSQL held one original grant per task with the exact UOA subject, local owner, organization, selected team, trigger and launch revision, calendar, operation, cron, timezone, channel and thread. Each scheduled publication used the original sign-in’s assurance. Each completed delivery linked to the original grant and a committed count of 1 in the expected thread. All original message IDs and commit timestamps survived the repeat. The 52 threads contained zero agent runs.

## Revision and reproduction

The product revision was `81872edbc4994243c5cccfaefeb8136bc37f6cdb`. The [frozen plan](../../../api/test/fixtures/weekly-stable-subject-plan.md) was committed at `71a94796509abc82a179a5966696f9f4e582696c` before execution. The tested fixture revision was `fc0087607063ec7afb3143b032c35e37ff8530fb`. Run `node api/test/fixtures/run-weekly-publication.mjs --stable-subject-only` from the repository root.

Builderella timed out before assigning a job ID. Minis ran the guarded test entry directly on WSL with Node 24.23.0 and disposable loopback PostgreSQL 16.16 after applying all 17 product migrations. It reused read-only locked dependencies and product builds of the worker, schemas, team-admin and db from the exact product revision. The fallback process used two CPUs and a 3 GiB memory limit. PostgreSQL had one CPU and 512 MiB. The API pool limit was 10, the scheduler client limit was 6, and the independent read-only commit observer used one connection. Four owner drivers and four overlapping Fastify requests were observed at peak. The batch test invocation took 99.15 seconds. Both the loopback guard and the batch passed with zero skips.

The [raw evidence archive](weekly-stable-subject-fc008760.tar.gz) contains each owner’s signed request IDs and statuses, grant and withdrawal commits, delivery outcomes and publication commit timestamps. SHA-256 digests refer to the exact uncompressed bytes unless the row names the archive.

| File | SHA-256 |
| --- | --- |
| Frozen plan | `e114496ad12ecc50a6443d5b152772396869c34036245712c4d8b66b177f60d0` |
| batch.tap | `2cfb74520a393473f355a3fec1ce7d4d5282bdbcc429de93b1bad1442afc901b` |
| guard.tap | `856ed9220feb42f3c813857e6e693b1c8e99fa6e60d2ae8379f91c36a17a6c40` |
| migrate.log | `b37e3debb6c0b50c78607b4796881933903e52af3e61c4f458489fdb8b1efe8a` |
| Evidence archive | `c4e5c21d3e55ccc1e28519fd3fcf397db5d8def7493ac8016df635d0c9bccfd6` |
