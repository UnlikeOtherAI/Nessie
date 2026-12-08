# Native issuer and numbering surface

The settings page shows loading while the configured issuer is being read or its form is being initialized. A failed read exposes Load current details for retry. A refused read shows the access notice.

Section 09 supplies the issuer setup surface and exact request recovery. It does not enable issuance. The owning surface is native Finance → Issuer and numbering at /finance/live/issuer. The in-context doorway belongs on the native Finance home and beside a draft’s missing issuer setup, composed by owner 13. Neither doorway nor route registration is changed in this tranche.

## Parent wiring

- Import FinanceNativeIssuerPage from admin/src/components/features/finance/native-issuer/index.ts. Its optional gateway prop has type FinanceNativeIssuerGateway. Without a gateway, or outside current Finance page admission, the page displays unavailable and performs no reads or writes. The normal app imports no fixture.
- Construct createFinanceNativeIssuerGateway(api, inventory) from admin/src/facades/finance-native-issuer/index.ts using the ordinary selected-team useApiClient client. The required inventory argument is an authenticated bounded canonical series reader returning at most 100 FinanceNativeSeries rows. There is no series inventory route at the pinned core/API14 revision; do not substitute an empty success or mock. The table labels its result as bounded and makes no completeness claim. Parent must supply the inventory seam before accepting the series inventory flow.
- The factory now consumes owner 14’s exact FinanceNativeTransportContextSchema from c2b97b58c2e65f326490465ae029c55df7eb93eb. Parent must integrate that tranche and register the browser/API-only @nessie/schemas/finance-native-transport subpath. No source from another checkout was copied or edited. GET /api/finance/native/context maps admitted finance_issuer/view to read and finance_issuer/admin separately to configure and series creation. Other Finance actions, roles and the absence of Xero never grant either. effects: unavailable and customerAvailability: not_asserted never become readiness claims.
- Exact HTTP calls are GET /issuer?ledgerId, PUT /issuer, POST /series, and GET /operations/:key?ledgerId&action under /api/finance/native. Issuer responses parse the nullable core state; writes parse the immutable mutation result; recovery parses the original recovered operation. ApiClient unwraps the ordinary data envelope. Recovery never resubmits an operation. Exact retry uses the same retained key and content under current administration permission; this allows the existing kernel’s replay without adding a view prerequisite to writes.
- Add financeNativeIssuer to admin/src/i18n/namespaces.ts and import/map each locale’s owned financeNativeIssuer.json in its catalog.ts. All seven files contain 129 matching leaf keys and matching interpolation variables. This worker does not edit shared catalogs or existing finance copy.
- Register these focused admin scripts and matching Turbo/catalog entries centrally: test:finance-native-issuer → node scripts/run-tests.mjs unit test/finance-native-issuer.test.ts; test:ui:finance-native-issuer → node scripts/run-tests.mjs ui test/finance-native-issuer-ui.test.tsx; test:e2e:finance-native-issuer → node e2e/finance-native-issuer/run.mjs. The two rendering/browser tasks remain local-only and must not enter CI or the ordinary unit command. Package checks use Turbo with DATABASE_URL exported under the existing testing standard.

No Prisma model, SQL candidate, canonical migration, action enum, shared barrel, package manifest, Turbo file, router, FinancePage or central acceptance record changes here.

## What the person can edit

Business identity, address and registration rows are independent from UOA people/team identity. No human name, avatar, email or membership is written as Finance identity. Commercial issuer contact is explicitly entered business evidence. Missing identity, issuing country, establishment country, currency, tax status, validity dates and policy remain missing. The form never derives an establishment or owner country from an operator, address, organisation or issuing country.

The Tax and rules tab uses the actual versioned GB/CZ catalogue for explicit human rule selection. Stable policy identifiers are never presented as controls. Saving unsupported intent does not admit it for issuance. The copy states the bounded 2026 completed domestic B2B ordinary nonregistered/standard-VAT envelope; Northern Ireland, other regimes, legal forms and unsupported tax-point choices remain identified as unsupported. Unknown interval ends and explicitly open intervals remain distinct.

UK tax-point evidence is deliberately **not captured on this page**: no authenticated policy-evidence intake exists at the pinned base. A new policy stays missing/refused; a UUID field, checkbox or download cannot establish it. Existing retained evidence references survive edits and are never displayed as proof of legal acceptance. The dated policy can be edited only when an existing reference is present, and issue admission must still validate its actual evidence and dates. Parent must bind a genuine evidence workflow before accepting a new standard-VAT UK setup journey; this source does not claim that journey complete. Existing noneditable accounting-responsibility references are preserved, never invented. Legal-lifecycle responsibilities and customer availability remain owner 07’s separate evidence chain.

Invoice and credit-note series share the existing core schema and fixed no-reuse numbering policy. Prefix and first number are explicit; there is no numeric default. Values above JavaScript’s safe integer range remain exact strings through storage, request and readback. Creating a series allocates no invoice number and creates no customer document.

## Exact attempts, CAS and continued work

The local buffer uses the shared useDraft primitive and current principal/team/API-origin storage boundary. Each original issuer.configure or series.create command is parsed, retained in a separate immutable per-key journal, persisted and read back before dispatch. Competing tabs cannot replace another journal key’s content. A separate exact receipt entry protects acceptance when the ordinary buffer is later replaced. The visible history holds the latest 100 requests, while the per-key journal retains every older original request/receipt. Restored receipts require live original-key reconciliation before acceptance is presented or the attempt is finalized. Local storage is intent and recovery data, never authority.

After a response, validate original ledger, action, key, result and the exact finance-native-command-v1 SHA-256 commitment. The browser encoder follows the landed canonical sorted-object JSON contract; the unit evaluation compares it with an independently spelled canonical envelope and Node SHA-256. Parent may move that shared encoding into an audited browser-safe subpath later; this tranche does not rewrite the kernel. Preserve array order and exact decimal/sequence strings.

Accepted receipt storage precedes every current-state refresh. Failed current reads keep the original receipt and original command. After fresh issuer readback, clear only fields that still equal the submitted form; later edits remain. An unknown outcome blocks new keys. Read-only recovery needs current view, independently of administration permission. A same-command retry needs current administration; it never replaces the key or content. A recovery error does not establish absence; a same-key retry can still use the kernel’s idempotent replay under its own current action authority.

A stale configuration/series response first requires original-outcome reconciliation. Only an authoritative absent receipt together with the definitive refusal permits explicit review against current details. That step archives the original request and overlays only touched fields on the latest version. A null receipt alone does not prove that an outstanding request cannot commit. Key collisions remain blocked. The server remains the CAS and one-operation authority.

A central first-setup edge remains explicitly blocked: simultaneous clients can receive ledger:null, choose different fresh ledger/issuer IDs, and race the team-ledger uniqueness constraint. The losing namespace receives scope_not_found; recovery of that namespace also refuses. This source retains the exact attempt and offers current read/exact retry, but cannot truthfully call that unknown namespace absent or silently switch it to the winner. Parent must supply a canonical first-setup identity reservation or a scoped authoritative refusal/rebase contract before accepting cross-device first-setup continuation. This is separate from the implemented same-ledger version/series conflict recovery.

Reads use the existing short-lived Finance page reader and retire on team, session, visibility, coverage or lease boundaries. The page remounts its editor on admission identity changes; late team results cannot populate the replacement view. Current view loss masks retained configuration/series values. Administration-only first setup and same-key replay do not gain an extra view prerequisite. There is no role/default grant, connector prerequisite, client cache grant or fabricated human carrier.

## Authored evaluations — UNEXECUTED here

| Evaluation | Cases |
| --- | --- |
| finance-native-issuer.test.ts | Missing facts, actual GB/CZ policy pins, unsupported saved intent, invalid dates/country, unknown/open VAT intervals, retained evidence, touched-field rebase, bigint boundaries, independent commitment oracle, altered receipt rejection, restore scope, actual API14 action mapping, all seven locales |
| finance-native-issuer-ui.test.tsx | First setup, pre-dispatch journal, response loss, view-only recovery after admin loss, accepted receipt/current-read failure, later edits during held save, stale CAS reconciliation/rebase, storage quota refusal/recovery, two competing local keys, view loss and retired-team response |
| e2e/finance-native-issuer/run.mjs | Real component inside local navigation providers at 1280/390, first/returning/view-only/denied, identity/tax/series, lost-response view-only recovery, seven-language phone zoom and keyboard, overflow and external screenshot manifest |

The fixture is synthetic, separate from the product imports, and requires DEV plus VITE_NESSIE_FINANCE_NATIVE_ISSUER_E2E_FIXTURE=1. It makes no API calls, grants or live records. Parent starts a source-checked flagged Vite process on its reserved Maxis ports. Set FINANCE_NATIVE_ISSUER_BASE_URL to that local origin, FINANCE_NATIVE_ISSUER_SHOTS_DIR to an absolute directory outside every checkout and CHROMIUM_PATH when needed; run the headless local browser task. The runner never starts a server. Query switches include state=first|returning|viewOnly|denied, tab=identity|tax|series, locale and theme. The fixture exposes controlled loss/hold/competing-version functions for the focused journeys.

Before accepting delivery, parent must also click through the actual native Finance doorway and API14-backed setup/series/recovery flows, including independent grants, current UOA/pilot refusal, context retirement, unavailable inventory/evidence and preserved failed outcomes. Inspect desktop/phone output in all changed states and obtain independent screenshot review. A synthetic fixture does not replace that actual transport flow. Screenshots live outside Git and belong in the eventual parent PR as labelled Before/After pairs; this is a new page with no prior equivalent. No UI, API/DB or PDF execution is claimed here.

## Source self-review and worker limits

The worker’s assigned checkout is C:/Users/ondre/.t3/worktrees/Nessie/t3-26724785 on t3/finance-native-issuer-series. Initial status was clean at exact 37660de36560fa645cba1f03c2a42e2455a7389d before any edits. Changes remain within section 09’s new directories, dedicated evaluations, seven namespace files and this guide. ChatterBox was unavailable; no board acceptance is claimed.

Security review traced selected-team context, strict wire parsing, independent policy discovery, original-key/hash/result checks, scoped journal restore, current page lifetime and receipt-before-refresh ordering. Architecture review kept one issuer form and one series panel, shared navigation/header/help/form/table primitives and no new transaction kernel or identity authority. Brief review found no JSON editor, policy-code controls, Xero prerequisite, public links, customer messages, bank execution, invoice issue or default legal facts. Failure review added separate attempt/receipt journal entries after identifying competing-buffer overwrites, and preserved later local fields when a held response arrives.

Only bounded syntax, exact assigned-config ESLint and isolated source/catalog QA are authorized on Minis. No install, build, Turbo, Prisma generation, database, server, browser, native or remote heavy job ran. Package, database and UI suites above remain UNEXECUTED pending parent Maxis verification and the missing central wiring. The immutable-attempt storage is client-side recovery data, not an extra durable server store. There are no screenshots or generated binaries in this change.

Bounded worker result: 17 TypeScript/TSX files parsed with zero syntax diagnostics; the MJS runner passed node --check. Exact assigned-worktree ESLint rules passed across all 18 authored source/evaluation files with zero warnings/errors, resolving plugins from existing read-only installed tooling without installing or changing dependencies. Isolated catalog QA passed 7 locales × 129 nonempty matching leaf keys and interpolation variables; relative-import source QA found no missing local path. The longest authored code file is below 500 lines. These checks do not establish type correctness, package-test success, browser rendering or transport/database acceptance. Full pnpm lint:translations remains parent-owned because shared namespace registration is intentionally absent here.

## Concurrent first setup and canonical UUID locks

The integration service adds POST /api/finance/native/issuer/reconcile, accepting the full original
strict setup command. Current selected-team finance_issuer/admin authority and the original
commit fences are required. The service takes the same team-setup lock as configure and locks
ledger identities using PostgreSQL uuid::text. Command commitments preserve exact original text.

A different immutable team ledger or issuer proves namespace_rejected. Its response binds the
original key, ledger and complete command hash to canonical ledger/issuer/version metadata.
No commercial profile is returned. Without that immutable conflict the result is unresolved;
an absent receipt alone never authorizes abandoning an attempt.

The page retains losing attempts across a changed context ledger. Review latest explicitly
reconciles and validates the proof against the exact saved attempt and current issuer. It
archives the original and proof before resolving that local attempt, then preserves edited
fields on the canonical issuer. A later Save creates a new key; reconciliation submits no
replacement command. Same-ledger competing first issuer IDs use this path too.

Authored regressions cover two first-setup clients, unresolved versus rejected observations,
admin withdrawal, foreign scope, proof/hash substitution, retained cross-namespace history and
actual case-variant UUID lock waiters. Package/DB/mounted-browser execution remains pending
Maxis integration; bounded source syntax and exact-config lint do not establish race acceptance.

The native command/recovery transport compares UUID receipt identities using the
shared sameFinanceNativeId helper. PostgreSQL returns canonical lower-case UUID text;
that spelling must not turn a committed uppercase-UUID command into a delivery failure.
The complete command hash remains exact, so changing UUID spelling under the same key
is still an operation collision rather than a rewritten original intent.

A held setup-reconciliation response rebases the latest local buffer, not the form
snapshot captured when the check began. The original key and proof remain immutable.
A local-only mounted regression covers edits made while the rejection proof waits;
its execution remains part of the UI gate and is not ordinary CI coverage.

Actual unit execution found that explicitly present undefined business/address keys
broke strict command hashing. Partial form mapping now omits absent keys before the
strict schema parse, preserving JSON omission semantics without adding defaults.

The first-setup database regression now holds the actual canonical team-setup key
and proves both distinct-ledger requests are PostgreSQL lock waiters before release.
The shared race fixture also serves existing ledger/UUID waiter cases. The bounded
setup gate isolates those implemented paths without implying document lifecycle tests
passed.
