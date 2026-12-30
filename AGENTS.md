# Nessie Agent Standards

This file carries only what every Nessie session needs. Subsystem rules, runbooks, and verification gates live in on-demand skills under `.agents/skills/` (with Claude Code wrappers in `.claude/skills/`) and authoritative docs under `docs/standards/` and `docs/testing/`. **Before changing a subsystem, load its skill from the index below.**

## Rule zero — a capability is not done until a person can reach it

Nessie's recurring failure is shipping backend features nobody can reach or screens padded with noise. Apply four checks to every change that adds or alters a capability:

1. **Name the home and the doorways.** Every capability has one owning surface *and* at least one in-context entry point where a person stands when the question arises (link, badge, inline row, tab). A standalone page nobody has a reason to open is unfinished.
2. **Scope by entitlement inside the selected team, never by ambient context.** The selected team is the data boundary: teams in one organisation are wholly independent, and nothing crosses teams — even for org owners/admins (UOA-owned org billing and a person's own sent Nessie Support reports, [docs/standards/nessie-support.md](docs/standards/nessie-support.md), are the sole exceptions). Inside the team, show everything the caller's access rules allow; never silently filter by session project or ambient claims.
3. **Every element names the decision it drives.** Cut any number, row, or chip that enables no action or decision. Keep operational telemetry off member-facing screens, and keep customer billing (`/admin/billing`) separate from local ops telemetry (`/admin/usage`).
4. **Reuse the surface; never fork it.** Parameterise shared views (`TabBar`, `IdentityTile`, `RelatedPanel` — checked by `pnpm lint:related-surfaces`). A second implementation of an existing view or control is a defect.

A new server capability ships with its UI surface in the same change, or with an explicit written decision that it is machine-only.

## Core invariants (every session)

- **Natural-language intent is model-judged, never string-matched.** Never detect intent, addressing, relevance, sentiment, or language via regexes, keyword lists, or phrase heuristics. Deterministic code acts only on structural facts (explicit `@mention` entities, channel roles/bindings, authorship, budgets/cooldowns, run invariants). Engagement/intent test fixtures must include non-English, slang, and misspelled inputs.
- **Navigation — one framework.** All screen transitions, overlays, and Back handling go through one framework (`useOpenRoute` for user actions, `useRedirect` for automatic redirects; checked by `pnpm lint:navigation-surfaces`). Read [docs/navigation/overview.md](docs/navigation/overview.md) before changing routing or overlays.
- **Design system — mandatory for every UI change.** Every UI change in Nessie — web (`admin/`, [docs/standards/design-system.md](docs/standards/design-system.md), [docs/design-system/catalog.md](docs/design-system/catalog.md)) and native iOS/Android (`packages/mobile-ui`, [docs/standards/mobile-design-system.md](docs/standards/mobile-design-system.md)) — **must** use the design system's components, tokens, and patterns to keep the product consistent. Do not bypass it unless extreme, justified circumstances apply (for example, an explicitly excluded specialist surface such as a canvas, editor, or terminal), documented and approved by the developer.
- **Native UI — one design system & tracked catalogue.** Before adding or changing any component or screen in the iOS or Android app, look in the mobile design system first (`packages/mobile-ui`, [docs/design-system/mobile-ui/index.html](docs/design-system/mobile-ui/index.html)): build only from its components and copy its example screens. If nothing there fits, stop and consult the developer; a component may then be added, but the system never grows speculatively. Whatever is designed for iOS is designed for Android in the same change, in Compose and in React Native, and the reverse (`pnpm lint:mobile-ui`). Every component change must be tracked in the always-up-to-date HTML screenshot catalogue (`pnpm mobile-ui:catalogue`) with phone and tablet light/dark screenshots, including complex uses and interactions, and stays `proposed` until the developer approves it.
- **Web, iOS and Android parity.** Every new feature or change to how Nessie works on any one platform must ship on all three in the same PR. Keep entry points, routes, actions, states, translations and tests in sync. Change just one platform only to fix a platform-specific bug or when the developer explicitly requests it. Channels, Clients and Dev use native mobile screens. Keep the shared route registries, SwiftUI and Android implementations aligned.
- **Native entry points.** Channels (`/channels*`, `/threads`, `/unread-messages`, `/alerts`) and Clients (`/comms*`, `/mail*`, `/calendar`, `/compose/clients-*`) include cards and menu entries. Keep `admin/src/navigation/native-clients-routes.ts`, `ClientsRoute.swift`, `ChatPath.swift`, native strings and tests aligned with these surfaces.
- **User documentation & translations.** Every user-visible change ships its `nessie.works/docs` section in the same PR ([skills/product-docs/SKILL.md](skills/product-docs/SKILL.md)), catching up undocumented touched areas and immediate neighbours. Every user-visible string requires accurate translations in all supported languages (`pnpm lint:translations`) before marking a PR ready.
- **Copy & vocabulary.** Use the `unslop` skill ([UnlikeOtherAI/nessie-skills](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md)) for copy. User-visible copy says **Nessie Computer** ("Computers" in nav), never "executor"; identifiers, routes, and tables keep `executor`.
- **Code quality & root-cause fixes.** Strict TypeScript (`strict: true`, `noImplicitAny`, `noUnusedLocals`), React hooks lint as errors, SwiftLint strict warnings-as-errors. **Never do patches on patches** or speculative fallbacks: for every issue, evaluate whether a fix would just be a localized symptom patch or addresses the true root cause, and do the wider architectural refactor whenever needed so the design stays clean instead of accumulating complexity. Pause and refactor cleanly before reusing code for the first time. **500-line file cap**: split along cohesive responsibilities, never into `-helpers`/`-extras` dumps.
- **Keep docs & `AGENTS.md` lean.** Update affected `docs/` in the same turn when behaviour or contracts change; move finished docs to `docs/done/`. Route subsystem rules into `docs/standards/` and the matching `.agents/skills/*/SKILL.md` — never grow root `AGENTS.md`. `pnpm lint` caps `AGENTS.md` at **200 lines on a branch** (220 on `main`).

## Workflow & essential commands

- **Worktrees are mandatory.** Keep the primary checkout clean on `main`; never edit it directly. Every task works in its own worktree under `.worktrees/` (gitignored) on a task branch. Never reset or discard another agent's worktree.
- **Durable local state stays outside worktrees.** The dev DB and uploaded bytes live outside the checkout (shared across worktrees; enforced by `pnpm lint`).
- **GitHub PRs.** `origin` is the public [GitHub repository](https://github.com/UnlikeOtherAI/Nessie); push branches there and open PRs with `gh`. build1 (Forgejo, its merge queue, CI and automatic deploys) is offline. **Never merge yourself.** GitHub `main` shares no history with build1's: never push, merge or rebase a build1-based branch; cherry-pick your commits onto a branch from `origin/main` ([Git host](docs/standards/git-host.md)). Keep PRs **draft** until verification, translations, docs, and screenshots are complete. Every PR adds an English JSON note in `admin/release-notes/YYYY/MM/` (`pnpm lint:release-notes`).
- **Commit and push after every turn** (skip only if nothing changed). Search the worktree with `rg` / `rg --files`.
- **Local dev (hot reload):** `pnpm dev` runs API (`5454`, nodemon `--legacy-watch`) + Admin (`5455`, Vite `usePolling`) in parallel — keep polling watchers because macOS data-volume fsevents is broken. Override busy ports via `NESSIE_API_PORT` / `NESSIE_ADMIN_PORT`. Do not hand-build `admin/` during dev; verify dev servers with `GET /health` and `GET /` (`@vite/client`).
- **Rebuild worker after worker edits:** Run `pnpm --filter @nessie/worker build` after any turn that edits `worker/` (the dev API runs the embedded worker from `worker/dist`).
- **Lint & tests:** Run `pnpm lint` and `pnpm test:changed` (with `DATABASE_URL` exported whenever DB suites are in scope; unset skips Postgres suites). Verify only components affected by your diff — skip unchanged native builds/MSI compilers. UI/Playwright tests never run in CI.
- **Visual & agent verification:** Verify frontend changes with **headless Playwright** against `http://localhost:<admin port>/<path>` (no PR evidence screenshots committed to Git — only the generated `docs/design-system/mobile-ui/screenshots/` catalogue assets enforced by `pnpm lint:mobile-ui`; embed <= 20 Before/After images in the PR description). Verify agent behaviour changes in a real Nessie conversation before marking a PR ready.

For isolated client ticket launches and machine provisioning, see [ticket writers](docs/standards/ticket-writers.md#client-tenancy-and-isolated-writers).

## Codebase layout

- `api/` (`:5454`) — multi-tenant REST control plane, auth, MCP, ledger, audit
- `worker/` — async agentic loop, scheduling, triggers, mailbox processing
- `admin/` (`:5455`) — operator & knowledge-worker web UI
- `web/` — public `nessie.works` & `family.nessie.works` site (41 languages)
- `desktop/`, `mobile/`, `executor/` (git submodule), `packages/` — Tauri desktop, iOS/Android, Nessie Computer daemon/CLI, shared libraries

## On-demand skills — load before touching an area

Load the matching skill (`.agents/skills/<name>/SKILL.md` — also discoverable via `.claude/skills/<name>/SKILL.md`) before implementing or changing code in that area:

| When working on... | Load skill |
| --- | --- |
| GitHub PRs, `pnpm test:changed`, component partitions, focused gates, Playwright/UI checks, agent evals, release notes | `.agents/skills/nessie-workflow-and-testing/SKILL.md` |
| Hetzner deploy, exact-SHA promotion, Docker/bundle budgets, Prisma/migrations, desktop/macOS/Windows/iOS/Android builds & signing, Executor packages, Sentry, local state, ports | `.agents/skills/nessie-build-release-deploy/SKILL.md` |
| Admin UI architecture, `lint:admin-first-load`, design tokens, Stitch skills, navigation, `@nessie/screen-bar`, native iOS/iPad/Android shells, `web/` localisation, Site Agent Toolbox | `.agents/skills/nessie-admin-ui-and-navigation/SKILL.md` |
| Native iOS/Android screens & components, `packages/mobile-ui` (`NessieUI` for SwiftUI, `works.nessie.ui` for Compose, `@nessie/mobile-ui` for React Native), tokens, galleries & example screens, component approval | `.agents/skills/nessie-mobile-ui/SKILL.md` |
| Designing or redesigning an admin screen (`admin/` UX layout & states) | `skills/ui-design/SKILL.md` |
| Writing `nessie.works/docs` user documentation or release articles | `skills/product-docs/SKILL.md` |
| Agents, ownership/deletion/portraits, agent docs & `remember.ninja` memories, disclosure boundaries, safeguarding, voice/cards, Jev, approvals, run budgets/checkpoints, global agents, Designer, PA tools, goals | `.agents/skills/nessie-agents-and-runs/SKILL.md` |
| UOA SSO & 1:1 org/team model, team data boundary, tenant hostnames, multi-account cookies, domain membership, org admin, scoped settings, UOA billing & payment admission, archives | `.agents/skills/nessie-auth-teams-billing/SKILL.md` |
| Documents, `FileService`, spreadsheets/tables, live doc streaming, presence, folder sync, boards/tickets/epics/activity, workflow designer & classifier, doc triggers, internal events, task sets, dashboards | `.agents/skills/nessie-work-docs-boards/SKILL.md` |
| Clients (Meta, web chat, services, outreach, Outbox, newsletters, forms), email & connected mailboxes, DeepCRM, HubSpot, Xero/CFO/Finance, voice/telephone/SMS, calls, reply threads, Web Push/alerts | `.agents/skills/nessie-clients-comms-crm/SKILL.md` |
| API architecture, horizontal scaling (N replicas), IP-pinned egress (`safeFetch`), Paired Agents (MCP server), App Store & MCP connectors, DeepWater, model tiers, thinking, embeddings, `web_search`, Google/MS365 | `.agents/skills/nessie-mcp-models-connectors/SKILL.md` |
| Nessie Computer (`executor/`), T3 coding sessions & WebMCP, local MCP/Ollama/`local_cli`, terminal & live sessions, Dev section, cloud browsers & embedded Kelpie, native dictation & phone keyboards, GitHub CI | `.agents/skills/nessie-computers-and-dictation/SKILL.md` |
