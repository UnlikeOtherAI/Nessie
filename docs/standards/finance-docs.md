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
- **Priority & budget:** Exact titles `finance.md` or `accounting.md` (case-insensitive), querying `finance.md` across paginated candidate pages (`25` rows/page, up to `8` pages) before falling back to `accounting.md`, with ties broken by `updatedAt DESC` (so newer `accounting.md` files or ineligible drafts cannot crowd out an eligible `finance.md`). Project renders before Team. Caps default to `2,200` chars per doc and `4,200` chars total; truncated bodies include a `kb_page_read({ pageId })` hint.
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
- **Choosing the books.** Every request under `/api/v1/finance/cash`, `/general-ledger`, `/bank-connections` and `/expense-review` takes an optional `entityId` query parameter. Without it, the default business answers. An empty value is refused with 400 and an unknown or archived business with 404 (`FINANCE_ENTITY_NOT_FOUND`). Routes read it with `readFinanceEntityQuery` and scope with `financeBookScope` (`api/src/services/finance-entities/scope.ts`). The resolver itself, `resolveFinanceEntityKey`, is in `packages/team-admin/src/finance-entity-books.ts`. An id or book key belongs to one business for good, so it is matched before a slug.
- **Web and native.** The Finance pages, payroll included, follow the business chosen on the overview. On the web, `ConnectedFinanceNativeProvider` (and `FinanceBooksProvider` for payroll) supplies an API client that names the business (`admin/src/facades/finance-entities/book-scope.ts`); a file the browser downloads directly uses `useFinanceBookPath`. Reads wait until the business is known and are retired when it changes. On iOS and Android, `FinanceBookPath`/`financeBookPath` names it for every request that goes through the page's session. When a team has more than one business, each page names it (`FinanceBusinessLine`, `FinanceBusinessRow`).
- **A retry and a link keep their business.** A retry key and its recovery reminder are kept under the named business, the default one included, so a later change of default does not move them. When a team has more than one business, the address of one record carries `entityId` (`isFinanceRecordAddress`, `financeRecordAddress`). A receipt opened from a link is shown, downloaded and decided under the business that holds it.
- **Payroll routes that take no business.** `/payroll/time` covers the whole team. `/payroll/imports/:target/*` takes no `entityId` and writes to the default business's payroll, so the pages offer importing only while the default business is chosen. The calculation routes take none either: the preview reads the person's own payroll, but apply saves to the default business's and answers not found for another business's run. Detail requests and country facts take none.
- **Default business only.** Employee receipts handed in, receipts imported from mail, and the cash, payables, report and ledger tools for programs and agents work on the default business. `mail_send_to_finance` resolves it with the same function and returns a receipt link that names it.
- **Bank connections.** Start, finish, refresh and disconnect act in the business the request names, or the default. A connection of another business answers 404 (`FINANCE_CASH_NOT_FOUND`). The business is resolved before the bank service creates a consent link. The return address is `/admin/finance?entityId=<business>&bankReturn=<connection>`, without `entityId` when the team keeps no businesses. The page has to open that business before it finishes the connection.
- **Receipt review.** Each row of `/expense-review` carries `entityId`, the business whose books hold the receipt (`null` when no business owns those books). `?id=` finds a receipt anywhere in the team, so a link from an alert opens it. `/:id/original` and the decision act on that receipt's own books: naming another business answers 404 (`FINANCE_CASH_NOT_FOUND`), and naming none still works. A receipt can be decided after its business is archived, because the employee is still owed an answer.
- **A proposal keeps its business.** `createFinanceProposalService` stores the default business's `entityKey` with the proposal when it is filed. The review, the approval and the write all use that business, whichever is the default later. A proposal list shows the proposals filed for the business the request names; one filed before the key was stored counts as the default business's. Finance access is checked before the business is resolved, so a person without access learns nothing about it. When the stored business has been archived, approval answers 404 (`FINANCE_ENTITY_NOT_FOUND`); decline and cancel still work. Proposals whose command names its own `ledgerId` or Xero connection are bound by that id and store no key. The first issuer setup has no ledger yet, so it stores one.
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

---

## 5. Compliance Calendar, Statutory Exports & Same-Day National Register Monitoring

The [HMRC VAT sandbox](../testing/finance-hmrc-vat.md) is developer tooling only. It uses synthetic examples and an HMRC test organisation. No production or team-facing filing action is registered. Sandbox receipts never update the compliance calendar.

Implemented in `api/src/services/finance-compliance/`, `api/src/routes/finance-compliance.ts`, `worker/src/control/finance-register-sync.ts`, and `admin/src/components/features/finance/compliance/` (`/finance/live/compliance`):
- **28-country catalogue (`catalogue*.ts`):** Every EU27 + UK country defines its statutory export obligations (VAT returns, VAT ledgers/SAF-T/JPK/KSeF/SII/myDATA, CIT, annual accounts, payroll, EC Sales, confirmation statements) with format/dialect, cadence, weekend-rolling due-date rules, and official national register metadata.
- **Same-day national register sync:** Live `safeFetch` adapters for `cz_ares`, `gb_companies_house`, `fr_annuaire_entreprises`, and `fi_prh_ytj` plus portal snapshots a person records for all 24 other EU member states. Snapshot diffs log `FinanceRegisterChangeEvent` rows and immediately update `FinanceEntity` (`legalName`, `vatNumber`, `vatRegistered`) and matching `FinanceComplianceObligation` due dates/reminders on the same day.
- **Adjustable due dates & reminders:** People can create custom deadlines, override statutory due dates with an audit reason (`adjustedBy: 'manual' | 'register_sync'`), customize `reminderDaysBefore`, and mark filings submitted or, after a mistake, not submitted (`status: 'upcoming'` clears `submittedAt` and `submissionReference` and restores the reminders). No agent or program tool can do any of this. The worker sweep (`startFinanceRegisterSyncSweep`, guarded by `withSweepLock`) polls due live monitors and advances obligation reminder schedules.
- **Registered compliance & register routes (`api/src/routes/finance-compliance.ts`):**
  - `GET /api/v1/finance/compliance/catalogue` (`?countryCode=...`)
  - `GET /api/v1/finance/compliance/dashboard` (`?entityId=...&countryCode=...`)
  - `POST /api/v1/finance/entities/:entityId/obligations/seed`
  - `POST /api/v1/finance/compliance/obligations`
  - `PATCH /api/v1/finance/compliance/obligations/:obligationId`
  - `POST /api/v1/finance/registers/monitors`
  - `POST /api/v1/finance/registers/monitors/:monitorId/check`
  - `POST /api/v1/finance/registers/changes/:eventId/acknowledge`

---

## 6. Safe CFO Import/Export, Zero-Docker Verification Scripts & Cross-Model Adversarial Review

Implemented in `packages/schemas/src/finance-cfo-sandbox.ts`, `packages/team-admin/src/finance-adversarial-review.ts`, `api/src/services/finance-cfo-sandbox/`, `api/src/routes/finance-cfo-sandbox.ts`, and `worker/src/run/subtask-tools.ts`:
- **Safe import/export:** Structured CSV/JSON import (strict Zod validation, 500-row cap) and formula-injection-neutralized CSV (`neutralizeCsvCell`), JSON, and country-dialect **working-paper** exports. Unvalidated country-dialect outputs must be treated as accountant working papers until validated against official authority schemas and conformance vectors.
- **Zero-Docker input→output verification scripts:** Pure recursive-descent AST expression and line-script evaluator (`assert <lhs> <op> <rhs> [tol <n>]`) with zero `eval`, `new Function`, `vm`, `child_process`, `fs`, or network access, depth cap 24, 16 KB / 100-assertion caps, explicit prototype/global blocklist, and whitelisted aggregators (`sum`, `count`, `round`, `abs`, `min`, `max`) over `input.*`, `output.*`, `input.rows`, `output.rows`, and tax-suite sections.
- **Cross-model peer-weight adversarial reviewer:** `selectAdversarialReviewModel` prioritizes a **different model family/provider at the same weight tier** (e.g. Anthropic ↔ OpenAI ↔ Google ↔ xAI) and reports honestly when no cross-family peer is configured. Deterministic endpoint checks alone never constitute independent model approval: the adversarial review contract returns `PENDING_INDEPENDENT_REVIEW` or `NEEDS_CORRECTION` until an independent peer-weight reviewer model actually runs. Both `POST /api/v1/finance/entities/:entityId/adversarial-review` and worker `spawn_subtask(role="reviewer")` for cloud CFO runs target residency-compliant peer-weight cross-family routing and apply `CFO_ADVERSARIAL_REVIEWER_PROMPT`.
- **No run holds a tool for these routes, for the tax engine or for the compliance routes above.** They take a signed-in person. The CFO instructions (`packages/team-admin/src/cfo-prompt.ts`), the run's Finance block (`worker/src/run/execute/finance-routing.ts`) and the Finance skills say so, and name only `mail_send_to_finance`, the one built-in tool that writes to Finance. Change all three when a run gains a Finance tool.
- **Registered sandbox routes (`api/src/routes/finance-cfo-sandbox.ts`):**
  - `POST /api/v1/finance/entities/:entityId/import-data`
  - `POST /api/v1/finance/entities/:entityId/export-data`
  - `POST /api/v1/finance/entities/:entityId/verify-script`
  - `POST /api/v1/finance/tax-engine/verify-script`
  - `POST /api/v1/finance/entities/:entityId/adversarial-review`
  - `POST /api/v1/finance/tax-engine/adversarial-review`

## UK VAT working papers

Finance → Compliance & registers generates **estimates**. A UK VAT-registered entity can use monthly periods or quarters ending in January, February or March and every third month thereafter. Select the year in which periods end. The first January-ending quarter starts in November of the previous year. Check the actual dates with [HMRC](https://www.gov.uk/submit-vat-return), especially for irregular periods. Use a manual entry if the schedule differs. Weekend and bank holiday deadlines stand. The migration corrects only identifiable open, unadjusted UK quarterly estimates and recalculates their next reminder in the entity’s time zone.

Changing frequency replaces only untouched estimates. Periods with a history, overrides or previous reminders require review. Reseeding without a choice keeps an existing schedule. The first generation requires an explicit schedule. Choose manual for irregular periods to generate the other obligations without estimating VAT. To record external filing, explicitly choose whether a separate payment reminder is needed. A payment can be reopened independently. Neither manual state is proof of HMRC acceptance or settlement.

The GB calculation supports standard invoice-basis **working papers**. Existing requests without a scheme use this basis. Set `gbVatScheme` to `standard` explicitly for new GB data. Other schemes are rejected. Use signed sterling `gbVatAmount` for the VAT on the document, acquisition, reverse charge or import statement. A difference over one penny from computed VAT requires investigation. `gbVatDate` identifies the tax point or input claim date when different from the document date. Supply supported rates, evidence for any recovery percentage and negative amounts on credits. Validate the VAT period separately from company accounts. The engine cannot determine scheme eligibility, partial exemption or unrecorded adjustments.

For purchases, specify `gbPurchaseTreatment` alongside `reverseCharge` for domestic reverse charge, international services or gold. For qualifying NI acquisitions or postponed imports select that treatment with the reverse-charge flag off. Only qualifying NI goods dispatched to the EU use `gbGoodsDispatchedFromNiToEu`. Keep movement and registration evidence. See [Notice 700/12](https://www.gov.uk/guidance/how-to-fill-in-and-submit-your-vat-return-vat-notice-70012). The signed balance in the paper indicates payment or repayment. The synthetic HMRC adapter sends the magnitude. It cannot send these working papers.
