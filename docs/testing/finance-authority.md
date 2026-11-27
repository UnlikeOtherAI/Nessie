# Finance original human authority and agent boundary

This tranche hardens the existing pilot client-reference services and shares the
current draft authority boundary. It does not enable a Finance agent capability,
finish P1/P2, or pass a central acceptance case. All 117 central cases remain
unchecked. The existing human doorways are Finance live client search/context
and the authenticated client API; draft surfaces remain subject to their own
[delivery gates](finance-drafts.md). There is no new UI or rollout change.

## Original authority

The shared implementation is [finance-authority.ts](../../api/src/services/finance-authority.ts),
extracted from the current draft access implementation. It uses the existing
application-owned createUoaHumanAdmission/prepareActorHumanAuthority carrier;
it is not an authority factory or grant store of its own.

1. Request admission prepares the original selected-team human. The private
   actor Symbol survives trusted object spreads. JSON, Zod parsing and durable
   serialization lose it. Public actor fields cannot recreate the carrier.
2. prepareFinanceHumanAuthority re-prepares that same original through
   prepareSavedActorHumanAuthority before source I/O or effect locks. Client
   calls request fresh admission because even reads can establish reference
   metadata. Drafts retain their existing fresh-on-mutation behavior.
3. requireFinanceHumanAccess consumes the same original receipt against the
   supplied Prisma client or owning transaction. Expired receipts refuse;
   consumption never performs a remote refresh under locks. A later login,
   copied role or healthy proof for the same person cannot replace this original.
4. The consumed decision supplies organization/team entitlement and roles.
   Bound callers need no OrganizationMember or TeamMember mirror. Ordinary
   unbound installations still require their active local organization and
   selected-team memberships. Both modes retain the live platform-superAdmin
   pilot requirement. An organization owner/admin has no pilot shortcut.
5. Client success and failure delivery consume again. A delayed catalog, page,
   record, hidden/missing error or namespace diagnostic cannot disclose protected
   state after original custody withdrawal or the receipt deadline. A new
   authenticated attempt prepares outside locks; an in-flight read never renews
   itself to release an old result.

The carrier binds actor type/id, effective person, organization, selected local
team, action-context team and exact UOA subject/org/team/epoch/custody reference.
Changing any of those cannot reuse it. The existing custody consumer checks the
stable principal and team bindings plus encrypted proof scope, revocation and
expiry. Team archive uses retireArchivedTeamAccess and the existing captured-proof
withdrawal; this change adds no local archive or identity mirror.

UOA supplies an absolute freshness deadline capped at sixty seconds. Remote-only
role or membership changes may remain within that canonical bounded decision;
this is not instantaneous upstream revocation. New client calls request a fresh
answer. Local consumed custody withdrawal is checked after waits and at delivery.
A response already delivered cannot be recalled.

## Transaction ownership

| Effect | Existing transaction and added consumption |
| --- | --- |
| First CRM team link | loadVisibleCustomerAuthority forwards an optional CustomerAuthorityTransactionGuard to ensureDeepCrmTeamLink. Finance always supplies its original-receipt consumer. The canonical withCustomerAuthorityLock callback invokes it after the lock and prior lookup, before creation, and after creation before commit. No second metadata writer was added. |
| First endpoint namespace | initializeFinanceClientNamespace requires a prepared human actor, consumes after the namespace wait before creation, and consumes before commit. |
| Binding creation/retirement | financeClientBindingFor requires a prepared human actor, consumes after the customer/namespace/authority locks, before metadata effects, and before commit. It verifies the actor's exact organization/team against the authority. |
| Operator namespace transition | transitionFinanceClientNamespace requires a prepared human, consumes after the setting row wait and namespace advisory wait, before reading CAS diagnostics, and after update before commit. |
| Draft effects | Existing draft transactions call requireFinanceDraftAccess, which now reuses the shared original-human consumer before the unchanged explicit finance_draft policy check. |

The two extra owned files are
[deepcrm-team-link.ts](../../api/src/services/comms/deepcrm-team-link.ts) and
[customer-authority-access.ts](../../api/src/services/comms/customer-authority-access.ts).
Their optional guard leaves existing non-Finance callers' behavior unchanged.
Finance's callback is mandatory at its service call site and carries no network
preparation into the transaction. The canonical provider factory and native
CRM reader are reused unchanged.

The lower-level Finance metadata writers are internal, transaction-owning
bookkeeping interfaces. Callers must prepare the original human before invoking
them. There is no actorId-only, no-carrier or machine-authentication bypass.
Lock/read/hash helpers do not admit a person or expose a business reader. The
operator HTTP doorway remains POST /api/finance/clients/namespace-transition,
with the existing JSON/origin CSRF guard, explicit confirmation and expected
namespace ID. Machine-only describes its deployment/recovery use, not permission
to impersonate a person.

The namespace transition still locks the setting row before the advisory lock.
It still projects only namespaceId for CAS through the strict namespace-ID
projection. Endpoint validation, immutable generations, authority/endpoint ABA,
retired cold links, revisions, exact native IDs and cursor commitments are
unchanged. No SQL, migration, Prisma or public availability shape changes here.

## Public helper and error compatibility

createFinanceClientService(CrmProfileDeps) retains these signatures:

- capabilities(actor): Promise<FinanceClientCapabilities>.
- search(actor, FinanceClientSearchQuery): the existing page response.
- resolve(actor, FinanceClientRef): the existing exact resolution response.
- transitionNamespace(actor, { endpoint, expectedNamespaceId }): { namespaceId }.

FinanceClientRef and every success/provenance/availability shape are unchanged.
Source transport failures still use FINANCE_CLIENT_UNAVAILABLE; provider denial,
record hidden/missing equivalence, schema, binding, revision and cursor failures
retain their existing codes. Every public search/resolve failure is normalized through
financeClientFailure after the original-authority delivery check, including catalog
preparation, role schema and final catalog failures. A global catalog policy denial
is 403 / denied / FINANCE_CLIENT_DENIED; only an individual hidden/missing record
is mapped to 404 / not_found / FINANCE_CLIENT_NOT_FOUND. This preserves the same
contract for draft consumers and HTTP callers. Capabilities still returns typed failures in its
data union; search/resolve/transition throw FinanceClientError for HTTP mapping.

The additive authority errors use existing states, with no protected details:

| Code | Status/state | Meaning |
| --- | --- | --- |
| FINANCE_CLIENT_SCOPE_NOT_FOUND | 404 / not_found | Nonhuman or invalid human scope, absent selected-team membership, or a foreign reference/authority scope |
| FINANCE_CLIENT_AUTHORITY_DENIED | 403 / denied | Lost/mismatched carrier or refused original proof, principal or canonical selected team |
| FINANCE_CLIENT_AUTHORITY_UNAVAILABLE | 503 / unavailable | Original authority outage or expired prepared receipt |
| FINANCE_CLIENT_PILOT_DENIED | 403 / denied | Current user is outside the existing platform pilot |

financeDraftPolicyActor, requireFinanceDraftAccess and withFinanceDraftAuthority
retain their exported names, arguments, defaults and error contracts. The first
is now an alias of financePolicyActor. Draft policy still removes ambient
project/channel/agent/tool scopes, requires view alongside the requested action,
uses the existing deny-overrides evaluator, and creates no default grant.
FINANCE_DRAFT_NOT_FOUND, AUTHORITY_DENIED, AUTHORITY_UNAVAILABLE, PILOT_DENIED and
POLICY_DENIED retain their original FINANCE_DRAFT_ prefixes/statuses. Receipt,
content, file, fence and draft service implementations are outside this diff.

Internal metadata signature changes are deliberate: financeClientBindingFor
accepts the prepared actor before optional expectedId;
initializeFinanceClientNamespace accepts that actor instead of actorId; and
transitionFinanceClientNamespace accepts it after its endpoint/expected-ID input.
All production callers are in the owned client service. Direct fixture callers
now pass actual prepared originals, never an allow/no-carrier test seam.

## Agent parity: exact source mapping is still unavailable

Source inspection establishes the following, not end-to-end agent acceptance:

| Existing boundary | Evidence and missing Finance proof |
| --- | --- |
| Human native viewer | crm-records/access.ts -> customerViewer -> createDeepCrmHumanCall -> humanToolCallHeaders carries the actual viewer's subject, epoch and custody reference to the authority's exact UOA team. No sponsor cast, sync identity or private token fallback was added. |
| Internal agent identity/grant | deepcrm-toolset.ts uses current selected-team enablement, explicit tool grants and resolveDeepCrmPerson. deepcrm-call.ts signs agentToolCallHeaders with agentId/runId/toolCallId. Agents remain agents. This existing native interface is not a grant to call the human-only Finance service. |
| Coarse CRM disclosure | recordDeepCrmSources stamps the connector team. deepCrmResultAudienceScopes adds user scope for a bounded structural walk of raw records marked users/private. It does not prove the exact audience of a redacted primary field, contact field, derived label, query membership or Finance principal policy. Finance's client projection does not carry that raw record-visibility marker or a canonical source grant. |
| Derived output and reopening | ConsumedSourceSink and the shared reply/run/message/knowledge predicates preserve supported source scopes, destination constraints and private-source authors. No existing viewer scope represents an exact Finance draft permission, CRM record/field grant or its revocation generation. A team stamp is too broad; an invented scope is not a supported authority mapping. |
| Stale next model input | AdmittedSourceVersion supports message, knowledge, skill, mail, thought and memory versions. context-source-authority.ts revalidates those exact kinds before provider input. It has no Finance/CRM record/field source-receipt kind and no revalidation of an exact CRM projection after field/record rights change. Refreshing the person's UOA proof alone cannot retire that raw source. |
| Unattended destinations | Existing disclosure send/handoff/checkpoint gates limit a saved authorizer to the destination and keep full consumed lineage. They cannot recover a missing CRM field grant or Finance policy source from a broad team scope. |
| Page assistant | site-agent-model-contract.ts allows supplied visible page evidence and listed browser tools only. FinanceLiveClients and ClientFinanceContext retain data-nessie-private; observer.ts, capability-index.ts, screenshot.ts and the admin element-reference helper exclude private content. No server Finance tool, DOM unmasking or new browser capability was added. |

Therefore no structured Finance client/draft reader is registered here. This
is the existing disclosure_unrepresentable boundary, not a new sharing framework
or a new public availability response. Enabling one requires the owning source
and disclosure services to prove the exact currently enabled read's source grant,
projection/redaction and derived membership, its supported destination mapping,
next-input retirement and retained-result read predicate. A tool grant alone
cannot supply those proofs. Root owns any later cross-package/worker wiring.

An author's own live requested share remains legitimate room history under
openRequestedReads/roomShareOf and metadata.requestedShare. It must not be
retroactively source-filtered or given blanket extra confirmation. The missing
mapping above concerns admitting raw protected sources and retaining run-derived
outputs, not retracting an already legitimate room post. No sharing rule changed.

Amounts, schedules, training, issuance, delivery, settlement, payment execution
and commercial pipeline are unavailable through this tranche. Existing pure
calculators/illustrations do not authorize them. Pipeline remains unsupported
until its semantic source mapping exists; no message keyword/intent heuristic,
CRM turnover inference or fabricated revenue is introduced.

## Focused checks and coordinator handoff

The existing API test:finance-clients glob discovers both new files below; no
package, Turbo or focused-gate file was edited.

| File | Authored coverage; database execution remains pending |
| --- | --- |
| finance-authority.fixture.ts | Real app admission, prepareActorHumanAuthority, encrypted custody, exact signed UOA HTTP requests, controlled role/team/outage answers; no environment mutation or no-carrier allow |
| finance-clients-authority-db.test.ts | Cold no-carrier/JSON/Zod loss; trusted spreads; wrong actor/team/effective person/subject/epoch/custody; canonical roles without mirrors; source versus authority outage; public FinanceClientError normalization for prepare/role/final-catalog denial; stable-principal change; expired/revoked/mismatched custody and a separate healthy later login; ordinary local membership/pilot |
| finance-clients-authority-races-db.test.ts | Proved PostgreSQL lock overlap before auto-link/binding withdrawal and expiry; held namespace archive withdrawal; delayed capabilities/search/resolution and hidden/missing response refusal; absolute-deadline recovery on a new attempt |
| Existing finance-clients suites/fixture | Now use actual original authority. Existing exact IDs, native viewer, redaction, revision, cursor, namespace ABA, row-before-advisory and strict projection cases remain discoverable. Copied role removal no longer substitutes for canonical team revocation. |

On the worker's Windows environment, source/whitespace inspection, native Node
TypeScript transformation/module parsing and focused ESLint used only existing
read-only tools. The bounded in-memory exported-interface probes used the actual
shared helper, carrier, app admission, encrypted custody, RS256 assertion,
assurance/entitlement reader and controlled signed HTTP fixture. They verified
canonical role replacement, lost/changed carrier, current role/team, withdrawal
and expiry. Actual namespace/binding/auto-link functions refused after simulated
lock completion withdrew that same proof, before any metadata write; an admitted
auto-link still used the canonical writer. Database rows, SQL results/locks and
transport completion were controlled in memory. Unrelated delegation exports
were fail-fast stubs; safeFetch was replaced only by the controlled HTTP boundary.
All four actual public client methods also refused a serialized carrier before
any parser/provider/role/cursor call; those unrelated dependencies were fail-fast
stubs for that negative probe. A raw CRM preparation-denial probe also verified that actual public search/resolve
now throw FinanceClientError with status 403, state denied and FINANCE_CLIENT_DENIED.
The real local-mode factory/consumer replaced copied roles and refused missing
local team/org membership and pilot standing against controlled in-memory rows.
These are source-interface checks, not package, PostgreSQL, live provider, native
or user-flow acceptance. The probe loader's first auto-link attempt lacked the
empty type-only schema import; correcting that loader allowed the probe to run.

No install, package/Turbo suite, DB/migration execution, server, browser, native
app, Maxis command or real provider mutation ran. No semantic package typecheck
is claimed. Native ChatterBox tools were unavailable and no identity was invented.
The coordinator's frozen Maxis revision/job/database were untouched.

After root reserves Maxis and an exclusive migrated clients_finance database,
run the following sequentially with DATABASE_URL, TZ=UTC, TURBO_FORCE=true and the
existing hosted test encryption-ring configuration exported:

~~~powershell
pnpm.cmd exec turbo run test:finance-clients --filter=@nessie/schemas --filter=@nessie/api --concurrency=1
pnpm.cmd exec turbo run test:finance-drafts --filter=@nessie/schemas --filter=@nessie/api --concurrency=1
pnpm.cmd exec turbo run test:crm-profiles --filter=@nessie/api --concurrency=1
~~~

The drafts regression is required because its exported access helpers now share
the implementation. CRM-profile tests cover the optional canonical auto-link seam.
Confirm DB cases execute rather than skip, then use the authenticated real entry
points to verify read, denial, held effect and recovery behavior. Headless browser
checks of the existing person-facing flows remain root-owned. No UI screenshot is
required for this source-only diff. Agent source/disclosure acceptance remains
blocked on the precise mapping above; no central case is checked by this guide.
