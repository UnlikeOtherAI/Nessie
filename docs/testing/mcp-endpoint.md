# MCP endpoint sign-in

The MCP endpoint's OAuth 2.1 authorization server (registration, PKCE code
exchange, refresh rotation, revocation, discovery), the Server Card and AI
Catalog, the alias origin, the request size, the device grant and tool effect
declarations and titles use `test:mcp-oauth` on `@nessie/api` through Turbo with an
exclusive migrated `DATABASE_URL`; see
[paired agents](../standards/paired-agents.md). The HTTP per-tool team admission regression uses
`test:mcp-team-admission` on `@nessie/api` through Turbo. Its synthetic UOA
transport checks exact-team proof, retry after an outage and revocation without
a database or live provider. The consent screen is verified
headless against the local admin at `/settings/security?authorize=<request>`.

Tool discovery and effect runners use `test:mcp-sections` on `@nessie/api`
through Turbo with the same migrated database. The checks cover the six-tool
list over HTTP, schemas for a selected section and named tools, direct calls,
read/write/delete dispatch, and per-call team and scope refusals. To exercise
the real API as a connected program, use the
[device grant](../standards/paired-agents.md#rfc-8628-device-authorization-grant--cli-agents-with-no-browser)
from a local team, check its consent decision, and call `POST /mcp` with the
credential as a bearer token.

Document search, the paged space list, the version list and older-version and
published-only page reads use `test:mcp-doc-search` on `@nessie/api` through
Turbo with an exclusive migrated `DATABASE_URL`. It holds each tool to its
Documents route for every reader the
[document search and history](../standards/document-search-and-history.md#verification)
standard names.

Run `pnpm exec turbo run test:mcp-mail --concurrency=1` with an exclusive
migrated `DATABASE_URL` for the IMAP wire, Gmail transport, connected-mail
service and MCP adapter checks. The Mail section exercises multi-account search, partial provider failure,
cursor binding, bounded message projection and final grant checks in
`api/test/mcp-mail.test.ts`. The [mailbox design](../plans/2026-11-23-mailbox-mcp.md)
lists the provider, consent and external-client journeys required for release.
