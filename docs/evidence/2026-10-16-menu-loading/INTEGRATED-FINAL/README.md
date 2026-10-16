# Integrated local verification

Product source: `03c580731c5288139a9912e6b90b38e1f593bfc8` (D merge `0aa6aa545`). Later commits through this checkpoint only add documentation/evidence and correct the Documents browser empty-copy oracle at `e7e182aec`. Host: direct local Minis session; Maxis was reserved by another task. One bounded 5 GiB compiler, Turbo concurrency 1; one headless browser/Vite lane on fixed ports 5944/5945. No latency measurement or production performance claim.

Focused command:

```text
pnpm exec turbo run test:menu-loading test:ui:menu-loading test:ui:documents-menu-loading test:clients-lifecycle --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/schemas --concurrency=1
```

Exit 0: 250 tests passed, zero failures/cancellations/skips; 44/44 tasks, 5 cached, 21m59.335s. API menu 55 and Clients 30; admin menu 120 unit +2 lifecycle UI, Documents 6 UI, Clients 35 unit; schemas Clients 2. DATABASE_URL was exported for the Turbo run and resolves to the isolated menu database. A non-mutating SELECT 1 succeeded; 618 applied migrations, no pending tracked migration. UTC and the synthetic CI encryption ring were supplied. No connection value is retained here. Real database conversation/projection/Clients cases executed; no zero-coverage green run.

The earlier unchanged A/B/C gate at 398f31d19 retains 184 tests and API/admin 40-task type proof in INTEGRATED-STAGED-ABC, including the internal-output 500 versus caller-input 400 regression. This follow-up adds D/shared-schema coverage. Provisional membership-admission tests passing does not accept the unresolved local organisation-wide authority exception.

A Channels browser passed both widths (14 PNGs). B Clients menu/loading/filter/refusal/refresh/detail/Contacts passed both widths (26 PNGs); unchanged original four provider-editor journeys are reused from MENU-B, not claimed rerun here. Corrected C Finder/reader passed both widths (18 PNGs), including successful empty copy. Full C Project Docs passed columns/tree/list create-save, canonical destination/recovery, pending/error/retry/empty and read-only at both widths (28 PNGs).

D full saved-read ALL passed both widths; targeted editor review and final types are still running at this checkpoint. Failed C reader attempt used a stale old-copy oracle, with no page errors/unhandled routes; its corrected rerun is the accepted source. Final release remains blocked pending UOA policy scope, combined proof completion and required CI/workflow.
