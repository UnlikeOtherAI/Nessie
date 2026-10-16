# Interface performance finding ledger

Part of the [implementation plan](../2026-10-16-interface-performance.md).

The orchestrator fills disposition, commit and eval evidence as work lands.
Mandatory findings cannot be closed as deferred. Conditional rows require
the plan's common bounded investigation; a small benefit is sufficient when
the change is simple and introduces no material maintenance burden.

| ID | Finding | Owner | Admission | Disposition and evidence |
| --- | --- | --- | --- | --- |
| F01 | All locales eager in startup | PERF-01 | Implement | First production captures at 74a6dfeec transfer 57.72% less startup JavaScript on desktop/phone; N1 structural proof only, paired latency/final integrated acceptance pending |
| F02 | Ticket/editor eager through shell and chat | PERF-01 | Implement | Lead personally drove all four board/chat desktop/phone edit-save-reopen flows at 74a6dfeec; clean integrated repeat pending |
| F03 | GeoJS blocks unsupported-language startup | PERF-01 | Measure; retain language semantics | Planned |
| F04 | Feed/date derivation repeats on composer updates | PERF-01 | Implement cheap stable derivation | Lead desktop/phone dev check at 4a6c6c59d observed zero date formats during 20 composer inputs and correct edit/reaction; representative paired CPU evaluation pending |
| F05 | Long histories may need row memoization/virtualization | PERF-01 | Profile after F04; avoid broad rewrite without gain | 1,000-row typing remains materially slow; small full-shallow row memo/stable-prop change pushed at 4a6c6c59d, real edit/reaction regressions passed; paired CPU/latency acceptance pending |
| F06 | Snapshot rewrites on unrelated query activity | PERF-06 | Implement dirty projection writes | MENU-D source has concrete dirty projections and 1,000-event tests; independent Astra source review passed that design, execution/adoption pending |
| F07 | Persistent UOA profiles/hierarchy/permissions and scope | PERF-06 | Mandatory authority correction and migration | MENU-D recursive migration/source design reviewed; rollback resurrection fix reported with owner tests. Adoption remains held for corrected dialog/sidebar/directory rendered flows and root independent source/visual acceptance |
| F08 | Threads list then two reads per card | PERF-03 | Implement | Source checkpoint 7f43964e3 pushed; DB, browser and performance acceptance pending |
| F09 | Full thread/DM payloads for global badges | PERF-03 | Implement | Body-free summaries and fresh request-scoped UOA proof implemented; canonical card unread tie rule retained with named old-activity discrepancy regression; DB acceptance pending |
| F10 | Entire followed reply history before activity pagination | PERF-03 | Implement correct bounded/batched strategy | Bounded rich hydration/grant exceptions and independent oracle implemented at 7f43964e3; exact disclosure/DB evidence pending |
| F11 | Overlapping full agent directories with prompts/policies | PERF-02 | Implement | Compact directory plus intent-loaded full configuration integrated from 45cbaa8230; editing, avatar and entitlement acceptance pending |
| F12 | Full news archive repeatedly read by global notification | PERF-02 | Implement | Compact attention and one bounded owning page integrated; per-row body waterfall removed in review, legacy unpaged contract retained for open bundles; acceptance pending |
| F13 | Closed bell polls rows | PERF-02 | Implement | Open-only row read in source review; idle/open/freshness acceptance pending |
| F14 | Product catalogue to per-product manifest waterfall | PERF-02 | Implement compact projection | One compact canonical registry in source review; exact gate/byte acceptance pending |
| F15 | Cold channel directory/detail request race | PERF-02 | Measure; preserve fast direct/integrated links | Assigned with shell tranche; measured disposition pending |
| F16 | Docs listing hydrates per-page full revision bodies | PERF-04 | Implement | Reviewed MENU-C metadata projection integrated at 3ef734d02; exact-caption body-read exception still requires measured rows/bytes, fidelity and maintenance disposition; combined/lead rendered checks pending |
| F17 | Latest documents index/order mismatch | PERF-04 | EXPLAIN and adopt only if worthwhile | Global/project/sparse-access 50,000-page physical-work and temporary-index cost investigator integrated at 5c5f153db; execution and index admission pending |
| F18 | Channel unread and recency history-wide scans | PERF-05 | Implement improved query shape | Indexed recency and disjoint unread tails integrated; scoped real DB tranche passed 69 cases with zero skips at b7a162032. SQL scaling, paired measurements and rendered acceptance pending |
| F19 | Run-derived card/epic authorization query fan-out | PERF-05 | Implement batching | Canonical batch boundary integrated; scoped API/runtime/team-admin tranche passed 69 with zero skips at b7a162032 including collision/search/team cases; scale and rendered acceptance pending |
| F20 | Board task ordering index mismatch | PERF-05 | EXPLAIN competing indexes after query fixes | Deterministic ID ties implemented; competing-index/write-cost evaluation pending, no index admitted |
| F21 | Covered retained screens refresh as active observers | PERF-07 | Implement navigation-aware activity | Planned |
| F22 | Duplicate realtime invalidation across subscribers | PERF-07 | Reproduce; fix only confirmed duplication | Planned |
| F23 | Broad board/task invalidation and event bursts | PERF-07 | Implement scoped/coalesced refresh | Planned |
| F24 | Board snapshots still replace full collections | PERF-07 | Admit bounded delta pilot after measured cost/benefit gate | Planned |
| F25 | SSE expiry floor missing; cursor not collection proof | PERF-07 | Mandatory protocol correctness | Source checkpoint 43c5ee95b prepares cursor validation, scoped reset and bounded LISTEN catch-up; unexecuted and unaccepted. Active-call bootstrap and mixed-version/recovery checks remain required; no collection/delta proof claimed |
| F26 | Docs tree lacks safe metadata snapshot/delta contract | PERF-08 | Extend admitted successful pilot after PERF-04/06/07 | Planned |
| F27 | Messages invalidate all loaded history pages | PERF-08 | Implement targeted memory updates | Planned |
| F28 | Further namespace/support-library splitting | PERF-01 | Measure remaining bundle; preserve early diagnostics | Planned |
| F29 | Remaining polling cadence | PERF-02/07 | Measure after projections/events; preserve recovery | Planned |
| F30 | Workflow selectors truncate at 100; Designer can duplicate an existing installation | PERF-09 | Mandatory complete lookup and bounded selector correction | Complete source 02f6517ea integrated at 93b03a35d; all real/runtime/rendered evals pending |
| F31 | Saved Replies drains all spaces before showing options | PERF-09/04 | Implement incremental selection; preserve all entitled options | Bounded page/composer/save-as-reply selector and canonical teamOwnedOnly server/provider intersection integrated; focused five-package gate prepared; signed membership-removal proof waits accepted central admission fix |
| F32 | Task-set disclosure filtering makes positional labels/empty states misleading | PERF-09 | Mandatory truthful continuation and page-local presentation | Source preserves server reverse URLs and separates page-local labels from traversal; runtime/navigation acceptance pending |
| F33 | Filtered task-set item total reports unfiltered set size | PERF-09 | Mandatory matching total or explicit omission | Source omits inaccurate filtered total; matching-set traversal proof pending |
| F34 | Intentional whole-set drains lack continuation validation | PERF-09 | Implement small validator for named concrete consumers | Concrete shared validator and guarded consumers in source checkpoint; incomplete-inventory and empty-continuation evals pending |
| F35 | Contacts hides offset paging behind opaque tokens | PERF-09 | Measure depth/mutation behavior; migrate only if justified | Planned |
| F36 | Other cursor formats and provider envelopes differ | PERF-09 | Retain intentional protocols/adapters; no generic rewrite | Planned decision |
| F37 | Equivalent filter objects may create different serialized query keys | PERF-09 | Reproduce duplicate work; canonicalize only if cheap and useful | Planned |
| F38 | Abandoned GET/page reads cannot pass an AbortSignal | PERF-07 | Measure; add small transport plumbing only if useful | Planned |
| F39 | Channel Automations reads a run-history page per visible installation for one status/time | PERF-09 | Reproduce; adopt small entitled latest-run projection if coherent | Source 6ca1678bd integrated at 6690d50df adds displayed-ID latest status/time projection and fixes deep Open doorways. Root review requires narrowing new summary invalidation away from unrelated active histories; runtime counts, SQL, authority and rendered acceptance pending |
| F40 | LISTEN recovery can replay stored channel previews past the live delivery gate | PERF-07 | Mandatory canonical authorization correction | Canonical whole-delivery gate reuse and one nullable original-routing column admitted; no payload metadata or legacy backfill. Implementation, revocation/pending/executor, migration/rolling, essential-call recovery and cost checks pending |
