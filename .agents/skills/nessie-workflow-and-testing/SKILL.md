---
name: nessie-workflow-and-testing
description: >-
  Nessie Forgejo PR and merge queue workflow, focused local test commands
  (pnpm test:changed, component partitions, DATABASE_URL), verification scope,
  UI/Playwright verification, real-conversation agent checks, translation gates,
  and release notes. Use when running tests, preparing a PR, or checking CI/verification rules.
---

# Nessie Workflow, PRs & Testing

## Forgejo pull requests & merge queue

- **Primary PR host:** Forgejo on [build1](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie), managed via `fj`. Never merge a PR yourself; a ready PR merges through build-1's [merge queue](../../../docs/standards/forgejo.md#the-merge-queue), which checks the batch, moves `main` only to a passing commit, and deploys it.
- The next merge waits for the current `main` revision's [production receipt](../../../infrastructure/forgejo/production/README.md#reading-the-production-receipt).
- **Drafts are work in progress:** Any agent (including a sub-agent) may open a draft PR while implementation or verification is unfinished. Keep it draft until required local verification, translations, user docs, and screenshot evidence are complete.
- Follow [Forgejo handoff and ownership](../../../docs/standards/forgejo.md#handoff-and-ownership) for verification, merge holds (`hold`, `priority`, `queue-failed` labels), and takeover. Run checks locally when Builderella is unavailable.
- Pushing a branch starts no CI; build-1 runs full CI once per merge queue candidate (six jobs at a time with one shared Actions cache).
- **Release notes & SemVer:** Admin releases use [SemVer](../../../docs/standards/admin-releases.md). Every PR adds one or more immutable English entries with an explicit `audience` (`system`, `ios`, `android`, or `internal`). Keep technical maintenance internal and split mixed changes. Add JSON files under `admin/release-notes/YYYY/MM/` per [release notes standard](../../../docs/standards/release-notes.md).
- **Translations:** Do not mark a PR ready until every user-visible string has accurate translations in every supported language and `pnpm lint:translations` passes. Raw UI copy CLI gate and cross-platform regression follow [focused gates (UI copy)](../../../docs/testing/focused-gates.md#ui-copy); website docs and Solutions follow [website localisation](../../../docs/standards/website-localisation.md).
- **PR screenshots:** No PR verification screenshots in the repo (`pnpm lint` rejects tracked images outside product asset folders and the generated `docs/design-system/mobile-ui/screenshots/` catalogue validated by `pnpm lint:mobile-ui`). Embed only the most significant visible changes (max 20 final images unless approved) in the Forgejo PR description per [pull request screenshots](../../../docs/standards/pull-request-screenshots.md).

## Running tests & verification scope

- **Verify changed components only:** Select focused checks from the task/PR diff (including uncommitted edits). Do not build, compile, install, or visually test unchanged components. Native bundles and MSI compilers require changes to that native component's own build inputs; adding a Turbo test task or changing a browser-only shared schema does not qualify. See [verification scope](../../../docs/standards/testing.md#verification-scope).
- **Local changed suites:** Run `pnpm test:changed` (Phase 1 caches `^build` in `~/.nessie/turbo-cache`; Phase 2 runs affected unit tests, scoped `@nessie/admin` `--changed-files` / `pnpm test:admin:component <id>`, `@nessie/worker` `unit-*` then `db-*` via `pnpm test:worker:component <id>` strictly before `@nessie/api`, and affected API components via `pnpm test:api:component <id>`), or full suites via `pnpm test`.
- **Always export `DATABASE_URL`** when DB suites are in scope (unset, Postgres suites skip silently or `test:changed` fails fast unless `--allow-no-db` is passed; admin and worker `unit-*` edits run without it). Turbo also builds the executor bridge fixture dependency for worker-only tests.
- Keep individual tests at or under 5 seconds on CI (document rare exceptions beside the test). Read the [full testing standard](../../../docs/standards/testing.md) for Turbo invocation, API (10) / worker (8) / admin (6) partitions, worker-before-api ordering, shared-DB discipline, Prisma fakes, mock-LLM/SMTP smokes, and [CI with isolated databases](../../../docs/standards/testing.md#ci-with-isolated-databases).
- **Focused gates catalogue:** Check [docs/testing/focused-gates.md](../../../docs/testing/focused-gates.md) (including [popover dismissal](../../../docs/testing/popover-dismiss.md) and the opt-in [UI catalog](../../../docs/design-system/catalog.md)) for every component your diff touches before verifying, and register new gates there — never in root `AGENTS.md`. Team rename and private-agent original-owner authority gates live there too.
- **UI tests never run in CI:** React component-rendering tests (`pnpm test:ui`), Playwright/browser suites (`test:e2e:*`), E2E checks (`pnpm lint:e2e`, `pnpm typecheck:e2e`), and native UI automation stay local-only (`admin/e2e/**` is excluded from cached `@nessie/admin` tasks and `pnpm test:changed` unless `--ui` or `--e2e` is passed).
- **Playwright visual verification:** Visually verify every frontend change (new components, layout, styling, interaction flows) using Playwright (`mcp__plugin_playwright` or a local Playwright script) against `http://localhost:<admin port>/<path>` (5455 unless `NESSIE_ADMIN_PORT` is set). Always run Playwright **headless** unless the user explicitly asks otherwise.
- **Real-conversation agent verification:** For any change to what an agent does, says, or displays, message the affected agent in Nessie and verify its actual reply, card, or action, recording the result in the PR per [agent conversation verification](../../../docs/standards/testing.md#agent-conversation-verification).
- **Opt-in evaluations & fixtures:**
  - Request-only capability evals: [agent capability evaluation guide](../../../docs/testing/agent-capability-evaluation-guide.md), [multilingual tool-group evaluation](../../../docs/testing/tool-group-language-evaluation.md), [authenticated transport](../../../docs/testing/tool-group-evaluation-transport.md), and [reliability focused gates](../../../docs/testing/agent-reliability-focused-gates.md).
  - Member-management browser fixture builds (explicit preview entry only, omitted from ordinary bundles): [member-management E2E](../../../docs/testing/member-management-e2e.md).
  - Real-provider local CTO verification & temporary subscription credentials: [local CTO](../../../docs/testing/local-cto.md).
  - Historical reference register: [known-limitations.md](../../../docs/known-limitations.md), [brief.md](../../../docs/brief.md), [build-ai-coworker.md](../../../docs/done/build-ai-coworker.md), [context-window-optimization-audit.md](../../../docs/done/context-window-optimization-audit.md).
