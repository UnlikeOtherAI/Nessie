# Site Agent Toolbox integration map

Status: draft setup only, 17 October 2026. The browser connection, execution
tools, specialist conversation, UOA activation and trial are **not live**. A
saved draft creates no billable subscription and does not consume a trial.

## Product boundary

The owning surface is Admin → Site agents in the selected team. It lists
installations, creates a draft with its own agent, edits its product-specific
instructions and exact HTTPS origin, and removes the draft and agent together.
The public `/site-agents` page explains the intended product and pilot status.
The ordinary Agents list, detail, update and delete routes do not expose or
manage installation-owned agents. Direct ordinary channel binding also refuses
a guessed installation agent ID. No agent-facing site tools have been registered.

Each installation is one product, one site agent and one future UOA billable
unit. The selected team is the data boundary. The team administrator may
manage drafts; an ordinary member cannot use draft setup as an agent or tool.
Instructions in the draft are product-specific and must later be versioned and
tested before they change a live agent. The team specialist must have its own
admin-only chat doorway in this same surface; no such chat is active yet.

## Reuse points found in the repository

| Concern | Existing owner | Site agent integration |
| --- | --- | --- |
| Human identity and team | UOA SSO and live entitlements | Keep the stable subject and selected team; no parallel user table or role source |
| Agent record and removal | `@nessie/team-admin` `createAgentRecord` / `deleteAgent` | Draft creation and removal use these shared paths |
| Ordinary agent reach | `@nessie/db` visibility and `@nessie/runtime` access | Exclude installation-owned rows from generic reads and writes |
| Run loop, tool policy and event ledger | `worker/`, `packages/runtime/`, `api/src/mcp/` | Future provider must expose scoped tools only to its own installation agent |
| Browser execution | Existing Browserbase/Playwright remote driver and executor protocol | Keep a separate embedded driver mode and reconcile effects before switching |
| Billing and inference | UOA recurring add-ons, UOA credits and Ledger | UOA must own per-resource subscription, trial, invoice and proration authority |
| Public product site | `web/` page registry | `/site-agents` in the existing public site |

The private `@nessie/site-agent-browser` package is an unconnected contract
prototype. It has no model client and no general JavaScript evaluation. Its
inspect/click/fill outcomes say observed or dispatched, never that a business
effect committed. There is no ticket issuer or gateway to authenticate it yet,
so no installable snippet is offered in Admin.

## Billing contract needed before activation

The current UOA recurring-add-on V1 contract identifies an offer and a
subscription; it cannot identify an individual site installation or enforce a
site trial. UOA needs an authoritative resource identity and team/site trial
ledger that survives cancellation and deletion, a one-use activation flow,
resource-specific cancellation and entitlement, and a quote for the prorated
first paid interval to the existing team invoice date. Inference remains
separately billed during the 14-day trial. See the detailed
[pricing plan](plans/2026-10-17-site-agent-toolbox-pricing.md).

The site key cannot be a disposable installation or agent UUID. It must come
from an ownership-verified canonical site identity and account for alias
origins. Creating a draft does not reserve a new trial. At activation UOA must
atomically decide eligibility and record consumption; deleting and recreating
the draft must return the already-used answer. Nessie must check the live UOA
resource entitlement at dispatch, not infer it from a local `active` flag.

## Release gates still open

- Authenticated customer-backend bootstrap, trusted issuer/JWKS validation,
  one-use connection tickets, origin validation, lease fencing and revocation.
- A broker that journals writes, limits frames and queues, and routes only to
  the authorized installation agent; independent result verification.
- WebMCP provider, bounded semantic observer, component adapters and the five
  framework fixture suite. The current browser package is not a conformance
  implementation or a measured performance result.
- A team specialist with admin-only conversation placement and tested
  instruction-refinement workflow; installation connections and snippets.
- UOA resource/trial/invoice producer contract and live Stripe catalog
  authority. The current Stripe catalog rows are inactive and test-mode.
- Focused backend tests, headless Admin/public UI screenshots, security and
  recovery tests, load measurements, and a controlled pilot.

The isolated Admin draft fixture at `admin/e2e/site-agents/` covers empty,
returning, create, detail, denied and no-team presentations at desktop and
phone widths. Its API is stubbed and it does not prove a live billing or
customer-site connection. Run `node admin/e2e/site-agents/capture.mjs` with
`SITE_AGENTS_SCREENSHOTS` pointing outside the worktree and the worktree's
resolved dev ports available.
The focused `test:site-agents` Turbo gate checks real database draft ownership,
team scope, retries, synchronized instructions and removal, plus the ordinary
channel-binding refusal. Export `DATABASE_URL` for a dedicated migrated test
database so the database case does not skip.
The public page render check is `node web/e2e/site-agents/capture.mjs`, with
`SITE_AGENTS_WEB_SCREENSHOTS` outside the worktree and the web dev server
running at `SITE_AGENTS_WEB_URL` (default `http://127.0.0.1:5173/site-agents`).

On 17 October 2026, the isolated Maxis test database applied all 627 migrations,
and the focused `test:site-agents` Turbo gate passed its real database lifecycle
case and channel-binding refusal. Headless Chrome captured and visually checked
the public page at 1280 px and 390 px with explicit trial-inference copy. The
Admin screenshots and create/edit/delete fixture were also checked at those
widths earlier in this worktree. These are fixture results, not a live customer
installation or UOA billing proof.

Do not represent the draft path as a working site connection or begin billing
until the above contracts and their independent tests pass.
