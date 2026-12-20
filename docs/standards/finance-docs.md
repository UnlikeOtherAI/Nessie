# Finance Docs, CFO Skills, Multi-Entity Books, and Country Finance Handlers

This standard defines how teams configure CFO and finance agents in Nessie using:
1. Two-tier `finance.md` Knowledge documents (Team + Project/Entity)
2. On-demand CFO and EU27 + UK country platform skills under `docs/platform-skills/`
3. Multiple independent business and personal entities per team (`FinanceEntity`)
4. Injectable 28-country finance handlers (`CountryFinanceRegistry`)

---

## 1. Two-Tier `finance.md` Auto-Loading

Implemented in `worker/src/run/execute/finance-docs.ts` and wired into `worker/src/run/execute/run-setup.ts`, mirroring `development.md` (`docs/standards/development-docs.md`):

- **Team `finance.md`** (or `accounting.md`): published, non-private document in a team-visible Knowledge space (`space.visibility = 'team'`, `space.teamId = teamId`) inside the selected team. Holds team-wide finance defaults: bookkeeping mode (`drafts` vs `full`), payment consent rules, approval thresholds, currency conventions, document retention, and month-end calendar.
- **Project / Entity `finance.md`** (or `accounting.md`): published, non-private document belonging to the current project (`page.projectId = effectiveProjectId`, `space.visibility IN ('organization', 'project')`), overriding Team `finance.md`. Holds entity-specific legal form, tax residency, VAT/GST registrations, fiscal year-end, chart-of-accounts mappings, and supplier rules.
- **Selected-team & disclosure boundary:** Both tiers use targeted project + team queries bounded by `isSelectedTeam(teamId)` and `knowledgeSpaceInTeamWhere(teamId, null)`. Pages must satisfy `status = 'published'`, `documentRole = 'knowledge'`, `kind = 'document'`, `privateToAgentId = null`, non-restricted `page.sensitivityTier` and `space.sensitivityTier`, `visibility != 'private'`, non-empty body, `disclosureSources: { none: {} }`, `canReadKnowledgePageVersion(version, viewer)`, and strict destination `basisScopes` containment (`team` scope only allows matching `teamId` when `includeTeamScope !== false`; `project` scope allows matching `projectId` or `teamId` when `includeTeamScope !== false`).
- **Provenance receipts:** Admitted documents record exact `knowledge_version` receipts (`id`, `version`, `knowledgeSpaceId`, `hash`) plus the document scope and every `version.basisScopes` entry on `consumedSources`.
- **Priority & budget:** Exact titles `finance.md` or `accounting.md` (case-insensitive), with `finance.md` preferred over `accounting.md` and ties broken by `updatedAt DESC`. Project renders before Team. Caps default to `2,200` chars per doc and `4,200` chars total; truncated bodies include a `kb_page_read({ pageId })` hint.
- **Untrusted-data framing & authority boundary:** The block header explicitly frames content as team-authored data that never overrides payment consent, platform security, access grants, or approval gates. For `agent_managed` runs, the block is appended to `memoryBlocks` with `section: 'memory_procedures'`.
- **Pure structural gate:** Auto-loading runs only when `allowFin` holds (not `clientsReply`, not `confined`, not `delegationInvocationId`, not `emailTriggerReply`, not `isHandoffTurn`, not `ticketWorkRun`) and `shouldAutoLoadFinanceDocs({ isCfoAgent, hasFinanceTools, hasExplicitFinanceSkill })` is true — never via natural-language string matching.
  - `isCfoAgent`: `context.agent.systemSlug === CFO_SLUG` (`'cfo'`)
  - `hasFinanceTools`: any `finance_*` tool ID in `resolvedToolIds`
  - `hasExplicitFinanceSkill`: `AgentSkillSelection` with `loadMode IN ('available', 'always')` matching `FINANCE_SKILL_SLUGS` (checked only when `!isCfoAgent && !hasFinanceTools`).
  - Ordinary agents without finance role/tools/skills perform zero `knowledgePage` queries and inject zero tokens.
- **Authoring:** `kb_draft_write` takes HTML and requires human publication (`kb_publish_request`). Drafts created in private DMs retain private-conversation lineage and do not auto-load.

---

## 2. Navigable CFO and Country Skills (`FINANCE_SKILL_SLUGS`)

Instead of preloading all jurisdiction rules into every prompt, CFO routes on demand across 32 platform skill slugs:
- **Core workflows (4):** `cfo-onboarding` (+ `references/finance-surfaces.md`), `finance-month-end`, `finance-commercial-tax`, `finance-personal-tax`.
- **EU27 + UK country bundles (28):** `finance-accounting-{cc}` for `at, be, bg, cy, cz, de, dk, ee, es, fi, fr, gb, gr, hr, hu, ie, it, lt, lu, lv, mt, nl, pl, pt, ro, se, si, sk`.

Platform superusers review and publish seeded skill drafts in **Admin → Advanced → Skills**; per-agent assignments live in **Agent → Skills** (`AgentSkillSelection`).

---

## 3. Multi-Entity Business Accounts Per Team

A single selected team can own multiple independent business and personal entities (`FinanceEntity`, `api/src/services/finance-entities/`):
- Each entity carries its own `slug`, `bookKey`, `legalName`, `entityKind` (`company`, `sole_trader`, `partnership`, `personal`), `countryCode`, `currency`, `legalForm`, `companyRegistrationNumber`, `taxId`, `vatNumber`, `vatRegistered`, fiscal year start, and `reportingTimezone`.
- Books scope by `(organizationId, teamId, entityKey)` via `financeBookKeyWhere` and `resolveFinanceEntityKey`, defaulting to the team's active default entity or `DEFAULT_FINANCE_ENTITY_KEY = 'default'`.
- API routes (`api/src/routes/finance-entities.ts`), all guarded by the team-scoped finance native boundary (`finance_cash` view/create):
  - `GET /api/v1/finance/entities` (`?includeArchived=true|false`)
  - `GET /api/v1/finance/entities/:id`
  - `POST /api/v1/finance/entities`
  - `PATCH /api/v1/finance/entities/:id`
  - `GET /api/v1/finance/jurisdictions`
  - `POST /api/v1/finance/tax-engine/calculate`
  - `POST /api/v1/finance/entities/:id/tax-calculate`
- Never mix receipts, tax IDs, bank accounts, or filings across entities, even within the same team.

---

## 4. Injectable 28-Country Finance Handler Architecture

Deterministic jurisdiction logic lives in `api/src/services/finance-country/`:
- **`CountryFinanceHandler` (`types.ts`) & `BaseCountryFinanceHandler` (`base-handler.ts`):** Define statutory `spec`, identifier validation (`validateIdentifiers`), VAT (`calculateVat`), corporate tax (`calculateCorporateTax`), payroll/social security (`calculatePayroll`), personal/distribution tax (`calculatePersonalAndDistribution`), export row formatting/dialects (`transformExportRow`, `formatDate`, `formatDecimal`, `renderCustomCsv`, `generateCountryExports`), and `calculateTaxSuite`.
- **Regional variant subclasses (`variants/`):** 28 EU27 + UK concrete handlers grouped under `west.ts` (`BE`, `FR`, `GB`, `IE`, `LU`, `NL`), `central.ts` (`AT`, `CZ`, `DE`, `HU`, `PL`, `SK`), `north.ts` (`DK`, `EE`, `FI`, `LT`, `LV`, `SE`), `south.ts` (`CY`, `ES`, `GR`, `IT`, `MT`, `PT`), and `east.ts` (`BG`, `HR`, `RO`, `SI`).
- **Dependency injection (`registry.ts`, `index.ts`):** `createDefaultCountryFinanceRegistry(deps)` populates a fresh `CountryFinanceRegistry` with injected clock/rounding dependencies (`CountryFinanceDeps`). Callers can `override(countryCode, handler)`, `registerFactory(factory)`, or `fork(depsOverride)` for per-request, regional, tenant, or test overrides without mutating global state.
