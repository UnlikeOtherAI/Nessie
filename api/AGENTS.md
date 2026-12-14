# API (`api/`) Agent Instructions

- **Before editing API routes, MCP, auth, billing, or infrastructure:** Load the matching skill:
  - Infrastructure, scaling, egress, MCP, models: [`.agents/skills/nessie-mcp-models-connectors/SKILL.md`](../.agents/skills/nessie-mcp-models-connectors/SKILL.md)
  - Auth, UOA 1:1 org/team model, tenancy, billing: [`.agents/skills/nessie-auth-teams-billing/SKILL.md`](../.agents/skills/nessie-auth-teams-billing/SKILL.md)
  - Docs, boards, tickets, workflows, triggers: [`.agents/skills/nessie-work-docs-boards/SKILL.md`](../.agents/skills/nessie-work-docs-boards/SKILL.md)
  - Clients, mail, CRM, finance, voice, alerts: [`.agents/skills/nessie-clients-comms-crm/SKILL.md`](../.agents/skills/nessie-clients-comms-crm/SKILL.md)
- **Migrations:** Never edit existing migrations under `api/prisma/migrations/` (`pnpm lint:migrations`); load [`.agents/skills/nessie-build-release-deploy/SKILL.md`](../.agents/skills/nessie-build-release-deploy/SKILL.md) before touching Prisma or build pipelines.
- **Verification:** Always export `DATABASE_URL` when running `pnpm test:changed` or `pnpm test:api:component <id>`. When both `worker/` and `api/` changed, run worker DB suites before API suites.
