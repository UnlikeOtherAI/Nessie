# Sub-agent checks

Back to [focused gates](../focused-gates.md).

- Ready-made and custom sub-agents, the Designer's and an agent's own hire
  tools, the chat path through the real executor, and the MCP agent tools run
  with `DATABASE_URL=… pnpm exec turbo run test:sub-agent-templates
  --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/worker
  --concurrency=1` against a migrated database the worker may use exclusively.
  The worker leg drives scripted inference through the real executor: an agent
  adds the ready-made researcher at a person's request, hands it a question
  and answers from what came back; a manager then takes that agent on, and the
  question travels down both levels and returns once.
- The Sub-agents tab's first-time view, the Add sub-agent dialog and the chart
  are in the local-only headless `test:e2e:specialist-teams` browser suite on
  `@nessie/admin`. Set `NESSIE_SPECIALIST_TEAM_SCREENSHOTS` to a folder
  outside the checkout for screenshots.

- Agent templates — the package shape, the superuser's save, check and
  publish, the store hire and the ready-made sub-agents reading the published
  template, the all-or-nothing hire of a team, the ZIP and the MCP template
  tools — run with `DATABASE_URL=… pnpm exec turbo run test:agent-templates
  --filter=@nessie/team-admin --filter=@nessie/api --concurrency=1`. The
  superuser's screens are in the local-only headless
  `test:e2e:agent-templates` suite on `@nessie/admin`; set
  `NESSIE_AGENT_TEMPLATES_SCREENSHOTS` to choose where its screenshots go
  (by default `~/.nessie/testing/agent-templates`). See
  [agent templates](../../standards/agent-templates.md#verification).

What each check proves is listed in
[specialist team delegation](../specialist-team-delegation.md); the chart's
rendering follows [specialist team diagrams](../specialist-team-diagrams.md).
