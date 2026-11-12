# Dashboard source attachment access

A dashboard grant releases dashboard results. It never grants a raw download of
an imported source file or retained dataset. The generic attachment reader uses
`assertDashboardSourceReadable`, the same source check used by source readers,
after admitting the original actor and selected-team membership. HTTP sources
require their owner or an active source grant. Static files retain their source
basis. Archive, expiry and revocation do not turn a retained file back into a
pending upload that its uploader can read.

The source grant helpers match the public-web sanitation candidate. Keep one
implementation when composing that candidate; it also supplies source-grant
management and the original source authority checks for dashboard reads.

## Verification on Maxis

Export an isolated, migrated `DATABASE_URL`, `TZ=UTC` and the normal test
encryption ring, then run:

```powershell
pnpm exec turbo run test:dashboard-authority --filter=@nessie/dashboard --concurrency=1
```

The new database regression covers an explicit dashboard viewer without source
access, source ownership, independent source grants and expiry/revocation,
original and normalized static bytes, selected-team removal/recovery, archival,
and uploader fallback. Its UOA case has no copied organisation or team
memberships and rejects missing, serialized and revoked original authority.
Run scoped dashboard/API/web lint, typecheck and builds with their prerequisites.

Use the existing project dashboard and attachment download interfaces with
synthetic data. An authorised source reader must still download the original
file; a dashboard-only viewer must receive no source bytes through the generic
attachment URL. Repeat after revoking the source grant and changing teams.
Inspect `/docs/dashboards`' sharing paragraph at desktop and phone widths, under
English and another language's header. The guide paragraph is the only visible
change here; reserve matching base/final evidence within the final PR budget.

## Candidate limits

This candidate was prepared on Minis. The PostgreSQL, package and browser
checks above have not run. The result/source separation candidate now projects widget output and captures
original static authority. Its implementation, legacy inventory holds and exact
Maxis checks are in [result separation](dashboard-result-separation.md). These
changes have not established a passing runtime or browser result. No native source or build inputs change in this focused diff.
