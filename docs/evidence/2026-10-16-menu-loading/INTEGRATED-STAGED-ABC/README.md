# Staged A/B/C focused verification

Frozen source: `398f31d19ff45c80581bd71e999fcb45cf5838f3`.
Host: Maxis Windows; exclusive `menu-integration-sol` checkout. This predates
MENU-D integration and does not establish final combined-tree acceptance.

The isolated `nessie_menu_loading_20261016` database was reached through the
existing C tunnel on Maxis loopback port 55439. A non-mutating SELECT 1 and
migration inventory passed: 618 applied, no pending tracked migrations.
Tests exported the actual DATABASE_URL, UTC timezone and dedicated synthetic
encryption ring. No connection string or private credential is retained here.

Command (Turbo concurrency 1, bounded 5 GiB Node heaps):

```text
pnpm exec turbo run test:menu-loading test:document-links test:clients-lifecycle --filter=@nessie/api --filter=@nessie/team-admin --filter=@nessie/knowledge --filter=@nessie/schemas --filter=@nessie/runtime --concurrency=1
```

Result: exit 0, 43/43 tasks, 34 cached, 2m14.876s. All 184 tests passed,
with zero failures, cancellations or skips. API: 55 menu, 38 document links,
30 Clients; knowledge: 30 document links and 2 database menu cases; runtime:
15; team-admin: 12; schemas: 2. Real PostgreSQL cases ran, including conversation,
disclosure/share, root repair, summary and Clients database coverage.

The real-handler invalid internal summary output 500 / malformed query 400
regression passed. Provisional admission regressions also passed, including
next-request team removal and restoration. Their organisation-wide positive
control records existing behavior only: its authority policy remains unresolved
and is not accepted for release.

Initial setup failed before API tests because the offline ignore-scripts install
contained private Deep package source without built `dist`. The diagnostic log
is retained. Matching C artifacts were copied only after source/package and
lock verification: agent 55 source files SHA256 `D98570B826DCE80E24D6667E6D10B867EF5C98CC4D54F2BC5E090B5F00921D7A`,
identity 6 `5C59FEADB115246B93B2943D260154512F0C147C239CAC7DF8088492A10E1186`,
memory 6 `0D069BA5C1D1E2AAE913ED61EF81416F08FE8CE8C5E062A1D92EDB6463102679`.
The donor generated Prisma schema did not match, so it was rejected. Own Prisma
generation passed from schema SHA256
`B6C01D34AC118180B0AAE71B042A52A1F10598442584445BF49E137BA15AE618` and
lock `56B47348B1EE435F229E2CEBA2E97D6DF7395683E716D72BC739776C525331C7`.

Scoped API/admin typechecks passed on the same frozen source: exit 0, 40/40
Turbo tasks, 6 cached, 7m34.27s. Both owner checks executed; dependency checks
followed their normal prerequisite chain, concurrency 1 and bounded 5 GiB heaps.
Command: `pnpm exec turbo run typecheck --filter=@nessie/api --filter=@nessie/admin --concurrency=1`.
The Maxis lane was released immediately afterward. No production latency claim
follows from this focused verification. Corrected MENU-D production remains
unintegrated and needs its own relevant follow-up checks.
