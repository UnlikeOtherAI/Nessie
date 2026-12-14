# Worker (`worker/`) Agent Instructions

- **Before editing agent runs, memory, disclosure, tools, triggers, or mailboxes:** Load [`.agents/skills/nessie-agents-and-runs/SKILL.md`](../.agents/skills/nessie-agents-and-runs/SKILL.md) (and [`.agents/skills/nessie-clients-comms-crm/SKILL.md`](../.agents/skills/nessie-clients-comms-crm/SKILL.md) for mail/Clients/voice, or [`.agents/skills/nessie-mcp-models-connectors/SKILL.md`](../.agents/skills/nessie-mcp-models-connectors/SKILL.md) for scaling/egress/models/DeepWater).
- **Mandatory rebuild after edits:** Run `pnpm --filter @nessie/worker build` after every turn that edits `worker/` — local dev API runs the embedded worker from `worker/dist`.
- **Verification:** Run `pnpm test:changed` or `pnpm test:worker:component <id>` (`unit-*` runs without DB; export `DATABASE_URL` for `db-*` suites, and run worker DB suites before `@nessie/api`). Verify agent behaviour changes in a real Nessie conversation before marking a PR ready.
