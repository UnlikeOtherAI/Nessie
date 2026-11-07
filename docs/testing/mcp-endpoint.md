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

