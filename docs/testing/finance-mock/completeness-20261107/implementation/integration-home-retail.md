# Home and Retail integration checkpoint

The full `t3/finance-home-retail-completeness` branch, through
`0d664d80db0d086730262607e871c15084499dcf`, is integrated in merge
`d312cb43b4`. Its typed home/Retail state, report consumers, scoped recovery,
original-file handling and fixture hooks are retained alongside collection
filters, reports, compact tasks and shared-control metadata.

Conflict resolution preserved every reducer and record domain. Home recovery
runs before the final report refresh. Presentation applies collection and tag
adapters before the home/Retail-specific projection. Seven locale catalogs
were combined with a strict three-way semantic union, retaining existing
collections/report/validation entries and the new home entries.

FinancePage keeps the persistent task-presentation owner rather than restoring
the old screen-key remount. The shared address/origin now carries Retail account
and receipt IDs alongside receipt/report source identity and pagination. Those
IDs are validated, retained in the background key and encoded in dismissal
addresses. Origin tests cover both their retention and rejection of nonstrings.
The retired-team field fence and blocking attachment viewer remain effective.

The combined focused Turbo suite passes **188 unit cases**, zero failures or
skips, with no database coverage. Scoped Finance/page/test ESLint, all seven
locales, navigation checks and their seven tests, and parity for 547 desktop
plus 547 phone source screens pass.

The first combined journey exposed duplicated Cancel controls, then an empty
translated dismissal label on recovery. Both product defects were repaired:
projected tasks mark their owning dismissal explicitly, and the shared dialog
resolves its translated label before rendering that command exactly once.
A regression exercises the actual projected home/Retail dismissal nodes.
At clean revision `75165a1453`, the combined suite passes 214 unit cases after
cash integration, with no database coverage. Strict UI types pass, as do all
82 home/Retail receipts and 52 report receipts at 1280/390. The two earlier
failed journeys are retained as diagnostics, not acceptance evidence. The incoming
worker's isolated 82 final receipts and actual-base/final screenshot pairs
remain indexed in [home/Retail](home-retail.md), with exact revisions and limits.

The combined journey records foreground dialog text when a task is open, and
closes the real task before using the underlying menu. It preserves state and
does not force-click inert controls. This is a fixture adaptation to the shared
dialog contract, not a change to financial behavior.

C01-002–008 and retained C01-001/009 behavior have combined rendered acceptance
within this local scope. Final C01 page composition remains open. Cash/supplier joins, agent
consumers, chrome, remaining page finishing and final source/Czech/UK accountant
reviews remain separate open work. No backend/provider, live SSO, native or
statutory-readiness claim is added.
