# Native Finance agent reads, source retirement and recovery

Section 15 adds real worker read/recovery handlers and an API-owned adapter. Their global catalog and production dependency wiring remain withheld. No native financial effect, legal issue, customer message, bank execution, public share or retained-card route is enabled by this source change.

The machine-only owning interface is the worker builtin dispatcher. The proposed contextual entry is an explicitly granted Finance agent in a live selected-team conversation, using exact references from Finance. Parent integration must provide that doorway and verify it before offering these tools. The in-process adapter is required; no service actor, HTTP serialization of an opaque delivery handle, Xero connector or mock source substitutes for it.

The [conversation qualification](finance-ai-services.md#native-source-qualification)
records the missing aggregate selector and the privacy checks needed at the reply and later-use boundaries.

## Supported source and tool contracts

finance_native_read accepts only:

- A document with exact ledgerId, documentId and invoice/credit kind. It calls createFinanceNativeReadService.getDocument and projects immutable commercial evidence. It withholds the current reviewed association, balance, read coverage, current CRM profile and file bytes. Historical bill-to evidence and the immutable economic debtor remain historical.
- An issuer configuration with exact ledgerId, issuerId and version. It calls readFinanceNativeIssuer for that version. Missing commercial facts remain missing; issueReadiness remains unavailable.

finance_native_recover accepts ledgerId, key and original action. It calls recoverFinanceNativeOperation and returns the original immutable receipt under a separately current view grant for the action's resource. It performs no mutation, key replacement, allocation or issuance. A missing committed source refuses. That refusal makes no assertion that the original command was unaccepted.

Both handlers require the actual branded ConsumedSourceSink, exact run/agent/tool/channel/thread placement and the canonical API preparation closure. They consume the opaque source delivery before reading protected content and recheck it after serialization. Neither a source descriptor, group grant, caller authority boolean, sink-shaped object nor a later login reconstructs that closure. Canonical native admission still checks current sponsor and agent policies, explicit exact tool grant, selected-team UOA standing, rollout and persisted live run origin.

The new operation_receipt variant pins the complete immutable receipt: ledger, original key/action, operation ID, result ID, input hash, human subject and agent attribution, sequence and known/effective timestamps. It verifies the ledger's selected team and the matching append-only event. Its access distinction is explicit:

- original_action uses the original action requirement, including admin/create/assign/link/revoke. Original human/agent attribution must match the operation. It adds no view prerequisite.
- view is a new read admission for the current viewer. This can reopen a retained reference, but never renews the original effect's authority.

Document, issuer configuration and finite ledger-prefix sources retain their existing semantics. Historical prefixes never become current; moving current snapshots still retire after any later event. No source descriptor grants legal issue or proves customer availability.

## Original effect handoff remains blocked

prepareFinanceNativeCommittedSource(db, actor, receipt, originalPreparedAccess, { runId }) compares every receipt field with stored committed evidence, verifies original attribution and uses the exact original access closure under the original action. It returns a process-local delivery capability for the real worker sink to consume. It cannot create an operation or admit a precommit placeholder.

The pinned core calls access.recheckDelivery before a new operation exists. It therefore cannot yet accept an agent effect using this committed-only source. Parent integration must provide a cohesive kernel handoff: admit the original action without claiming output evidence before commit, preserve that exact prepared access, commit through executeFinanceNativeMutation and the section-16 authority fence, then consume the genuine committed source before any success/error content or retained card enters output. Do not remove the existing refusal or supply a receipt-shaped precommit fallback. Mutation tools remain absent.

The action-to-requirement map is exported as financeNativeOperationRequirement from the owned source schema. Parent should make the core's financeNativeRequirement reuse it, avoiding two independently maintained maps. This worker did not edit the shared access service or core transaction kernel.

## Retirement and explicit fresh reads

Native tool results enter the existing sink and context-source-receipt framework. The existing authorizeContextSources hook revalidates their exact admitted versions before retained provider input. Source rejection stops provider dispatch; a serialized context tag is provenance only.

After sink/process capability loss, the old version cannot reopen in a fresh sink. Explicit recovery is a new read request, prepared from the current actual actor and admitted to the new run's real sink. It creates a new observation/admission ID. It never relabels old bytes, rebinds an old source to the new run, reinstates a retired handle or rewrites earlier financial/context evidence. Start from the new independently admitted turn; automatic same-run context pruning or predecessor rewriting is not supplied.

The authored restart case simulates capability loss with a fresh sink and serialized tags, uses the actual context-source authorizer before a recording provider boundary, and then calls the real worker tool and API adapter again. It does not launch a second operating-system process or make a provider request. Actual process exit/restart and the full agent loop remain parent verification work.

Held success or failure never renews authority. Policy/tool/run/original withdrawal retires the held delivery; the handler emits a fixed structural refusal without private diagnostics or a claim of non-acceptance. Append-only operations and failed evidence remain intact.

## Retained cards are a separate admission

reopenFinanceNativeRetainedOperation(db, currentActor, input) is a read-only human service seam around the existing canonical recovery service. A card retains only ledger/key/action references. Its opener supplies their own current authenticated actor and view policy. Original admin/create authority, the original source admission ID and a newly healthy login do not reopen the original capability.

No retained-card route, automatic card post or new financial card renderer is registered here. Owner 14 must bind this seam to the real authenticated transport if a supported card surface is integrated. Issuer download and recovered receipt remain customerAvailability:not_asserted.

## Parent integration

Add these package subpaths, with types pointing at src and default at dist:

- @nessie/schemas/finance-native-agent -> finance-native-agent.ts / finance-native-agent.js.
- @nessie/runtime/finance-native-agent -> finance-native-agent.ts / finance-native-agent.js.

Existing finance-native-source exports remain in use; no new root barrel export is needed. The source module now also exports loadFinanceNativeSourceEvidence for the trusted postcommit adapter.

API createFinanceNativeAgentAdapter(db) implements FinanceNativeAgentAdapter: prepareRead(actor, request, { runId }) and prepareRecovery(actor, request, { runId }) return { delivery, read(), recheck() }, with the exact FinanceNativeAgentResult union. These closures must remain in process. ExecutionDependencies and BuiltinToolRuntimeContext accept optional financeNativeAgent; createBuiltinToolExecutor carries it into the actual dispatcher. Parent must wire API startup/embedded-worker creation and the worker dependency chain. Standalone replicas have no supported adapter transport yet and remain unavailable.

worker/src/run/finance-native-tools.ts exports FINANCE_NATIVE_READ_TOOL, FINANCE_NATIVE_RECOVER_TOOL, FINANCE_NATIVE_TOOL_DESCRIPTORS, FINANCE_NATIVE_TOOL_INPUT_SCHEMAS, runFinanceNativeTool and dispatchFinanceNativeTool. Use the exported strict input schemas for catalog parameter derivation. tools.ts registers the two handlers. The global registry/catalog is deliberately unchanged. Before offering them, parent must register truthful definitions/category through the existing catalog, preserve requiresExplicitGrant plus the canonical native policy check for every agent, and run the actual doorway/recovery flow. There is no new UI namespace in this section; any new catalog category shown to people needs central locale registration in all seven languages.

Multi-resource inventory, current association metadata, settlement detail, raw file/artifact output, arbitrary diagnostics and complete aggregate/schedule sources still lack supported receipt chains in these tools. Keep those paths unavailable. The existing finite-prefix metadata alone is not aggregate permission or complete economic coverage.

Parent owns package/barrel/Turbo/focused-catalog wiring. Add a bounded test:finance-native-agent task selecting the owned schema, runtime, worker and API files below, ordered worker before API. Also retain test:finance-native-disclosure and current authority, context-source dependency, requested-share, original-login revocation and finite-prefix regressions. Add the guide's signpost to AGENTS.md when integrating the tool surface.

## Authored evaluations and actual checks

Authored, explicitly unexecuted:

- packages/schemas/src/__tests__/finance-native-agent.test.ts: strict exact queries, unsupported source/authority shapes, full receipt identity and independent original/view actions.
- packages/runtime/test/finance-native-operation-source.test.ts: exact tenant/key/action query, complete attribution/event pin, independent revoke/view requirements, missing and inconsistent evidence. Its fake asserts the full query; it is not PostgreSQL evidence.
- worker/src/run/finance-native-tools.test.ts: actual handler registry boundaries, absent effect/output tools, invalid shapes and unavailable-adapter refusal.
- api/test/finance-native-agent-db.test.ts with its owned fixture: real worker/API reads, source-tagged context rejection after sink loss, explicit fresh observation, held policy/tool/run/credential withdrawal, exact response-loss receipt readback, no second operation, original action without a view prerequisite, and separately current human retained-card reopening.

The API cases require the exclusive migrated clients_finance database and both corrected native candidates. They retain all synthetic accepted operations. Their synthetic raw issuer operation is identified as a disclosure fixture; it proves no production kernel acceptance, legal issue or customer transmission.

Only bounded TypeScript syntax transformation, the unchanged repository ESLint configuration on owned files relative-source import resolution and git diff whitespace/source review ran on Minis. No install, package test, Turbo task, build, typecheck, Prisma generation, database, server, browser, native build, SSH workload or provider request ran here. Maxis must execute the authored suites through Turbo with DATABASE_URL exported, TZ=UTC, the hosted test encryption ring and reserved resources. The worker rebuild is parent-owned before any runtime use. Package/DB/user-flow/process-restart acceptance remains unclaimed.

## Self-review

The implementation retains one source/sink framework and the actual canonical Finance services. It stores no UOA profile or membership copy and seeds no grants. Immutable receipt recovery cannot repeat a financial effect. Original-action output cannot borrow an independent view grant, and later card reads cannot borrow the original action. Source/schema shape does not create authority.

Remaining integration blockers are concrete: shared subpaths and dependency injection; global catalog/category/locales; kernel precommit/postcommit handoff plus the authority serialization fence; unsupported aggregate/file/artifact/legal chains; automatic same-run context recovery; separately reachable retained cards; actual package/DB/agent-loop/process-restart verification. Source implementation does not satisfy central acceptance or enable native issue.
