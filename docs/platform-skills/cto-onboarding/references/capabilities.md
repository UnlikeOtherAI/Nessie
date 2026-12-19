# Optional engineering capabilities

Everything here is optional. Suggest a row only when the developer asks what you can use or recommend, or when a concrete gap blocks work. Record every "no" in team or project `development.md` so you never re-pitch it.

| Need | Options | How the team wires it in Nessie |
| --- | --- | --- |
| Coding & repo edits | Paired Nessie Computer (Claude Code or Codex sessions), GitHub / Forgejo / GitLab MCP | Pair a computer in Admin → Computers and share with the agent, or add a Git MCP connector |
| Local dev / multi-agent harness | T3 Code or local CLI sessions on a paired computer | Runs alongside paired computer roots; optional |
| Heavy / multi-OS builds & tests | Builderella (when the repo has a recipe) or existing CI | Connect Builderella MCP or run via CLI on a paired computer |
| Work tracking | Nessie Boards (native or mirrored), Linear, GitHub / Forgejo Issues, Jira | Connect a board source in Project → Board settings, or grant an MCP connector |
| Hands-off ticket pickup | `ticket_changed` trigger + Standing Machine Access | Configure from a board column menu; computer owner confirms once |
| UI & native verification | Headless Playwright, Browser, Xcode Simulator / Android Emulator | Run via coding session / CI on a paired computer, or grant Browser access in Agent → Access |
| Crash & error reporting | Sentry (or equivalent error tracker) | Load `connect-sentry` to wire a Sentry webhook trigger + project-shared read-only token |
| Server monitoring & analytics | Datadog, Grafana, New Relic, PagerDuty, PostHog, Google Analytics | Load `connect-signals` to connect monitoring/analytics apps and choose cadences |
| Customer demand & support bugs | Nessie Clients, DeepCRM, HubSpot, Intercom, Zendesk, Freshdesk | Load `connect-clients-to-product` to link bug tickets and run weekly demand synthesis |
| Spec-edit wakeups | Project `document_changed` trigger | Watch specs and playbooks in Project Docs so edits reach active work |
| Other systems | Any MCP connector | Add via Personal Assistant or Admin → Apps (warn: pauses live standing access until re-confirmed) |
