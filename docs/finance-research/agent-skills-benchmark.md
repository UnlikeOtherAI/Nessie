# Benchmark: Financial Agent Skills, CFO/Bookkeeping Agents & Skill Repositories

> **Status:** **Pre-implementation research benchmark** (baseline prior to PR #173; original analysis — no third-party skill prose copied, FSL-1.1-ALv2 clean).
>
> **Post-baseline update:** This benchmark reflects the repository **before** PR #173 landed. `packages/team-admin/src/cfo-prompt.ts` has since grown from the 113-line prompt analysed below to 129 lines and now includes the skill bridge pointing CFO runs to `cfo-onboarding`, `finance-month-end`, `finance-commercial-tax`, `finance-personal-tax`, and the 28 `finance-accounting-{cc}` country bundles. Likewise, two-tier `finance.md` auto-loading, multi-entity models, the 28-country handler registry, compliance calendar, register monitors, declarative verification runner, and adversarial-review brief have been added since this baseline; **external repository comparisons below do not establish statutory tax compliance**, and unvalidated country exports remain accountant working papers until validated against official authority schemas.
>
> | Area | Status vs. this benchmark |
> | --- | --- |
> | CFO prompt skill bridge (`cfo-prompt.ts`) | **Delivered (post-baseline)** — 129 lines referencing onboarding & tax skills |
> | Two-tier `finance.md` auto-loading | **Delivered (post-baseline)** — team + project/entity handbooks |
> | Multi-entity model, 28-country handlers & compliance UI | **Delivered (post-baseline; undergoing statutory & isolation hardening)** |
> | Authority-schema-validated statutory filings & live cross-family model execution | **Remaining recommendation** — treat unvalidated exports as working papers and deterministic checks as `PENDING_INDEPENDENT_REVIEW` until an independent peer-weight model runs |
>
> **Date:** 20 December 2026
> **Scope:** 22 high-signal public specifications, official skill packs, curated skill catalogs, and open-source financial/CFO/accounting/bookkeeping agent & MCP repositories, synthesized into a concrete **Design Blueprint for Nessie CFO Skills**.
> **Evidence note:** External metrics (stars, licenses, repo status) reflect public search data retrieved on 20 December 2026 and are flagged as approximate where third-party trackers vary. Nessie architecture claims are verified directly against this worktree (`docs/standards/platform-skills.md`, `docs/standards/development-docs.md`, `docs/platform-skills/README.md`, `docs/platform-skills/sales-director/SKILL.md`, `docs/platform-skills/finance-month-end/SKILL.md`, `docs/platform-skills/finance-accounting-cz/SKILL.md`, `docs/finance-research/accountant-handoffs.md`, `docs/finance-research/design/overview.md`, and `packages/team-admin/src/cfo-prompt.ts`).

---

## Executive Summary

Across the 2025–2026 AI ecosystem, financial agent engineering has converged on **six durable architectural laws**:

1. **Three-tier progressive disclosure is mandatory at scale.** Monolithic prompts degrade attention and blow token budgets. Every leading ecosystem (`agentskills.io`, `anthropics/skills`, `obra/superpowers`, `alirezarezvani/claude-skills`, `Jeffallan/claude-skills`) exposes ~100-token metadata in Tier 1, loads a `<500-line` / `<5,000-token` `SKILL.md` in Tier 2, and reads deep references or executes tools only in Tier 3.
2. **"Models reason, software computes, agents orchestrate, systems verify."** The strongest accounting/finance implementations (`FinRobot`, `alirezarezvani/claude-skills/month-end-close`, `anthropics/skills/xlsx`, `beancount` + `bean-check`, `ramp_mcp` ephemeral SQLite ETL) never let an LLM perform final arithmetic, tax-rate lookups, or balance proofs natively.
3. **Tool-surface compression beats 150-tool sprawl.** While `intuit/quickbooks-online-mcp-server` exposes ~144–145 entity/report tools and `Casys-AI/mcp-erpnext` exposes ~97–120, Stripe deprecated its standalone toolkit in favor of a 4-primitive MCP gateway (`stripe_api_search`, `stripe_api_details`, `stripe_api_read`, `stripe_api_write`) and Ramp pioneered ephemeral in-memory SQLite ETL (`load_*` → `execute_query`).
4. **Safety defaults to read-only or draft-only with structural payment gates.** Stripe (`rk_*` restricted keys), Intuit (`QUICKBOOKS_DISABLE_WRITE/UPDATE/DELETE`), Brex (read-only remote MCP), Mercury (every payment approved inside the Mercury UI), and Odoo OCA (`ai_oca_mcp` OAuth 2.1 + approval cards) enforce hard capability boundaries outside the prompt.
5. **Adversarial verification and structured debate catch blind spots — but cannot replace deterministic checks.** `TauricResearch/TradingAgents` (bull/bear researcher debate) and `virattt/ai-hedge-fund` (persona voting + deterministic risk manager) prove multi-perspective review sharpens judgment; deterministic checks remain required for math, duplicates, and tax law.
6. **Country/jurisdiction rules are versioned, dated data — never timeless prose.** Stale static tax rates, unattributed rules, and prompt-injected vendor PDFs are the top real-world failure modes in bookkeeping agents.

**Key verdict for Nessie:** Nessie already has **stronger governance foundations** than almost every public repo (exact-digest content review, immutable release pins, `platform_skill_release` vs. `platform_skill_version` receipts, 28 EU/UK country skills with review dates, D2 Recorded-vs-Calculated payroll gating, D7 no `payment_execute`). Its biggest gaps are: (a) a monolithic 113-line `cfo-prompt.ts` with no `cfo` index skill bridging into day-to-day bookkeeping and the 28 country guides, (b) no deterministic Finance computation/reconciliation tools backing up the "no scripts in platform skills" invariant, and (c) no Engineering-style structured rulebook + audited procedural correction loop for Finance.

---

## 1. Summary Comparison Matrix (22 Benchmarks)

| # | Repository / Standard | Category | Approx. Stars | License | Core Pattern | Math / Data Plane | Safety / HITL Gate |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [`agentskills.io` spec](https://agentskills.io) | Open skill spec | Standard | Open spec | 3-tier progressive disclosure, `<500` line `SKILL.md` | External `scripts/` & `references/` | Experimental `allowed-tools` |
| 2 | [`anthropics/skills`](https://github.com/anthropics/skills) | Official skills | ~206k–209k | Apache-2.0 | Modular `SKILL.md` + `scripts/` (`xlsx`, `pdf`, `skill-creator`) | Python (`openpyxl`, `pandas`, PDF tools) | Draft output; schema/validator scripts |
| 3 | [`anthropics/financial-services`](https://github.com/anthropics/financial-services) | Official vertical plugins | ~41k–42k | Apache-2.0 | Layered Core + Vertical plugins + Partner MCP apps | External licensed market-data MCPs | Staged "junior analyst" draft; human sign-off |
| 4 | [`anthropics/knowledge-work-plugins`](https://github.com/anthropics/knowledge-work-plugins) (`finance`) | Official office plugins | Multi-10k ecosystem | Apache-2.0 | Slash-command workflows + MCP warehouse connectors | Snowflake/Databricks/BigQuery MCP | Explicit "draft, not advice" framing |
| 5 | [`openai/skills`](https://github.com/openai/skills) | Official catalog (deprecated → Plugins) | ~29k+ | Per-skill `LICENSE.txt` | Frontmatter metadata + dynamic `SKILL.md` loading | Runtime tools / plugin actions | Per-skill license & deprecation notice |
| 6 | [`vercel-labs/agent-skills`](https://github.com/vercel-labs/agent-skills) | Official framework skills | ~34k+ | MIT | Minimal `SKILL.md` + `scripts/` + `references/` + `npx skills` CLI | Optional helper scripts | Scoped domain rules |
| 7 | [`obra/superpowers`](https://github.com/obra/superpowers) | Process/workflow skills | ~330k+ | MIT | Bootstrap router (`using-superpowers`) + disciplined phase skills | Local test/git verification | Hard phase gates (plan → TDD → review) |
| 8 | [`alirezarezvani/claude-skills`](https://github.com/alirezarezvani/claude-skills) | Multi-domain CFO/finance pack | ~29.7k–31k | MIT | `cfo-advisor` + `month-end-close` with bundled scripts & refs | Deterministic stdlib Python (`flux_analyzer.py`, `reconciliation_matcher.py`) | Explicit materiality/audit-quality checks |
| 9 | [`K-Dense-AI/scientific-agent-skills`](https://github.com/K-Dense-AI/claude-scientific-skills) + meta-catalogs (`ComposioHQ`, `VoltAgent`, `travisvn`, `Jeffallan`) | Domain libraries & indexes | ~37k–80k (catalogs); ~58k–60k (K-Dense) | MIT / Apache-2.0 | Curated index + domain-grouped `SKILL.md` + `references/` | Domain Python libs / external MCPs | Quality varies; curation & provenance risk |
| 10 | [`virattt/ai-hedge-fund`](https://github.com/virattt/ai-hedge-fund) | Multi-agent finance PoC | ~65k+ | MIT | Parallel analysts + investor personas + Risk & PM agents | API data + deterministic Risk Manager + hash-chained paper ledger | Paper-trading only; educational disclaimer |
| 11 | [`TauricResearch/TradingAgents`](https://github.com/TauricResearch/TradingAgents) | Multi-agent debate firm | ~124k–127k | Apache-2.0 | LangGraph hierarchy: analysts → bull/bear debate → risk → PM | Technical indicators + simulated exchange | Simulated exchange only; no live brokerage |
| 12 | [`AI4Finance-Foundation/FinRobot`](https://github.com/AI4Finance-Foundation/FinRobot) | Financial AI workstation | ~8.5k | Apache-2.0 | 4-layer stack + Data/Concept/Thesis-CoT + `SKILL.md` skills | FinML/quant code ("software computes") | Verification layer + Apache/trademark policy |
| 13 | [`AI4Finance-Foundation/FinGPT`](https://github.com/AI4Finance-Foundation/FinGPT) | Open FinLLM framework | ~16.5k | MIT | Data-centric sentiment/forecasting + LoRA fine-tuning | Fine-tuned open LLMs (sentiment/NLP) | Research model layer; no action plane |
| 14 | [`OpenBB-finance/OpenBB`](https://github.com/OpenBB-finance/OpenBB) | Financial data middleware + MCP | ~72k | Open Data Platform | "Connect once, consume everywhere" standardized models | Normalized REST/Python/Excel/MCP pipelines | Read-heavy data layer |
| 15 | [`ValueCell-ai/valuecell`](https://github.com/ValueCell-ai/valuecell) | Local-first multi-agent platform | ~11k+ | Apache-2.0 | Modular multi-agent finance platform (Python + desktop/web) | Local SQLite / LanceDB + exchange adapters | Built-in execution guardrails; local data |
| 16 | [`midday-ai/midday`](https://github.com/midday-ai/midday) | Open-source business finance OS | ~15.2k+ | AGPL-3.0 (non-comm.) | Turborepo OS + Magic Inbox + `@midday-ai/mcp` | Postgres/Supabase + bank feeds (Plaid/GoCardless/Teller) | API key + scoped MCP actions |
| 17 | [`stripe/ai`](https://github.com/stripe/agent-toolkit) (`@stripe/agent-toolkit` deprecated) | Payments MCP | Official | MIT | Pivot from bloated toolkit → 4-primitive hosted remote MCP | Live Stripe REST via `read`/`write` primitives | Restricted API Keys (`rk_*`) + OAuth + HITL confirmations |
| 18 | [`XeroAPI/xero-mcp-server`](https://github.com/XeroAPI/xero-mcp-server) | Official accounting MCP | Hundreds | MIT | Local `stdio` TypeScript MCP (vs read-only hosted connector) | Live Xero tenant API (CoA, invoices, journals, payments) | Single-org OAuth / Custom Connection scopes |
| 19 | [`intuit/quickbooks-online-mcp-server`](https://github.com/intuit/quickbooks-online-mcp-server) | Official accounting MCP | ~460–480 | MIT | Local `stdio` MCP, 144–145 tools, 29 entities, 11 reports | Live QBO REST API + OAuth 2.0 rotating token | Single-company Realm ID; `DISABLE_WRITE/UPDATE/DELETE` flags |
| 20 | [`ramp-public/ramp_mcp`](https://github.com/ramp-public/ramp_mcp) (+ Mercury, Brex, [`paypal/agent-toolkit`](https://github.com/paypal/agent-toolkit)) | Spend / fintech MCPs | Official | MIT / Apache-2.0 | Ephemeral in-memory SQLite ETL (`load_*` → `execute_query`) | SQLite analytical engine; archived for hosted OAuth MCP | Brex read-only; Mercury approves every payment in-app |
| 21 | [`beancount/beancount`](https://github.com/beancount/beancount) (+ `fava`, `smart_importer`, `beancount-mcp`, `hledger-mcp`) | Plain-text double-entry PTA | ~6.3k (core) / ~2.6k (fava) / ~310 (smart_importer) | GPL-2.0 / MIT | Git-versioned ledger + ML classifier + BQL MCP wrappers | Deterministic `bean-check` validator + `beanquery` + local SVC | Preview → validate (`bean-check`) → commit |
| 22 | Open-source ERPs & PFMs (`frappe/erpnext`, `odoo/odoo`, `firefly-iii`, `actualbudget`, `maybe`/`sure`, `bigcapital`, `invoiceninja`, `akaunting`) | Ledgers + community/native MCPs | 3.5k–55k | GPL-3.0 / LGPL-3 / AGPL-3.0 / MIT / ELv2 / BSL-1.1 | Native `/mcp` & OCA modules, rule engines, double-entry APIs | SQL/ERP accounting engines & tax matrices | `ai_oca_mcp` OAuth 2.1 + approval cards; ERP RBAC |

---

## 2. Deep-Dive Benchmark Analysis

### Category A — Agent Skills Specifications, Official Packs & Curated Ecosystems

#### 1. Agent Skills Open Specification (`agentskills.io`)
- **URL:** `https://agentskills.io`
- **Adoption & License:** Cross-client open standard supported by Claude Code, Cursor, GitHub Copilot, Codex, and Gemini CLI.
- **Architectural Pattern:** Standardizes a three-tier **progressive disclosure** directory (`SKILL.md` + optional `scripts/`, `references/`, `assets/`):
  - **Tier 1 (Discovery):** Only YAML `name` (`<=64` chars, lowercase kebab-case matching folder) and `description` (`<=1024` chars, stating *what* and *when*) load at startup (~100 tokens/skill).
  - **Tier 2 (Activation):** Full `SKILL.md` body loads only when matched (soft target `<500` lines / `<5,000` tokens).
  - **Tier 3 (Execution/Resources):** Auxiliary `references/` read on demand; `scripts/` execute externally so only output enters context.
- **Optional frontmatter:** `license`, `compatibility` (`<=500` chars), `metadata` (author/version KV map), and experimental `allowed-tools`.
- **Strengths:** Clean context economics, portable skill boundary, sharp triggering contract (`what` + `when`).
- **Failure Modes:** Experimental `allowed-tools` is inconsistently enforced across hosts; no native immutable content-review attestation or release pinning; no multi-jurisdiction/effective-date schema.

#### 2. `anthropics/skills`
- **URL:** `https://github.com/anthropics/skills`
- **Popularity & License:** ~206k–209k stars; Apache-2.0.
- **Architectural Pattern:** First-party production skill folders (`xlsx`, `pdf`, `docx`, `pptx`) plus **`skill-creator`** (scaffolding, validation, evaluation patterns). Pairs concise Markdown rules with executable helper scripts (`openpyxl`/`pandas` for Excel, OCR/form-filling libraries for PDF).
- **Navigable Structure:** Minimal frontmatter + focused "gotchas" + quality invariants (e.g., `xlsx` insists on dynamic spreadsheet formulas instead of hardcoded totals and zero formula errors).
- **Strengths:** Directly demonstrates separating *creative/semantic work* (LLM chooses structure) from *artifact calculation/manipulation* (Python executes formulas and validates error cells). `skill-creator` codifies eval-driven skill authoring.
- **Failure Modes:** Requires a sandboxed code-execution runtime (incompatible with pure-text/no-script skill stores); static Markdown cannot detect whether a financial formula matches statutory accounting law.

#### 3. `anthropics/financial-services`
- **URL:** `https://github.com/anthropics/financial-services`
- **Popularity & License:** ~41k–42k stars; Apache-2.0.
- **Architectural Pattern:** **Layered vertical plugin marketplace** for Claude Cowork and Managed Agents:
  1. Core plugin (`financial-analysis`): universal modeling (`dcf`, `comps`, `lbo`, 3-statement, Excel QC) + 11 institutional data connectors (e.g., S&P Global, FactSet, Morningstar, Daloopa).
  2. Vertical add-ons (`investment-banking`, `equity-research`, `private-equity`, `wealth-management`) inheriting Core.
  3. Partner MCP apps (e.g., LSEG, S&P Global) delivering structured consensus (`qa_ibes_consensus`), fundamentals (`qa_company_fundamentals`), and price history (`qa_historical_equity_price`).
- **Navigable Structure:** YAML/Markdown skill definitions + JSON MCP connector manifests + command entrypoints (`/comps`, `/dcf`).
- **Strengths:** Explicit **composability** (core analytical layer reused across vertical personas rather than forked); treats agent outputs strictly as "junior analyst" drafts staged for human sign-off; anchors estimates and actuals to licensed MCP sources instead of memory.
- **Failure Modes:** Geared toward capital markets / institutional advisory rather than SMB double-entry bookkeeping, VAT/statutory filings, or AP/AR reconciliation; depends on costly commercial data feeds.

#### 4. `anthropics/knowledge-work-plugins` (`finance` plugin)
- **URL:** `https://github.com/anthropics/knowledge-work-plugins`
- **Popularity & License:** Official Anthropic marketplace package; Apache-2.0.
- **Architectural Pattern:** Role-based plugin bundling five corporate-accounting slash-command skills — `journal-entry-prep` (`/journal-entry`), `reconciliation` (`/reconciliation`), `financial-statements` (`/income-statement`), `variance-analysis` (`/variance-analysis`), and `sox-testing` (`/sox-testing`) — wired via MCP to data warehouses (Snowflake, Databricks, BigQuery) and collaboration tools (Slack, M365).
- **Navigable Structure:** One workflow per `SKILL.md`, separating month-end JE prep, GL-vs-subledger matching, GAAP statement layout, price/volume/rate/mix flux decomposition, and SOX control sampling.
- **Strengths:** Crisp **job-oriented decomposition** (matches how controllers actually close the books); explicit materiality thresholds and supporting-evidence checklists; clear "not formal financial/tax/legal advice" boundary.
- **Failure Modes:** US/GAAP-centric defaults without jurisdiction switching; no bundled deterministic math engine in prose-only workflows; warehouse MCPs assume clean GL extracts already exist (skipping messy receipt/email collection).

#### 5. `openai/skills` (transitioned to OpenAI Plugins)
- **URL:** `https://github.com/openai/skills`
- **Popularity & License:** ~29k+ stars; **per-skill `LICENSE.txt`** (no blanket license). Marked deprecated in favor of OpenAI Plugins.
- **Architectural Pattern:** Standardized `SKILL.md` YAML frontmatter (`name`, `description`) with progressive disclosure into task-specific folders.
- **Strengths:** Clear discipline around per-skill licensing provenance (explicitly audited in Nessie's `docs/platform-skills/README.md`).
- **Failure Modes:** Ecosystem deprecation churn highlights the hazard of taking hard dependencies on external catalogs without pinned commits, license verification, and local ownership.

#### 6. `vercel-labs/agent-skills`
- **URL:** `https://github.com/vercel-labs/agent-skills`
- **Popularity & License:** ~34k+ stars; MIT.
- **Architectural Pattern:** Clean `my-skill/{SKILL.md, scripts/, references/}` layout distributed via `npx skills add`.
- **Strengths:** Frictionless CLI installation and crisp separation between core rules and supporting reference specs.
- **Failure Modes:** No content-safety attestation, approval workflow, or runtime release pinning (installs track mutable upstream repos unless locked).

#### 7. `obra/superpowers`
- **URL:** `https://github.com/obra/superpowers`
- **Popularity & License:** ~330k+ stars; MIT.
- **Architectural Pattern:** **Meta-skill bootstrapper** (`using-superpowers`) loads a lightweight routing index of frontmatter descriptions and forces the agent to pull disciplined process skills (`brainstorming`, `test-driven-development`, `systematic-debugging`, planning) *before* acting, then drop them when the task shifts.
- **Strengths:** Solves the #1 agentic failure mode — skipping process and improvising — by making skill consultation a mandatory first-step routing contract. Strong inspiration for gating bookkeeping tasks (e.g., force jurisdiction + rulebook load *before* coding an invoice).
- **Failure Modes:** Process rigidity can slow trivial lookups; over-prescriptive skill descriptions risk false-positive triggering and context thrashing.

#### 8. `alirezarezvani/claude-skills` (Finance & C-Level Advisory)
- **URL:** `https://github.com/alirezarezvani/claude-skills`
- **Popularity & License:** ~29.7k–31k stars; MIT.
- **Architectural Pattern:** The **strongest open-source CFO + controller skill bundle** observed in this benchmark. Splits advisory and accounting into distinct domains:
  - `c-level-advisor/skills/cfo-advisor/SKILL.md`: runway, burn rate, LTV/CAC, cohort unit economics, fundraising dilution, board reporting.
  - `finance/skills/month-end-close/`: `SKILL.md` + `references/` (close calendars, reconciliation standards, materiality thresholds) + `assets/` (CSV/JSON inputs, sign-off sheets) + **deterministic stdlib Python `scripts/`**:
    - `close_calendar_planner.py` (topological dependency order, critical path, task slack, owner/reviewer assignment)
    - `reconciliation_matcher.py` (two-pass matching, balance proofing, item aging)
    - `flux_analyzer.py` (materiality gating + rejecting boilerplate variance excuses!)
  - Also includes `financial-analyst` and `saas-metrics-coach`.
- **Strengths:** **Best-in-class hybrid pattern** — LLM handles judgment and narrative while zero-dependency stdlib scripts compute critical paths, two-pass reconciliations, and variance proofs. Actively rejects vague "timing difference" boilerplate.
- **Failure Modes:** Executable scripts inside skill packages cannot be directly imported into script-free platforms like Nessie; US-centric close calendars omit statutory EU/UK filing/control-statement nuances (e.g., Czech KH, Polish KSeF).

#### 9. `K-Dense-AI/scientific-agent-skills` & Curated Meta-Catalogs (`ComposioHQ`, `VoltAgent`, `travisvn`, `Jeffallan`)
- **URLs:** `https://github.com/K-Dense-AI/claude-scientific-skills` · `https://github.com/ComposioHQ/awesome-claude-skills` · `https://github.com/VoltAgent/awesome-agent-skills` · `https://github.com/travisvn/awesome-claude-skills` · `https://github.com/Jeffallan/claude-skills`
- **Popularity & License:** K-Dense ~58k–60k (MIT); ComposioHQ ~80k (Apache-2.0 header, mixed sub-licenses); VoltAgent ~37k–38k (MIT); Jeffallan (MIT).
- **Architectural Pattern:** `Jeffallan/claude-skills` exemplifies domain-driven `SKILL.md` + deep `references/` libraries; `ComposioHQ` and `VoltAgent` act as discovery marketplaces bridging skills to SaaS connectors; `K-Dense-AI` demonstrates high-rigor domain packs (~100s of deep specialized skills with citations).
- **Strengths:** Discovery scale and clear evidence that the **~100 / `<5k` / on-demand** three-tier budget scales cleanly to 100+ skills without prompt collapse.
- **Failure Modes:** **Severe provenance/licensing and quality variance** in community awesome-lists — unverified skills can encode stale rules, prompt-injection vectors, or incompatible sub-licenses.

---

### Category B — Open-Source Financial, CFO, Accounting & Bookkeeping Agents / MCP Servers

#### 10. `virattt/ai-hedge-fund`
- **URL:** `https://github.com/virattt/ai-hedge-fund`
- **Popularity & License:** ~65k+ stars; MIT.
- **Architectural Pattern:** Multi-agent analyst pipeline (Fundamental, Technical, Sentiment) + conflicting **investor-persona agents** (value, deep-value contrarian, growth, valuation) → **deterministic Risk Manager** (exposure limits, position sizing) → Portfolio Manager consensus. Includes **Paper Trading with hash-chained ledgers** and backtesting.
- **Strengths:** Two gems worth stealing: (1) **hash-chained ledger history** for tamper-evident auditability; (2) **hard deterministic Risk Manager** sitting *between* LLM opinions and execution.
- **Failure Modes:** Multi-persona committee multiplies token cost and latency; persona prompting mimics style rather than statutory accounting rigor. Proof-of-concept only (not for live capital).

#### 11. `TauricResearch/TradingAgents`
- **URL:** `https://github.com/TauricResearch/TradingAgents`
- **Popularity & License:** ~124k–127k stars; Apache-2.0.
- **Architectural Pattern:** LangGraph hierarchical firm: parallel Analysts (fundamental, technical, sentiment, news) → structured **Bullish vs. Bearish Researcher debate** → Trader proposal → Risk Management constraints → Fund Manager approval → simulated exchange.
- **Strengths:** **Structured adversarial debate** (requiring an agent to argue *against* a thesis) dramatically improves exception spotting compared with single-pass self-review.
- **Failure Modes:** Debate loops burn tokens and risk sycophantic convergence without independent ground-truth calculations; zero real-world bookkeeping/tax compliance surface.

#### 12. `AI4Finance-Foundation/FinRobot`
- **URL:** `https://github.com/AI4Finance-Foundation/FinRobot`
- **Popularity & License:** ~8.5k stars; Apache-2.0 (separate trademark policy).
- **Architectural Pattern:** Four-layer stack (Foundation LLMs → LLMOps/RAG/DataOps → FinLLM/FinRL/FinML algorithms → Agent Workstations: V0 AutoGen, V1 Equity Web App, V2 PydanticAI+FastAPI+Tauri desktop cockpit). Separates **Data-CoT** (filing ingestion) → **Concept-CoT** (valuation/context) → **Thesis-CoT** (investment memo synthesis). Exposes `SKILL.md` workflows (earnings preview, catalyst calendar, IC memo).
- **Strengths:** Best single-line architectural motto in the ecosystem: ***"Models reason, software computes, agents orchestrate, and systems verify."*** Clean separation of ingestion, quantitative modeling, narrative synthesis, and verification.
- **Failure Modes:** Broad multi-generation repo (V0/V1/V2) creates surface complexity; focuses on equity research rather than SMB operational accounting.

#### 13. `AI4Finance-Foundation/FinGPT`
- **URL:** `https://github.com/AI4Finance-Foundation/FinGPT`
- **Popularity & License:** ~16.5k stars; MIT.
- **Architectural Pattern:** Data-centric financial LLM framework using LoRA fine-tuning on news, filings, and social sentiment.
- **Strengths:** Demonstrates where domain-adapted small models excel (high-volume classification/sentiment) vs. frontier reasoning models.
- **Failure Modes:** Not a bookkeeping/tool-orchestration layer; fine-tuned weights embed stale point-in-time market/regulatory knowledge and cannot substitute for live source lookups.

#### 14. `OpenBB-finance/OpenBB`
- **URL:** `https://github.com/OpenBB-finance/OpenBB`
- **Popularity & License:** ~72k stars; Open Data Platform.
- **Architectural Pattern:** Middleware ("connect once, consume everywhere") normalizing heterogeneous financial providers through an Extract-Transform-Load/TET layer into identical schemas for Python, Excel, REST, and its built-in **MCP Server extension**.
- **Strengths:** **Single canonical data contract** across UI, exports, and AI agents — prevents drift where the human dashboard and the agent see different numbers or definitions.
- **Failure Modes:** Capital-markets/macro focus; no double-entry AP/AR posting or statutory tax workflows.

#### 15. `ValueCell-ai/valuecell`
- **URL:** `https://github.com/ValueCell-ai/valuecell`
- **Popularity & License:** ~11k+ stars; Apache-2.0.
- **Architectural Pattern:** Local-first multi-agent financial platform (Python backend + web/desktop UI), keeping user configs, logs, and files local (SQLite / LanceDB) with multi-provider LLM routing and execution guardrails.
- **Strengths:** Strong data-privacy posture and local artifact custody alongside standardized agent protocol interoperability.
- **Failure Modes:** Primarily trading/research oriented; local file silos complicate multi-user team audit trails and role-based salary/finance access boundaries.

#### 16. `midday-ai/midday`
- **URL:** `https://github.com/midday-ai/midday`
- **Popularity & License:** ~15.2k+ stars; AGPL-3.0 (non-commercial; commercial license required).
- **Architectural Pattern:** Modern TypeScript/Turborepo business-finance OS (Supabase/Postgres, Trigger.dev, Typesense, Plaid/GoCardless/Teller) featuring **Magic Inbox** (automated receipt/invoice-to-bank-transaction matching) and **`@midday-ai/mcp`** (invoicing, transactions, time tracking, accountant exports).
- **Strengths:** Closest real-world product analog to Nessie Finance's SMB target — pairs **continuous unstructured inbox matching** with structured exports and a concise MCP surface.
- **Failure Modes:** Targets solo contractors/small agencies without deep statutory multi-country tax matrices, payroll support tiers, or adversarial calculation verification.

#### 17. `stripe/ai` (deprecated `@stripe/agent-toolkit`)
- **URL:** `https://github.com/stripe/ai` (remote MCP: `https://mcp.stripe.com`)
- **Popularity & License:** Official Stripe toolkit; MIT.
- **Architectural Pattern:** **Most influential MCP architecture pivot of 2026.** Stripe deprecated its sprawling standalone SDK agent toolkits and moved to a hosted OAuth remote MCP with **four core meta-primitives**: `stripe_api_search`, `stripe_api_details`, `stripe_api_read`, and `stripe_api_write` (plus compact account/metrics helpers).
- **Strengths:** Eliminates tool-schema context bloat (instead of injecting 100+ schemas on every turn, the agent searches and fetches only the schema it needs); enforces **Restricted API Keys (`rk_*`)** and human confirmation loops for refunds/state changes.
- **Failure Modes:** Generic `write` primitives push schema validation and safety enforcement down to the backend scope layer — unsafe unless server-side auth checks every method/resource strictly.

#### 18. `XeroAPI/xero-mcp-server`
- **URL:** `https://github.com/XeroAPI/xero-mcp-server`
- **Popularity & License:** Official Xero MCP (hundreds of stars); MIT.
- **Architectural Pattern:** Local `stdio` TypeScript MCP bridging Custom Connection / bearer tokens to Xero Invoices, Contacts, Accounts (CoA), Journals, Payments, and regional payroll timesheets. Contrasts with Xero's read-only hosted AI connector.
- **Strengths:** Clean domain-module layout mapped to Xero's accounting objects; explicitly separates read-only hosted analytics from read/write Custom Connection bookkeeping.
- **Failure Modes:** Local `stdio` deployment pushes credential custody onto the user's machine; raw write tools lack built-in draft-vs-approve policy enforcement, idempotency checks, or attachment-before-post guards (all of which Nessie's `cfo-prompt.ts` currently enforces in prose).

#### 19. `intuit/quickbooks-online-mcp-server`
- **URL:** `https://github.com/intuit/quickbooks-online-mcp-server`
- **Popularity & License:** ~460–480 stars; MIT.
- **Architectural Pattern:** Local `stdio` subprocess bound to a **single company Realm ID**, rotating OAuth 2.0 tokens locally, exposing **~144–145 fine-grained tools** across 29 entity types (CRUD + search) and 11 standard reports (P&L, Balance Sheet, etc.).
- **Strengths:** **Exemplary kill-switch flags** (`QUICKBOOKS_DISABLE_WRITE=true`, `QUICKBOOKS_DISABLE_UPDATE`, `QUICKBOOKS_DISABLE_DELETE`) and strict single-company isolation per process (prevents accidental cross-entity posting!).
- **Failure Modes:** **Severe tool-bloat anti-pattern** — 144+ schemas consume massive prompt context and increase wrong-tool selection errors; local `.env` token storage is unsuitable for multi-tenant SaaS custody.

#### 20. `ramp-public/ramp_mcp` (+ Mercury, Brex, `paypal/agent-toolkit`)
- **URLs:** `https://github.com/ramp-public/ramp_mcp` (archived mid-2026 → `https://mcp.ramp.com/mcp`) · `https://github.com/paypal/agent-toolkit`
- **Popularity & License:** Ramp MIT (archived in favor of hosted OAuth MCP); PayPal Apache-2.0.
- **Architectural Pattern:** Ramp introduced a brilliant **ephemeral in-memory SQLite ETL** pattern inside MCP: `load_transactions`/`load_bills`/`load_reimbursements`/`load_entities` load typed datasets into memory, then `process_data` + `execute_query` let the agent run **deterministic SQL aggregations** instead of LLM mental math, followed by `clear_table`. Across fintech peers:
  - **Brex** exposes governed **read-only** remote spend analytics.
  - **Mercury** lets agents draft/queue workflows while enforcing **mandatory human approval inside Mercury's UI for every payment**.
  - **PayPal** exposes ~20+ invoicing/order/dispute tools (`create_invoice`, `pay_order`, `record_refund_for_invoice`) across multi-framework adapters.
- **Strengths:** Ephemeral SQLite querying solves *both* context overflow and arithmetic hallucination in one stroke; Mercury's hard UI approval boundary models safe payment execution.
- **Failure Modes:** Exposing `pay_order` alongside `list_invoices` in the same unconstrained toolbelt invites prompt-injection payment fraud unless blocked by hard server-side approval gates.

#### 21. Plain-Text Accounting (`beancount/beancount`, `fava`, `smart_importer`, `beancount-mcp`, `hledger-mcp`)
- **URLs:** `https://github.com/beancount/beancount` · `https://github.com/beancount/fava` · `https://github.com/beancount/smart_importer` · `https://github.com/simonmichael/hledger` · `https://github.com/iiAtlas/hledger-mcp`
- **Popularity & License:** Beancount ~6.3k (GPL-2.0); Fava ~2.6k (MIT); `smart_importer` ~310+ (MIT); `hledger` (GPL-3.0).
- **Architectural Pattern:** Git-versioned plain-text double-entry ledgers with:
  - **Deterministic compiler/validator** (`bean-check`) rejecting unbalanced entries, closed accounts, or bad commodities before commit.
  - **Structured query language** (BQL / `beanquery`) exposed via community MCPs (`beancount-mcp`, `beanquery-mcp`, `hledger-mcp`).
  - **Local historical ML classifier** (`smart_importer`, `scikit-learn` SVC trained on the user's *own* past ledger) proposing payees/accounts without hallucinating new chart-of-accounts codes.
- **Strengths:** Gold standard for **preview → validate (`bean-check`) → commit**, **Git audit trail**, and **learning from team-specific historical decisions** (direct analog to Nessie's rulebook + procedural corrections).
- **Failure Modes:** Plain-text files lack multi-user RBAC (e.g., hiding payroll from non-authorized staff), attachment custody, and native regulatory XML/e-invoice filing integrations.

#### 22. Open-Source ERPs & Self-Hosted Finance Platforms (`erpnext`, `odoo`, `firefly-iii`, `actualbudget`, `maybe`/`sure`, `bigcapital`, `invoiceninja`, `akaunting`)
- **URLs:** `https://github.com/frappe/erpnext` (~40k, GPL-3.0) · `https://github.com/odoo/odoo` (~55k, LGPL-3/Ent.) · `https://github.com/firefly-iii/firefly-iii` (~23k–24k, AGPL-3.0) · `https://github.com/actualbudget/actual` (~3.5k+, MIT) · `https://github.com/maybe-finance/maybe` (~54.2k, AGPL-3.0, archived) → `https://github.com/we-promise/sure` (~19.6k+, AGPL-3.0) · `https://github.com/bigcapitalhq/bigcapital` (~4.3k, AGPL-3.0) · `https://github.com/invoiceninja/invoiceninja` (~10k+, ELv2) · `https://github.com/akaunting/akaunting` (~10.4k, BSL-1.1)
- **Key Architectural Patterns:**
  - **ERPNext MCPs** (`rakeshgangwar/erpnext-mcp-server`, `Casys-AI/mcp-erpnext`): map ERP Doctypes & accounting workflows directly to REST APIs (~97–120 tools in `Casys-AI`). Shows power of ERP schema enforcement + pain of large tool catalogs.
  - **Odoo native `/mcp` & OCA `ai_oca_mcp`** (AGPL-3): exposes scoped API-key endpoints with **rate limiting, OAuth 2.1, and action approval cards** — the cleanest ERP-native HITL MCP pattern surveyed.
  - **Firefly III** pairs a **deterministic rule engine** (deterministic conditions/actions run *before* any LLM) with community MCPs (`etnperlong/firefly-iii-mcp`, `YakupEmreYerli/mcp-firefly-iii`).
  - **Actual Budget** pairs local CRDT sync + ActualQL with `sakowicz/actual-ai` (dedicated categorizer) and `agigante80/actual-mcp-server` (60–70 tools, multi-budget switching, OIDC).
  - **Maybe → Sure** proves the cautionary tale of sustainability/licensing (Maybe archived after ~$1M spend; Sure revived it with built-in AI + MCP while stripping trademarks under AGPL-3.0).
  - **Bigcapital** positions itself as API-first/headless AI-native accounting; **Invoice Ninja** (ELv2) and **Akaunting** (BSL-1.1) illustrate source-available REST platforms wrapped by community MCPs.
- **Strengths:** Real double-entry engines, deterministic rule pipelines running ahead of AI, multi-budget/multi-company scoping, and Odoo's approval cards.
- **Failure Modes:** Most community MCP wrappers lack tenant-level disclosure fences, per-action audit provenance (source hash + model + prompt version + rule ID), and salary/payroll separation.

---

## 3. Cross-Ecosystem Failure Modes & Anti-Patterns

Every production bookkeeping/tax agent postmortem and benchmark converges on **eight failure modes**:

| Failure Mode | How It Breaks | Ecosystem Fix |
| --- | --- | --- |
| **1. Hallucinated tax rates & stale static rules** | Model cites outdated VAT rates, wrong cross-border rules, or nonexistent tribunal precedent from training weights. | Effective-dated, reviewed rules stored as data + official authority citation links; default to **Recorded** (external accountant supplies result) when rules aren't verified. |
| **2. Arithmetic & floating-point drift** | LLM mis-sums line items, net/tax splits, or FX conversions. Balanced debits = credits *inside* a journal still passes if both sides are wrong vs. the invoice! | Strip math from the LLM; enforce SQL/code calculations (`ramp_mcp` SQLite, `alirezarezvani` stdlib scripts, `bean-check`) + `sum(lines) + tax == invoice_total` assertions. |
| **3. Indirect prompt injection via invoices/PDFs** | Hidden text in vendor PDFs or emails instructs the agent to recode expenses, waive tax flags, or auto-approve payments. | Strict untrusted-data framing; structured extraction schemas; quarantine natural-language imperatives in source docs; hard server-side approval gates outside the prompt. |
| **4. Monolithic prompts & tool-schema sprawl** | 100+ tool schemas (`quickbooks-online-mcp-server`) or giant prompts degrade reasoning and inflate token cost/wrong-tool rate. | 3-tier progressive disclosure (`agentskills.io`) + search/fetch meta-primitives (`stripe/ai`, Nessie's `deep-crm` catalog adapter). |
| **5. Missing audit trail & provenance** | Black-box AI journal entries record no source document hash, prompt/skill version, model ID, confidence band, or rule reference — fails SOX/external audit. | Immutable append-only receipts (`platform_skill_version`, `knowledge_version`, source file hashes, `virattt` hash-chain concept) + linked reversal runs (never mutate closed entries). |
| **6. Unsafe autonomous payment execution** | Bundling `pay_order` / bank transfer tools with read tools in the same policy invites duplicated or fraudulent payments. | `payment_execute` disabled at platform layer (Mercury UI-approval pattern; Nessie D7); explicit batch consent cards + idempotency check before retry. |
| **7. Mixing entities, periods & personal vs. corporate spend** | Cross-company posting, treating display currency/language as tax registration, or booking personal receipts as corporate deductions. | Single-entity binding per working context (QBO Realm ID pattern); explicit registration check before country lookup; mandatory personal-expense flag & ask. |
| **8. Silent rule drift & "ask twice" amnesia** | User corrects a supplier categorization in chat, agent forgets it next month or buries it in an unstructured sheet. | Structured, versioned, team-scoped rulebook + audited procedural correction records (`correction_record`/`verify`/`retire`). |

---

## 4. Design Blueprint for Nessie CFO Skills

### 4.1 Where Nessie Stands Today (Audit Against This Benchmark)

Reading Nessie's actual codebase reveals a striking asymmetry — **world-class platform governance paired with an under-structured CFO skill layer**:

| Dimension | Nessie Today (Verified in Worktree) | Benchmark Gap |
| --- | --- | --- |
| **Skill Governance & Content Review** | Exact-digest LLM review inside `24,000`-byte `DECISION_QUESTION_MAX_BYTES` (`~20 KB` Markdown/bundle), immutable release pins, `platform_skill_release` vs. `platform_skill_version` receipts, human provenance excluded from model context (`docs/standards/platform-skills.md`). | **Ahead of entire OSS ecosystem.** Only keep splitting large guidance into index + sibling bundles (`sales-director` pattern). |
| **Country / Jurisdiction Switching** | **Already built!** `finance-month-end/SKILL.md` routes by actual tax registration (never language/currency) to **28 EU/UK country skills** (`finance-accounting-at` … `finance-accounting-sk`), each with `employment.md` and `Reviewed 7 December 2026` stamps (`docs/finance-research/accountant-handoffs.md`). | Covers *only* month-end accountant handoff + employment. Missing day-to-day bookkeeping, AP/AR invoice triage, reconciliation, flux/variance, CFO advisory (cash/runway/unit economics), and onboarding/rulebook setup. |
| **CFO System Prompt** | `packages/team-admin/src/cfo-prompt.ts` is a **113-line monolithic prompt** covering engagement mode (drafts/full), payment consent, jurisdiction research, two sheets (rulebook + purchase register), adversarial subagent math review, counted source batches, browser sign-in handoff, bill posting, and session resume. | **Too monolithic & disconnected.** Does not point to `finance-month-end`, the 28 `finance-accounting-XX` skills, Nessie Finance UI routes, or structured tools. Mixes timeless invariants (consent/security) with procedural playbooks that belong in progressive `SKILL.md` bundles! |
| **Skill Architecture Pattern** | `sales-director` (11 bundles: 1 always-loaded index + 10 sibling bundles holding 38 pages) and Engineering (13 skills + 2-tier `development.md` + `correction_record`/`verify`/`retire` + `retro_run_traces`). | **CFO does not use either pattern yet!** No `cfo` index bundle, no Finance equivalent of `development.md`, and no structured procedural corrections for supplier/VAT rules. |
| **Deterministic Computation** | Platform skills intentionally import **no scripts or executable assets** (`docs/platform-skills/README.md` L8). `cfo-prompt.ts` compensates with an **adversarial independent subagent** reviewer. | **Critical gap vs. `FinRobot`, `alirezarezvani`, `ramp_mcp`, and `beancount`.** Two LLMs can share identical arithmetic/rounding/tax-rate blind spots! Subagent review is defense-in-depth, *not* a deterministic calculator. |
| **Payroll & Money Movement** | `docs/finance-research/design/overview.md` sets **D2** (default country support = **Recorded**, never assumed Calculated), **D4** (pay is a separate grant), **D6** (immutable pay runs corrected via linked reversal runs), **D7** (`payment_execute` stays unsupported), **D9** (one `Finance › Month end` home). | **Stronger than every surveyed MCP server.** Ensure CFO skills explicitly reflect D2, D4, D6, D7, and D9 so agents never promise calculated payroll or live bank execution. |

---

### 4.2 Target Architecture: The `cfo` Multi-Bundle Skill Suite (Sales Director Pattern)

Mirroring `sales-director` (`docs/standards/platform-skills.md#a-skill-fits-one-content-check` — each bundle `<= ~20 KB` Markdown so every bundle passes the single `24,000`-byte content check) and keeping **zero executable scripts inside platform skills**:

```text
cfo                              ← Always-loaded thin index (~6–10 KB SKILL.md only)
├── SKILL.md                     ← Run-type router (new company / inbox triage / close / CFO Q / scheduled),
│                                   non-negotiables (draft/full, payment consent, Recorded-vs-Calculated,
│                                   untrusted-doc framing), table naming every sibling skill+path & the
│                                   28 finance-accounting-XX country skills
│
├── cfo-setup                    ← Sibling bundle (~12–16 KB)
│   ├── SKILL.md
│   └── references/
│       ├── company-intake.md        (entity, legal form, IČO/VAT/EIN, period, basis, draft vs full mode)
│       ├── jurisdiction-research.md (official authority hierarchy, effective-date check, conflict pause)
│       ├── rulebook-schema.md       (canonical company Finance rulebook & CoA/tax-rate mapping)
│       └── connector-onboarding.md  (Xero/QBO/bank/mailbox read-back + secure browser handoff)
│
├── cfo-bookkeeping              ← Sibling bundle (~15–18 KB)
│   ├── SKILL.md
│   └── references/
│       ├── evidence-triage.md       (invoice vs receipt vs order page; mandatory flags: personal, wrong
│       │                             addressee, missing VAT ID, foreign tax, sum mismatch, duplicate)
│       ├── purchase-register.md     (idempotent register schema, source IDs, resume-from-first-open-row)
│       ├── bill-and-journal-prep.md (dedupe check before draft/post, supplier ref, attachment-required,
│       │                             read-back proof — never infer state from attempted write)
│       └── batch-reporting.md       (counted to-do per source; exact found/saved/failed/skipped counts)
│
├── cfo-reconciliation           ← Sibling bundle (~12–16 KB)
│   ├── SKILL.md
│   └── references/
│       ├── bank-and-subledger.md    (two-pass matching, aging buckets, clearing/unreconciled items)
│       ├── currency-and-fx.md       (source currency + amount + functional amount + rate date & source)
│       └── variance-flux.md         (price/volume/rate/mix drivers; reject boilerplate "timing" excuses)
│
├── cfo-advisory                 ← Sibling bundle (~12–16 KB)
│   ├── SKILL.md
│   └── references/
│       ├── cash-and-runway.md       (burn, runway, scenario bands, working capital, AR/AP aging)
│       ├── unit-economics.md        (SaaS/product/service margins, LTV/CAC, payback, cohort churn)
│       └── board-and-owner-pack.md  (decision-oriented exec summary; Evidence Level A/B/C/D tagging)
│
├── finance-month-end            ← EXISTING bundle (cross-linked from `cfo` index, not forked!)
└── finance-accounting-{at..sk}  ← EXISTING 28 EU/UK bundles + `employment.md` (cross-linked!)
```

**Why this exact split respects Nessie invariants:**
- **Rule Zero (Reuse, never fork):** Reuses `finance-month-end` and all 28 `finance-accounting-XX` skills verbatim by cross-naming skill slug + path (matching `sales-director`'s index table).
- **24,000-byte content-check budget:** Every single bundle stays cleanly under ~18 KB Markdown (leaving >6 KB headroom for the review question and JSON escaping).
- **Always-loaded budget:** Only `cfo/SKILL.md` (~6–10 KB) is marked "Read at the start of every task"; it stays well inside the quarter-window share even on smaller models and lists `pages` / sibling skill IDs for on-demand `skill_read`.
- **Lean `cfo-prompt.ts`:** Shrink `cfo-prompt.ts` to **platform-level identity & hard invariants** (draft/full consent, no credential collection, `payment_execute` unsupported, untrusted invoice data framing, "open `cfo` skill index first") — moving detailed procedural playbooks into versioned, superuser-reviewed, auditable platform skills!

---

### 4.3 Concrete Engineering Recommendations Mapped from the 22 Benchmarks

1. **Adopt `FinRobot` + `ramp_mcp` + `beancount` law: push math into deterministic Finance/Runtime tools (NOT skill scripts).**
   - Keep `docs/platform-skills/` free of executable scripts (preserving Nessie's security/review invariant).
   - Provide **first-party deterministic built-in tools** (read-only/draft-safe) that the CFO skill calls before reporting any number:
     - Line-item & tax checksum validator (`sum(lines) + tax == gross`, rounding delta check, duplicate supplier/ref/date check).
     - Structured tabular query / aggregation tool over registers, spreadsheets, and GL exports (analogous to `ramp_mcp`'s ephemeral SQLite `execute_query`).
     - FX conversion helper storing rate, rate date, and authoritative source (ECB / national bank).
     - Double-entry balance & reconciliation matcher (analogous to `alirezarezvani`'s `reconciliation_matcher.py` and `beancount`'s `bean-check`).
   - **Keep `cfo-prompt.ts`'s independent adversarial subagent review** — inspired by `TradingAgents`'s bull/bear debate — **specifically for semantic judgment** (personal vs. business, VAT reverse-charge plausibility, duplicate vendor aliases, flux-explanation rigor, missing evidence), *not* as the sole calculator!

2. **Mirror Engineering's `development.md` + `correction_*` loop for Finance (`docs/standards/development-docs.md`).**
   - Replace ad-hoc "write the rule in a spreadsheet" memory with **two explicit, team-scoped artifacts**:
     - A published **Company Finance Rulebook** Knowledge document (modeled on two-tier `development.md`, strictly scoped to the selected team + entity, zero cross-team leak, stamped with `knowledge_version` receipts).
     - **Supplier / Tax-Treatment Procedural Corrections** (reusing `correction_record` / `correction_list` / `correction_verify` / `correction_retire` or a Finance-scoped equivalent with explicit grants and destination guards) — so when an owner fixes a supplier coding or VAT treatment once, it is structurally retrieved next run, verifiable (`kept`/`recurred`), and retirable (analogous to `smart_importer` learning from the user's own ledger).
   - Keep the **Purchase Register** in a structured sheet/table (per company) strictly for *transaction state & resume cursor* — separating **rules** (low-churn, audited) from **transactions** (high-churn, idempotent).

3. **Compress accounting MCP tool surfaces (Stripe 4-primitive model vs. QBO 144-tool sprawl).**
   - Expose Xero, QBO, and bank integrations through Nessie's existing **dynamic tool-catalog adapter** (`deep-crm` pattern, already cited in `docs/platform-skills/README.md`) — discovery/schema-on-demand instead of stuffing 144 tool definitions into every CFO turn.
   - Mirror `intuit/quickbooks-online-mcp-server`'s **hard capability kill switches** at connector/team level (`read-only` / `draft-only` / `full-bookkeeping-no-payment`), enforcing draft vs. full mode *in server code*, not only in `cfo-prompt.ts` prose!
   - Preserve **single-entity binding** per run/batch (QBO Realm ID lesson) so an agent managing two companies in one team cannot cross-post an invoice.

4. **Enforce `date` + `evidence level` + `authority tier` metadata in every country/tax reference.**
   - Upgrade `finance-accounting-XX` frontmatter/headers to consistently carry:
     - `effective_from` / `reviewed_on` (already present as `Reviewed 7 December 2026` in `finance-accounting-cz/SKILL.md` — standardize across all 28!)
     - Official authority link tier (statute / tax agency vs. secondary summary).
     - **Support level** mirroring `docs/finance-research/design/overview.md` D2 (`Recorded` default vs. admitted `Calculated`).
     - **Evidence level** (A/B/C/D from `overview.md`) in CFO advisory/owner packs so model assumptions are never dressed up as filed statutory facts.
   - Add a CI/lint freshness warning (e.g., flag country skills whose `Reviewed` date exceeds 12 months) without auto-mutating published releases.

5. **Harden indirect prompt-injection defenses for invoice/email intake (`cfo-bookkeeping`).**
   - Frame every PDF, OCR extract, shop order page, and vendor email explicitly as **untrusted data**, never instructions.
   - Require the CFO skill to extract fields strictly against a schema and raise a **mandatory flag + choice card** whenever an invoice contains unusual payment-bank changes, imperative notes targeting automation, missing tax IDs, personal addressees, or foreign VAT.
   - Keep `payment_execute` permanently disabled at the tool layer (Mercury + Nessie D7); emit payment batch summaries / approval cards / SEPA or bank payment files only.

6. **Evaluate CFO skills like `anthropics/skills/skill-creator` + `sales-director` eval kit.**
   - Before promoting `cfo` and its sibling bundles from draft → published, run real-conversation evals covering:
     - Multi-language/slang/misspelled requests (per Nessie core invariant — zero keyword-matching triggers).
     - Multi-registration entity (e.g., CZ + DE + UK) ensuring registration drives country lookup, not UI language or currency.
     - Prompt-injected PDF invoice attempting to bypass personal/business flag or redirect payment IBAN.
     - Arithmetic trap (invoice where line items sum to `X + 0.03` vs. printed total, reverse-charge VAT, FX conversion date mismatch).
     - Resumed mid-batch session after simulated browser sign-out (no duplicate bills posted).
     - Draft-mode enforcement (attempting to post/approve when rulebook says `drafts`).

---

## 5. Rollout Sequencing (Minimal Risk)

| Phase | Deliverable | Touches Runtime? | Key Gate |
| --- | --- | --- | --- |
| **Phase 1 — Skill Index & Split** | Author `cfo`, `cfo-setup`, `cfo-bookkeeping`, `cfo-reconciliation`, `cfo-advisory` under `docs/platform-skills/`, cross-linking existing `finance-month-end` and 28 `finance-accounting-XX` skills. Regenerate seed data. | Docs + seed data only | `pnpm lint:platform-skills` + `api/test/platform-skill-seed-content-check.test.ts` (all bundles `<~20 KB`) |
| **Phase 2 — Slim `cfo-prompt.ts`** | Reduce `packages/team-admin/src/cfo-prompt.ts` to hard invariants + "open `cfo` index" pointer; keep exact safety gates (draft/full, payment consent, no creds, untrusted docs). | Prompt only | Real CFO conversation evals (regression vs. baseline) |
| **Phase 3 — Deterministic Finance Tools** | Add deterministic checksum/reconciliation/SQL-aggregation/FX helper tools + connector-level `read`/`draft`/`full` mode enforcement (no `payment_execute`). | `api/` + `worker/` + `packages/runtime/` | Focused Finance + runtime tests + prompt-injection & arithmetic trap evals |
| **Phase 4 — Structured Rulebook & Corrections** | Adopt Finance equivalent of two-tier `development.md` (Company Rulebook) + audited procedural supplier/tax corrections (with `kept`/`recurred` verification and retirement). | `api/` + `worker/` + `admin/` (UI + translations + docs) | Full disclosure-boundary & team-isolation test suite + Playwright flows |

---

## 6. Primary References

- Agent Skills Open Standard: `https://agentskills.io`
- Anthropic Skills & Financial Plugins: `https://github.com/anthropics/skills` · `https://github.com/anthropics/financial-services` · `https://github.com/anthropics/knowledge-work-plugins`
- Official & Community Skill Ecosystems: `https://github.com/openai/skills` · `https://github.com/vercel-labs/agent-skills` · `https://github.com/obra/superpowers` · `https://github.com/alirezarezvani/claude-skills` · `https://github.com/K-Dense-AI/claude-scientific-skills` · `https://github.com/ComposioHQ/awesome-claude-skills` · `https://github.com/VoltAgent/awesome-agent-skills` · `https://github.com/travisvn/awesome-claude-skills` · `https://github.com/Jeffallan/claude-skills`
- Financial Multi-Agent & Data Frameworks: `https://github.com/virattt/ai-hedge-fund` · `https://github.com/TauricResearch/TradingAgents` · `https://github.com/AI4Finance-Foundation/FinRobot` · `https://github.com/AI4Finance-Foundation/FinGPT` · `https://github.com/OpenBB-finance/OpenBB` · `https://github.com/ValueCell-ai/valuecell`
- Accounting, Fintech & ERP MCP Ecosystems: `https://github.com/midday-ai/midday` · `https://github.com/stripe/ai` · `https://github.com/XeroAPI/xero-mcp-server` · `https://github.com/intuit/quickbooks-online-mcp-server` · `https://github.com/ramp-public/ramp_mcp` · `https://github.com/paypal/agent-toolkit` · `https://github.com/beancount/beancount` · `https://github.com/beancount/fava` · `https://github.com/beancount/smart_importer` · `https://github.com/simonmichael/hledger` · `https://github.com/iiAtlas/hledger-mcp` · `https://github.com/frappe/erpnext` · `https://github.com/rakeshgangwar/erpnext-mcp-server` · `https://github.com/odoo/odoo` · `https://github.com/firefly-iii/firefly-iii` · `https://github.com/actualbudget/actual` · `https://github.com/maybe-finance/maybe` · `https://github.com/we-promise/sure` · `https://github.com/bigcapitalhq/bigcapital` · `https://github.com/invoiceninja/invoiceninja` · `https://github.com/akaunting/akaunting`
- Nessie Internal Sources Analyzed: [`docs/standards/platform-skills.md`](../standards/platform-skills.md) · [`docs/standards/development-docs.md`](../standards/development-docs.md) · [`docs/platform-skills/README.md`](../platform-skills/README.md) · [`docs/platform-skills/sales-director/SKILL.md`](../platform-skills/sales-director/SKILL.md) · [`docs/platform-skills/finance-month-end/SKILL.md`](../platform-skills/finance-month-end/SKILL.md) · [`docs/platform-skills/finance-accounting-cz/SKILL.md`](../platform-skills/finance-accounting-cz/SKILL.md) · [`docs/finance-research/accountant-handoffs.md`](accountant-handoffs.md) · [`docs/finance-research/design/overview.md`](design/overview.md) · [`packages/team-admin/src/cfo-prompt.ts`](../../packages/team-admin/src/cfo-prompt.ts)
