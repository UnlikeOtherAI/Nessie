# Native Finance access admission

This machine-only foundation supplies canonical admission for dependent native Finance services. It enables no user capability, tool or financial operation. The owning native issuer/invoice/credit/settlement/forecast surfaces and contextual doorways remain with their service/UI owners. P1 draft/books helpers and signatures are unchanged. No central acceptance case is marked complete.

## Public internal API

Source: [finance-native-access.ts](../../api/src/services/finance-native-access.ts).

- FinanceNativeRequirement is a discriminated resource/action union. The exact [matrix](../standards/finance-capabilities.md#native-operation-admission) uses finance_issuer view/admin; finance_invoice view/create/assign; finance_credit view/create; finance_settlement view/create/link/revoke; finance_forecast view/create.
- prepareFinanceNativeAccess(prisma, originalActor, requirement, runtime?) returns Promise<PreparedFinanceNativeAccess>. runtime is { runId: string } for the trusted runtime adapter. It is not model input or a grant.
- PreparedFinanceNativeAccess exposes readonly organizationId, teamId, sponsorUserId and requirement. consume(prismaOrTx) returns the original AuthorizedActionContext with current canonical human roles, or no roles for an agent actor. recheckDelivery(prismaOrTx) returns void after current admission and output checks.
- withFinanceNativeRead(prisma, originalActor, resourceType, work, runtime?) returns work's typed result after a view admission and a fresh consumption at success/error delivery. Agent source delivery refuses before work. A held attempt never refreshes its receipt to release an old result.
- requireFinanceNativeSourceDelivery(actor, delivery?) is an additional fail-closed disclosure guard, not an admission API. Structured agent output requires the exact process-local source receipt consumed by the real sink; a stamp or caller object grants nothing.
- FinanceNativeAccessError has reason, status (not_found/denied/unavailable), statusCode (404/403/503) and structural FINANCE_NATIVE_… message. scope_not_found is 404; authority_unavailable/disclosure_unrepresentable are 503; authority_denied, pilot_denied, policy_denied, approval_required, delegation_denied and tool_grant_denied are 403. No protected error payload is attached.

The preparation snapshots the original's authority and routing fields and retains only the existing opaque carrier. JSON/Zod parsing cannot supply it. prepareSavedActorHumanAuthority re-admits this same original before I/O. A delegated agent's sponsor is derived only through prepareDerivedActorHumanAuthority with the identical human scope. Consumption checks both original and sponsor, then reuses requireFinanceHumanAccess for canonical membership/role and the unchanged platform gate. UOA-bound calls require no local membership/profile mirror. Local installations retain their existing active local org/team checks.

Native policy removes ambient project/channel/tool scope. Sponsor policy uses the canonical human; agent policy uses the actual runtime agent with no sponsor roles and its exact native operation grant. The agent's live run, immutable authorizationOrigin, owning channel team, agent team/lifecycle and current explicit tool grant are rechecked on every consume. Caller IDs only select records to compare. A missing effective human, fabricated service actor, missing legacy run origin, cancelled/non-running run, foreign team or mismatched source refuses. An independently healthy later login cannot release an original revoked attempt.

## Owning transaction and delivery

Prepare outside transaction locks and network calls. For an effect, the owning service uses the returned selected organization/team in every record lookup, consumes after its own lock waits, consumes immediately before mutation and again before commit. Source permissions, document rules, exact decimal arithmetic, immutable evidence, revision/capacity fences and operation receipts remain that service's responsibility. A create grant does not admit a source read, send, payment, correction or allocation.

Recheck before returning protected success or failure details. The admission object is attempt-local and cannot be persisted as authority. Preserve committed operation receipts when output delivery fails; a later independently admitted caller recovers the accepted effect. Never delete uncertain work, replay under a successor's identity or infer not-applied from denial/expiry. This change adds no financial writer or recovery state machine.

Agent business admission and source delivery are distinct. The [native source adapter](finance-native-disclosure.md) now represents exact document/configuration/finite-ledger evidence through ConsumedSourceSink and retained context authority. Structured output without its consumed original receipt still refuses, and no agent tool is enabled by this source seam. Do not use consume alone to return metadata, amounts, records, errors or receipts into agent context. No team stamp or fabricated requester makes a document's full authority representable. Existing live requested sharing, destination limits and legitimate prior room history remain unchanged.

The existing approval evaluator still reports approval_required for an unsatisfied condition. Raw AuthorizedActionContext approval fields do not satisfy native business policy. Root must retain the real verified operation consent/card path before enabling a conditional operation. No automatic extra approval or Finance approval queue is introduced.

## Authored verification

[finance-native-access.test.ts](../../api/test/finance-native-access.test.ts) covers resource registration, invalid resource/action pairs, JSON/Zod/private-carrier loss, invalid team/effective-human/service scope and agent disclosure refusal before database work.

[finance-native-access-db.test.ts](../../api/test/finance-native-access-db.test.ts) uses the actual application-owned human admission, encrypted original custody and signed controlled UOA HTTP fixture from finance-authority.fixture.ts. The DB must be an exclusive migrated database whose name includes clients_finance. No human profiles or UOA membership rows are copied. Synthetic grants and the fixture tool key native_finance_fixture exist only inside disposable test records; no production tool is registered.

Authored cases cover:

- Native create without view or Xero/books prerequisites; unrelated operation grants refuse independently.
- Canonical UOA roles replacing copied owner claims, equal owner/admin bindings and independent pilot admission.
- Ambient project grants ignored; canonical deny/approval conditions preserved; native source outage differs from denied selected-team membership.
- Human-actor runtime delegates and agent-actor delegates retain their identities and need original sponsor, exact agent policy and current explicit tool grant.
- Missing/cancelled/mismatched run, missing sponsor, serialized carrier and forged team refuse.
- Admitted agent view without a supported consumed source receipt still refuses before protected output. Actual conditional source delivery has its own unexecuted integration cases.
- Held human success/error delivery refuses after original withdrawal or receipt expiry, without another HTTP request. A fresh same-original attempt recovers after expiry; a separate healthy later credential cannot release the revoked original.
- Human and agent effects wait behind a real PostgreSQL advisory lock. pg_blocking_pids proves overlap before receipt expiry, custody withdrawal or policy deletion. After the wait, consume refuses before a scoped synthetic project mutation; no remote request occurs under locks.

The synthetic project mutation is only a transaction sentinel. No invoice is issued, payment executed, customer contacted or live provider mutated. A direct helper test is not user-flow acceptance.

## Execution and integration handoff

Prepared worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-a913ad30. Branch: t3/finance-native-access. Initial clean HEAD: 256bba323ffa2c94d6d797c0cce097d0b6ab335a. Host: Minis, Windows. All writes stay in that worktree. ChatterBox tools are unavailable; no board identity was invented.

Bounded checks use the existing read-only TypeScript/ESLint installation outside the worktree. Native TypeScript transformation checks syntax only; ESLint checks only the four owned TypeScript files; git diff --check checks whitespace. No install, broad compiler, package/Turbo/DB suite, server, browser, native build, live issuance, payment, message, deployment or PR is run by this worker. No database or user-flow pass is claimed. The parent owns integrated runtime verification on Maxis.

Before runtime use, root must integrate:

1. Prisma PolicyResourceType additions and a forward migration for finance_issuer, finance_invoice, finance_credit, finance_settlement and finance_forecast, then regenerate the client. This worker owns only packages/schemas/src/governance.ts registration and does not edit Prisma/migrations.
2. The real policy form and effective-policy discovery with the matrix above. No seeded native grants. No policy/default/barrel/native-scope/root-gate files were edited here.
3. A focused Turbo task selecting api/test/finance-native-access*.test.ts and a catalog entry in focused-gates/clients-finance.md. The ordinary API test glob already discovers the files; there is no new executable task claimed before root wiring.
4. A reserved exclusive migrated clients_finance DB, DATABASE_URL, TZ=UTC and the existing hosted test encryption ring for actual focused API/schema runs. Confirm every database case executes rather than skips. Include the existing P1 Finance clients/drafts/books gates for shared-authority regression at integration.
5. Real authenticated service/user flows for each dependent enabled capability, including denied/unavailable/not-found and held operation recovery. Preserve the existing platform rollout. Agent source delivery stays disabled until precise supported source mapping, context retirement and retained-result reopening are implemented and verified.

All authored package/DB cases remain pending parent Turbo/DB execution. These internal APIs do not complete any of the central 117 acceptance cases.

Parent wiring adds the five Prisma resource enum values through a separate unapplied SQL candidate, plus test:finance-native-access and the focused catalog entry. It seeds no grants. Integrated Prisma generation, actual policy-form discovery and the Turbo/PostgreSQL cases remain pending.

## Paired programs

A paired credential acting for its person is admitted for views with
`finance_read`. With `finance_write` it is admitted for cash create, edit or
link only when the writer passes `{ pairedPreparation: true }`
([paired agents](../standards/paired-agents.md#finance)). Every other write
refuses `person_required`, a missing permission `agent_scope_missing`, and a
credential id on an agent or tool actor `disclosure_unrepresentable`.

## Parent protected-read refusal ordering

Agent reads without an exact consumed source selection refuse with
disclosure_unrepresentable before reader admission or work. The access regression
checks missing current view grants independently through prepareFinanceNativeAccess,
then checks unsupported-source refusal both before and after view grants. One
refusal never substitutes for proving the other admission boundary.
