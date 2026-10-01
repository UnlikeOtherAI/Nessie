# Exact control-plane and exceptional operation contracts

Status: review amendment, audit and proposed contracts only. No product implementation
has started. Evidence is at source revision 9f135a22ca13c2735366fbdc92b43af99a4a1703.
The names below are target contracts, not claims that these functions already exist.
The integration refresh to 6a87572c46534da46e9d2090b8e9dd204679c5bb was also
checked for tool-catalogue and browser changes; the original evidence remains
anchored to 9f135a2 and the refresh-specific contract is recorded below.

This document freezes all 17 originally mixed-class M tables and all 7
opaque-class Q tables in the original database inventory (ToolGrant is now
resolved entirely to T), then the surrounding identity, policy, transport,
startup and sweep operations they depend on. It supplements the route-family
inventory in [api-audit.md](api-audit.md), the complete table/edge manifest and
[transaction-and-audit-contracts.md](transaction-and-audit-contracts.md).
Implementation remains gated on both Astra and Kimix approving the amended plan.

Source shorthand in the sweep matrix: worker-sweeps, worker-subscriptions,
control/ and task-sets/ paths are relative to worker/src; runtime/ paths are
relative to packages/runtime/src; schema.prisma is api/prisma/schema.prisma.
API paths name api/src even where the source filename is abbreviated in prose.

## Invariants and database handles

The selected real Team is a hard content boundary, including for a person in both
teams and for an organisation owner/admin. UOA identity/access policy is the
authority; organisation role never authorises sibling product content. Null team,
public visibility, systemManaged, creator ownership, a signed external event,
physical-device ownership and a generic worker actor do not widen that boundary.

An operation outside ordinary team scope has all of: a named function, a closed
input schema, a closed result schema, an admitted authority/purpose, immutable
ownership kind, explicit column/table grants and tests proving forbidden fields
are absent. Unknown kind/field/source/operation fails closed. No broker accepts
Prisma where/select/include/orderBy, raw SQL, arbitrary topic/table names, caller
org/team pairs as authority, or caller-supplied JSON to be returned verbatim.

| Handle / target role | Allowed operation surface | Never allowed |
|---|---|---|
| contentDb / nessie_runtime | Ordinary content DML under a valid transaction proof for one real org/team; execute the fixed enforcement predicates below. | Table-owner/BYPASSRLS/superuser, SET ROLE into owners, unsigned connection defaults, raw policy/control table enumeration. |
| authControl / nessie_auth_control | Fixed issuer verification, subject/session/family operations, live UOA relay, directory-only materialisation and one-use capability operations. | Project/channel/board/agent/docs DML; duplicate UOA profile/membership authority; arbitrary content ID signing. |
| orgPolicy / nessie_policy_control | Exact typed organisation access/cap restrictions and public descriptor projections, after live org authority. | Team content/config/history, arbitrary policy JSON, private tool/instance/catalogue joins. |
| dispatchControl / nessie_dispatch_control | Fixed metadata-only claims, leases, sealed sweep cursors, one-use inbound receipts and coarse settle operations. Private authenticated service entry only. | Payload/secret/error-text enumeration, generic unscoped Prisma delegates, minting database assertions, member-facing cross-team list. |
| descriptors / nessie_descriptor_control | Reviewed code/verified registry import, public news, fixed capacity/transport/provider maintenance functions. | Reclassifying team rows by publish flag, secret bytes in DTOs, installing team tools as global descriptors. |
| nessie_budget_predicate_owner, NOLOGIN | Only fixed org spend/storage enforcement functions; specific column grants and purpose RLS described below. | Role membership/SET ROLE for serving roles; arbitrary SQL, totals/history/IDs as output. |
| Other NOLOGIN function owners | Only the private table/column access required by the named operation. PUBLIC execute/schema privileges revoked and search_path fixed. | Shared universal security-definer owner or content-wide SELECT. |
| nessie_directory_asset_owner, NOLOGIN | Fixed no-IdP localDirectoryAssets operations on dedicated local identity/brand bytes, purpose/owner checked against current authentication proof. | Attachment access, UOA profile persistence, serving-role membership/SET ROLE, generic blob keys or org-public team media. |
| Migration/offline audit integrity role | Offline migration and the separately frozen audit integrity reader. | API/session/org-admin access to legacy audit rows or migration privileges. |

The application dependency surface is explicit: contentDb, authControl, orgPolicy,
dispatchControl and descriptors. A replacement generic withControlDb(callback)
would recreate the current unrestricted client and is prohibited. Different
credentials/pools are deployment configuration, never a request/body setting.

All team transactions use the parent's signed, pinned, fresh-per-transaction
protocol: database name/OID, backend PID, full transaction ID, deployment audience,
exact org/team/principal and session/capability/job fence. Authority and signature
expire in at most 30 seconds and never after the lease/capability/live-UOA proof.
Expiry is checked at statement time; a new retry receives a new assertion.
The dispatch role cannot issue this signature. A payload is read only after the
trusted admission layer has independently admitted the opaque claim.

## Real team before content: bootstrap, refresh and switch

Current createTeamEnvironment creates Project and board before Team and leaves
the ownership inversion incomplete (api/src/services/team-target.ts:124-151);
Team.projectId is mandatory in schema.prisma:2657-2698. Shared channel-root
creation follows in team-context.ts:167-186. Switch currently also calls
org/user product and system-home bootstrap (uoa-team-switch.ts:168-193).

Adopt the directory-first option approved for planning by Kimix:

1. verifyIssuerIdentity accepts only an issuer-verified OAuth/OIDC response with
   expected issuer/audience/signature, one-use state and PKCE, stable subject,
   exact external org/team and current UOA authority/epoch. Host resolution is a
   lookup and grants nothing. No email-based local-account adoption.
2. bindVerifiedTeam accepts the private branded VerifiedTeamProof and a one-use
   bootstrap/switch intent. Under locks on the external org and exact external
   team it creates only stable Organization.externalOrgId, Team.organizationId
   and Team.externalTeamId/externalOrgId bindings. Its result is BindingRef =
   local org ID, real team ID and exact external pair. No Project/content write.
3. issueScopedSession binds the stable principal and exact real team to a fresh
   session/family generation. A JWT/session cannot require a root Project to
   exist and cannot use a synthetic team or oldest/default project.
4. The first ordinary request passes normal live team admission, then
   ensureTeamRoots(contentDb, scope) takes a per-real-team advisory transaction
   lock and idempotently creates that team's root Project, board, standalone
   channel root, PA/global-agent homes and My Docs. All inserts use the normal
   signed team transaction and same-team composite relationships. Empty means
   empty: no sibling content or copied historical home.
5. A crash after binding/session issuance leaves a real team with no roots.
   The next admitted request safely repeats step 4. Partial content roots roll
   back as one transaction; concurrent first requests converge through the
   lock and team-qualified uniqueness.
6. Migrate every reader to direct Team.organizationId and Project.teamId, then
   drop Team.projectId in the registered deploy-incompatible migration. A
   conflict between old inverse and canonical links quarantines the lineage;
   neither is a fallback. The team directory has no nested Project read.

| Target auth function | Closed input and result | Authority, lifetime, mutation |
|---|---|---|
| bindVerifiedTeam | Private VerifiedTeamProof + intent ID -> BindingRef only. | Live UOA exact pair; locks and one-use intent; no app-settable verified field. |
| resolveSelectableTeams | Current verified subject/org proof -> stable binding IDs and UOA label/role/branding/address metadata. | Cached labels/directory are non-authoritative; every request/background admission freshly verifies membership and epoch through UOA. No local membership fallback for UOA-bound org, no project/count/last-activity fields. |
| issueScopedSession / rotateRefreshFamily | Verified binding, subject, issuer and session/family CAS -> signed session + cookie material handled internally. | Refresh token hash, expiry, revocation, session ID, generation and exact binding checked; no encrypted token returned in JSON. |
| beginTeamSwitch / consumeTeamSwitch | Current session/family generation and requested external target -> one-use intent / new target session. | Subject unchanged; issuer freshly confirms target; consume checks frozen source token hash/generation and exact requested target. Existing request scope cannot change. |
| revokeOwnSession / revokeOwnFamily | Current principal and owned opaque session/family reference -> revoked boolean. | Subject ownership, local revocation immediate, cache invalidation; no member session enumeration for another subject. |
| bootstrapLocalInstall | One-use hashed install capability -> explicit unbound local org + real local Team binding and session. | Only no-IdP install; existing bound UOA org never taken over; then same scoped first-request seeding. |
| createUoaTeam | Live org-admin proof + reviewed UOA create DTO -> UOA team and stable local binding metadata. | Existing route team-provisioning.ts:670-723 relays to UOA. Creation does not mutate the current content scope; verified switch admits the new team. |

RefreshToken, AuthSession, UoaSessionCredential and UoaTeamSwitchIntent are
issuer-owned authentication state, not a second product user store. The credential
vault keeps subject, issuer, stable exact binding, epoch and rotating encrypted
material only; no email/name/avatar mirrors. Enforce the existing generation CAS.

The first local-installation producer is separate from historical Team ownership.
Offline `prepare:local-bootstrap` requires the actual migration login, explicit
no-IdP database mode, exact raw local deployment configuration and all five
distinct restricted login URLs. It locks the complete registered public
catalogue and seals a signed empty-installation receipt. The three immutable
bundled MCP seeds require their named producer/correction checksums and complete
expected row hashes; a flag or current-row hash cannot attest them. The six
fixed product definitions and untouched push-generation zero likewise require
exact immutable source history and row bytes. Historical
identity, structure or content prevents preparation, and deleting it cannot
rearm an existing receipt. This command returns no person, Team or setup token.

Private source/credential/session/family/job/sweep/runner/audit history must also
be empty. Only exact deployment/signing metadata, live deployment BOOT metadata,
the immutable dispatch register/heartbeat nonce producers and the separately
captured original-BOOT preparation receipt can remain. A generic control digest
has no source-kind information and cannot serve as a BOOT exception. Preparation
captures the actual verified frame/wire digest/nonce/backend/xid in a private
ledger, checks the original BOOT at COMMIT, and takes the initialization lock
before nonce insertion to match the offline inventory's lock order.

`createLocalBootstrapControl(runtime).resolveState()` accepts only an actually
registered live process runtime. Its zero-input closure privately consumes that
same original BOOT and the fixed AUTH `prepare_local_bootstrap` purpose. The
opaque setup token remains inside local startup; PostgreSQL stores its hash,
original issuing BOOT/generation, readiness receipt and 15-minute deadline.
The original BOOT must remain current, even when another replica receives the
eventual request. Lock waits and the actual COMMIT recheck the original DB-clock
admission; neither a copied runtime nor a successor BOOT can adopt the token.
`buildApp` alone cannot mint setup authority. Producer availability does not yet
implement the separate first-owner consume or local password-login protocol.
AuthSessionRegistry currently accepts a missing sid/no row
(auth-session-registry.ts:46-64); after issuance/backfill coverage, that path
fails closed. A max-30-second local revocation cache optimises known local
session checks only; it never caches positive UOA authorisation across requests.
Fresh UOA membership/epoch is required on every request and every background
admission. The <=30-second proof validity bounds statements within that one
admission; it does not authorise reusing another request's membership result.

The directory-only Team row retains no UOA label, membership list, product call
provider or synthetic system ownership. Move existing product-specific team
settings into exact-team content extension/settings. TeamMember and
OrganizationMember never authorise UOA access; labels, roles and roster are live
API projections. The no-IdP local membership path stays explicit and disjoint.

## Exhaustive decisions for M tables

Each row's kind and owning tuple are immutable. Fixed control procedures choose
control kinds from their authority; a body may not choose dataKind, builtin,
systemManaged or provenance. Every table below uses either a coherent split or a
checked discriminator enforcing these exact branches. A migration assigns kind
only from proven source; unknown legacy rows quarantine. All T branches require
a non-null real pair and ordinary team RLS.

| M table; current schema lines | Frozen branches and fields | Operations and exposed result |
|---|---|---|
| InferenceProvider; 4021-4050 | ORG_PROVIDER_POLICY: approved code/issuer provider identifier, connector enum, enabled/lifecycle, supportsModelDiscovery, coarse health enum. Endpoint comes from reviewed deployment/issuer configuration. Arbitrary baseUrl, custom name/config or team credential => TEAM_PROVIDER. Stable acting subject may exist in internal policy receipt, absent from inherited DTO. | getApprovedProviderPolicy / setApprovedProviderPolicy, live org-admin mutation; member result only provider ID/key, code label, enums/booleans and policy revision. No baseUrl, activeCredentialBindingId, created/updated/approved actor fields or raw health errors. |
| InferenceCredentialBinding; 4052-4069 | ORG_BROKER_CREDENTIAL: encrypted/vault reference bound to exact org + approved provider + inference purpose + issuer/deployment provenance, rotation/revoke revision. No team-authored label/config. Team-provided credential => TEAM_CREDENTIAL. | useOrgInferenceCredential(admittedScope, approvedProviderId, purpose) supplies credentials only to the internal request transport, after policy and team admission. revoke/rotate requires live org-admin plus vault authority. Public result only available/unavailable/needs_authorization and revision. Existing API DTO already omits authSecretRef (api/src/contracts/inference-control-plane.ts:76-89); preserve that. |
| InferenceModel; 4071-4096 | ORG_MODEL_POLICY: approved provider/model identifiers, availability/lifecycle, strictly validated capabilities from code or verified provider metadata. Manual custom displayName or arbitrary capabilitySnapshot => TEAM_MODEL. | listApprovedModelPolicy / setApprovedModelPolicy. Result uses approved IDs, generated code display label, strict capability fields listed below, availability and revision; no actor/provenance dump or raw snapshot. |
| InferenceRoutingProfile; 4098-4136 | ORG_ROUTING_POLICY: code-generated profile/stage IDs, approved model/provider refs, enabled/exposure/mode/stream enums, validated stage graph and numeric routing/cost limits only. Custom label/guidance/intendedUses/limitations/dataHandling/latency text or mediator prompt => TEAM_PROFILE. | get/setApprovedRoutingPolicy; no arbitrary label/JSON; live org-admin authors numeric/enum policy. Inherited DTO excludes all prose and actor fields. Mediator ref must be another approved policy record, never a team agent/profile. |
| InferenceRoutingProfileRevision; 4140-4157 | Same kind/tuple as parent; ORG_POLICY_REVISION has only canonical strict policy snapshot; TEAM_PROFILE_REVISION retains private authored snapshot. | readPolicyRevision returns only strict approved policy structure + version. No generic snapshotJson passthrough; parent kind cannot be changed by revision/publish. |
| ToolRegistryEntry; 5616-5672 | PLATFORM_DESCRIPTOR: immutable reviewed builtin/code or verified-public registry descriptor with trusted provenance. TEAM_TOOL: any instance/bundle/custom transport/config, projected DeepCRM/team tool, private label/description/instructions/metadata. Builtin/source flags alone prove nothing. | listPublicToolDescriptors and internal trusted import. Public descriptor fields are enumerated below. Team tools use exact content/tool authority; no org-only discovery/search/reachability. |
| McpCatalogEntry; 5674-5796 | PLATFORM_DESCRIPTOR only for code/verified-public registry seed; TEAM_CATALOG_ENTRY for product-authored/custom/private entries even visibility=public or published. Public publishing of private content is outside this fix and cannot reclassify ownership. | listPublicCatalogDescriptors plus reviewed registry import. Omit authConfig/defaultTransportConfig/client secret refs/upstreamJson/private owner/review notes. Team-created descriptions/guides/schemas remain team data. |
| McpServerHealth; 5851-5866 | Kind/tuple derived from catalogue parent: PUBLIC_DESCRIPTOR_HEALTH or TEAM_CATALOG_HEALTH. Instance/team connection health is always T. | getPublicDescriptorHealth returns reachable/initialization enum, rounded latency band and check time; no errorText, endpoint/config, team tool/resource/prompt counts. Scoped instance health uses usual authority. |
| ToolGrant; 5946-5970 | Entire table TEAM_TOOL_GRANT (T): every agent/project/team/role grant and config has exact real org/team. A target may be a proven immutable public descriptor; every private tool/instance/agent/bundle target remains same-team. No org-kind grant branch exists. | Ordinary selected-team grant authorization only. Org builtin restrictions use typed PolicyRule ORG_ACCESS_POLICY, never ToolGrant. No grant/config/agent/role list or include across siblings, even with public tool target. |
| PolicyRule; 6773-6807 | ORG_ACCESS_POLICY: scope=organization/scopeId=own org, or scope=tool/resourceType=tool/scopeId restricted to a verified immutable public descriptor; closed resource/action/effect enums, bounded priority, closed conditions, code seed key only. TEAM_POLICY: all private tool/team/project/channel/agent/user contexts with exact team; no user-only product rule across teams. | get/setOrgAccessPolicy, setOrgBuiltinToolRestriction and evaluateOrgAccessPolicy. Public-tool kind/ref is database-validated; no arbitrary conditionsJson/free text. Live UOA role restriction cannot grant content reach and evaluates only after exact team/resource entitlement; ordinary team ToolGrant still required. |
| PolicyBinding; 6809-6819 | Derives parent kind. ORG_ACCESS_BINDING permits only live UOA role enum or stable UOA subject restriction; no agent/service/team-content IDs and no generic wildcard actor string. TEAM_BINDING resolves typed actor in exact team. | setOrgPolicyRoleBindings / setOrgPolicySubjectRestrictions validate parent and subjects through UOA. Member effective result is decision enum, not roster/actor/provenance. |
| Budget; 7030-7053 | ORG_CAP_POLICY: exact org/scopeId=org, numeric cost/token/storage caps, mode/period enum, warning percent and blockHumans flag, optional degrade approved provider/model ID. TEAM_CAP: exact team/project. | get/setOrgBudgetCaps returns policy fields only. Enforcement functions below preserve actual org cap without exposing spend. Usage, reservations and alert snapshots remain T; team summaries never reuse org snapshots. |
| ModelPricingProfile; 7121-7147 | APPROVED_RATE_POLICY: fixed numeric rates/currency/effective dates linked to approved canonical provider/model set (or reviewed code pattern), verified public/deployment source or deliberate org cost policy. TEAM_PRICE_PROFILE: negotiated/custom arbitrary modelPattern/private config. | getApprovedRatePolicy / setOrgApprovedRates, live org-admin for numeric policy; no arbitrary patterns/strings/source spoof. Only approved IDs, six numeric rates, currency, effectiveFrom/To and revision. No usage/billing/customer account joins. |
| McpOAuthClient; 8128-8142 | ISSUER_REGISTRATION: deployment/approved public issuer endpoint + fixed CIMD/registration metadata, encrypted scoped client secret capability. TEAM_CLIENT: custom client/issuer/config for team connection. | resolveIssuerClient(admittedCallbackPurpose, approvedIssuerId) returns transport-only client material; member descriptor projection lists auth method only. CIMD public DTO exact fields below. No org issuer-key lookup for arbitrary target. |
| EmailDomain; 9286-9305 | ORG_DOMAIN_AUTHORITY: exact org, normalized verified domain, status/check revision, structured DNS challenge records and expiry; internal provider ARN/key refs remain broker private. TEAM_MAIL_DOMAIN_CONFIG: team mailbox/provider-specific configuration. | claim/verify/listOrgMailDomainAuthority, live org-admin; public/allowed team use sees normalized domain + verified boolean. Admin DNS setup DTO exact name/type/value records derived from verifier. No mailbox/address/message/attachment include, raw statusReason/SES response or arbitrary dkimTokensJson passthrough. |
| ScopedSetting; 9721-9777 | ORG_ACCESS_SETTING uses closed key/value allowlist below; TEAM_SETTING exact team; PERSON_TEAM_SETTING exact team + subject. User scope never means all of this person's teams. Unknown current org key/value is T or quarantined. | get/setOrgAccessSetting via typed per-key verbs, live org-admin; get/setTeamSetting via scope. No generic getScopedSetting(org,key) allowing arbitrary inherited JSON. Locked restriction applies downward but cannot expose team-authored content. |
| LocalInferencePolicyVersion; 9827-9833 | ORG_POLICY_VERSION: exact org and monotonic numeric version updated solely by fixed allowed local-inference policy mutation. Team host/binding/attempt/grant revision is T. | getOrgLocalInferencePolicyVersion -> version only; increment by policy operation, no caller arbitrary value, no host/run/endpoint list. |

Safe inference capability projection is a strict object: supportsModelDiscovery,
supportsChat, supportsStreaming, supportsEmbeddings, supportsVision;
toolCallingMode, structuredOutputMode, systemPromptMode, toolResultMode enums;
usageReporting booleans inputTokens/outputTokens/cachedInputTokens/
cachedOutputTokens/cacheReadTokens/cacheWriteTokens/providerReportedCost;
positive maxInputTokens/maxOutputTokens. Provider/model are approved references.
Source/discovery/provenance timestamps and arbitrary displayName are not policy
payload. Current schema is inference-core.ts:178-197; applying it without strict
unknown-key rejection is insufficient for the broker.

Strict org route graph fields: generated stage id, role enum, approved provider/
model IDs, optional toolCallingMode, inputFrom generated stage IDs, userVisible
boolean, bounded maxAttempts; profile enabled/exposure/mode/streamPolicy enums.
All graph refs must resolve inside approved control kind. Current RouteStage
accepts arbitrary strings (inference-routing.ts:96-108); do not treat those
strings as already safe. Numeric cost metadata is amount/currency/unit enum,
not free prose. Current inference API lists by org
(api/src/routes/inference-control-plane.ts:136-145,239-250,292); every private branch
becomes team scoped and effective inherited policy uses a separate strict DTO.

Public tool/catalogue projection: generated stable descriptor ID, canonical
reviewed name, public code/registry label/description/overview/instructions,
protocol/handler enum, authentication-method enum, publicly published JSON
input/output schemas, public vendor/docs/icon links, code capability booleans,
public tags/category, version/signature/source attestation. Provenance must be
verified before these strings/schemas are imported. No prompt returned from a
team instance, runtime transport URLs/config, credentials, upstreamJson, custom
defaultConfig, private creator/reviewer fields, instance metadata or health
errors. A descriptor identifier must not dereference a team resource.

CIMD public DTO is strict client_id (deployment metadata URL), client_name
(code application label), client_uri (configured public app origin),
redirect_uris (exact configured OAuth callback URLs), grant_types =
[authorization_code, refresh_token], response_types = [code] and
token_endpoint_auth_method = none. No caller/team-authored branding, wildcard
redirect, custom endpoint or metadataJson. Existing definition and builder:
packages/mcp-manage/src/oauth-client-resolution.ts:180-187,222-238.
Dynamic issuer registration material is internal purpose-bound state; its
client secret is never part of that public DTO.

Org policy conditions are strict timeWindow(startHour/endHour 0..23,
daysOfWeek 0..6), requiresApproval boolean, approvalActionType from the approved
action-type enum, reviewMode=auto. Unknown ipRanges/maxUsagePerHour fields
currently present in governance.ts:72-85 are rejected until enforcement exists:
policy-check.ts:66-99 evaluates the time window, not those extra conditions.
No broad free-form approvalActionType. Resource/action/effect are the enums in
governance.ts:27-70; subject restrictions are stable refs, not profiles.

Org setting allowlist is closed:
- agents.pairing -> strict { allowed: boolean }.
- automaticMembership.enabled -> boolean.
- inference.localAgents.enabled -> boolean.
- inference.modelTiers -> strict { enabled: boolean, tiers: [{ level: 1..5,
  provider: approvedProviderId, model: approvedModelId }] }; inherited labels
  are code-generated, never the existing authored label strings.
agentAvatar.style (free text), browser.homepage (authored URL) and all other
product preferences are team/person-team content. Code default styles/URLs are
public code; an authored org value is not converted into a public default.
Current user setting selection omits team (runtime/scoped-settings.ts:110-138)
and writes null team (:239-245); both change together with client cache keys.

## Exact inherited budget predicates

Keep the existing org cap semantics without opening orgwide ledger reads.
Current budget.ts:187-209 aggregates org ledger spend; budget-reservations.ts:
64-75 aggregates in-flight reservations and terminal run status. Team RLS alone
would silently weaken the cap. Storage quota also aggregates org bytes and
currently returns usedBytes and an exact-byte refusal reason
(storage-quota.ts:86-119; storage-usage-ledger.ts:119-141).

Freeze these as the sole numeric cross-team enforcement exceptions:
- evaluateOrgRunAdmission(ownRunId, ownReservationEstimate) executes inside the
  already signed team transaction. It derives org/team/principal from validated
  assertion, confirms own Run and immutable reservation lineage, loads the
  exact ORG_CAP_POLICY and preserves governing-period and concurrency locks.
  Fixed aggregate of recorded spend plus nonterminal reservations. Re-admission
  replaces only its own reservation and cannot count itself twice.
- evaluateOrgRunContinuation(ownRunId) uses the same fixed cap/period and only
  the recorded numeric usage, preserving existing mid-run semantics.
- evaluateOrgStorageAdmission(ownUploadSize) executes inside the exact scoped
  upload transaction and existing org admission lock; addBytes is nonnegative
  and bounded by the actual admitted upload. The atomic own-team
  StorageUsageEvent write commits with admission. No arbitrary uploader/space/
  project filters or test-only alternate scope parameters.

Dedicated NOLOGIN enforcement owner has column grants only:
TokenLedgerEvent organizationId/teamId/occurredAt/estimatedCostAmount/totalTokens/
billingSource;
BudgetReservation organizationId/teamId/runId/scopeType/scopeId/createdAt/
reservedCostUsd/reservedTokens; Run id/organizationId/teamId/status;
StorageUsageEvent organizationId/teamId/deltaBytes; exact approved Budget
cap/mode/period/degrade identifier fields. No messages, provider payload,
metadata, user profiles, run inputs/output, attachment bytes or audit rows.
The fixed org spend query excludes billingSource=personal_subscription.
schema.prisma:6975-6984 requires this funding boundary and budget-gate.ts:24-31,
138-140 skips org admission/degrade for a subscription-pinned run. Current
getPeriodUsage omits the filter; do not carry that discrepancy into the new
predicate. Resolve the own run's funding route under normal scope first and
bind it to the admission proof; a caller-supplied subscriptionPinned flag is
never sufficient. Personal subscription runs retain their per-run backstop and
create no org reservation. Reservation aggregates therefore contain only org-
admitted funding routes. No subscription account/vault fields are granted.
Its exact purpose RLS policy is reachable only through fixed functions, never
serving-role membership/SET ROLE; fixed search_path and no dynamic SQL.

Result is { decision: permit | block | degrade, reasonCode, approvedDegradeModelId? }
or storage { decision: permit | block, reasonCode }. Configured cap values can
come from the separate policy DTO; used/reserved/remaining/combined totals, source
row IDs, sibling-team IDs and formatted numeric refusal messages never leave
the function. Org-budget alert history/snapshots stay unavailable to team
surfaces; a team's own warning is constructed only from that team's numeric
usage. Members may read only scoped team spend/storage summaries. No general
currentStorageUsageBytes(org) or tokenLedgerEvent.aggregate(org) remains under
serving credentials.

## Exhaustive decisions for Q tables and capability state

Capabilities have a purpose enum, digest/token hash, deployment/issuer audience,
stable principal or named service, expiry/consumed/revoked state, revision and
immutable target. Null team is allowed solely before a product target exists;
the prebinding record cannot confer product access. Once bound, org/team and
typed source ownership are mandatory. No raw bearer, OAuth token or provider
secret appears in a DTO/log. Guessed opaque reference without matching purpose
proof is not authority.

| Q table; current schema lines | Frozen purpose and owner | Exact operations / output |
|---|---|---|
| QueueJob; 6184-6208 | TEAM_CONTENT_JOB exact org/team/source kind/source ID + authority grant and revision; CONTROL_TICK only compiled mechanical kind and time bucket, no product payload. Unknown/legacy no-tuple jobs quarantine. | claimJob/renewClaim/settleClaim below; dispatcher sees envelope/fence only. Ordinary scoped producer writes payload atomically with its source; idempotency key unique within org/team/topic. |
| ExecutorPairingCode; 6332-6353 | PAIRING_START unbound signed device key/fingerprint/nonce/digest/purpose/expiry; bind exact approving selected team before Executor/content registration. MachineName/descriptor are not public preauth fields. | beginPairing / pollOwnPairing / approvePairing / consumePairing return challenge, expiry, status, then one exact binding. Approval requires current live team; cannot choose any sibling from authority.options. |
| McpOAuthSecret; 8025-8034 | TEAM_CONNECTION_SECRET exact org/team/instance + credential purpose/version; ISSUER_CLIENT_SECRET only approved issuer registration and purpose. Opaque ref never a global resolver key. | storeTeamSecret(scope,ownedInstance,purpose,encryptedMaterial) and useBoundSecret(scope,ownedResource,purpose) feed internal transport only; issuer variant requires callback capability. No resolve(ref) unscoped fallback to unrelated env. |
| ProductWebhookSecret; 8095-8109 | EXACT_SOURCE_VERIFIER: source installation/endpoint, org/team, provider/product purpose, key revision and revoke status. Shared issuer key may verify vendor authenticity only and cannot select a team. | verifyAndResolveSource(rawRequest,registeredEndpointCapability) -> sealed exact source/binding/revision, or generic refusal. No scanning and selecting first matching org. Rotation preserves source ownership. |
| McpOAuthState; 8115-8122 | TEAM_OAUTH_CALLBACK: exact subject/org/team/instance/source revision + issuer/provider/purpose/token digest/PKCE/redirect allowlist/expiry/session or configured capability generation. | issueOAuthState / consumeOAuthState performs one-use CAS; result internal immutable callback binding only. No arbitrary payloadJson output. All BoardSourceOAuthState/CommsOAuthState/ModelSubscriptionAuthState/CommsMetaConnectSession wrappers adopt this same contract with their own typed source. |
| PushSendClaim; 8398-8415 | TEAM_ALERT_SEND: exact org/team/alert source + source revision, recipient subject, installation's verified selected org/team/generation, registration version/endpoint hash, transport purpose, attempt/lease. | claimRecipientSend / settleRecipientSend only after scoped alert, current recipient access and matching installation selection; return fenced opaque delivery target to internal sender. Recheck generation at submission. OS payload is generic, badge is selected-team only. No orgwide unread/body. Dedup includes team and exact source. |
| AgentAuthorizationRequest; 10730-10772 | DEVICE_AUTH_START unbound client capability/token digests; approval binds approving subject + exact team + issuer epoch/session generation, purpose and short validity before mint. | beginDeviceAuthorization / pollDeviceAuthorization / approveDeviceAuthorization / redeemDeviceAuthorization. Poll shows status only until one-time credential redemption; approval and consumption recheck same source authority. |

Other callback/credential decisions:
- AUTH213 implements the fixed hash-only `inspectCredential` admission and
  strict own-credential metadata projection for original Agent/Voice sources.
  The restricted credential INSERT captures the actual human SID/generation,
  Project and Voice device. Forward `170036` preserves qualified `170035`
  while requiring that same original source in ordinary scope verification.
  `own_voice_provisioning_device` is an exact current-human/org identity
  projection, not serving access to class-I registration rows. Fresh UOA and
  database-clock source checks bracket admission. Original Voice registration
  and rotation use the fixed 323 producer tranche. Restricted PostgreSQL
  enrollment, renewal, original-source retirement and HTTP positives pass;
  final committed lexical replay and complete app gates remain required. Detailed proof is in
  [api-implementation.md](api-implementation.md).
- AgentAccessCredential must have non-null real team, captured UOA subject/
  external pair/epoch, purpose, current token version, expiry and revoke state.
  Its verification creates exact TeamDataScope after fresh UOA check; org-only
  list/revoke routes become selected-team owner/admin surfaces. Current nullable
  mint and actor construction: mcp-agent/agent-credential.ts:54-84,258-263.
- VoiceInstallation remains a subject-owned physical registration of opaque ID,
  platform, device proof and revoke state only. Product device labels belong to
  a team/subject extension and cannot be returned across the person's teams.
  VoiceDeviceCredential is
  exact team + subject + installation/session + issuer authority reference.
  AUTH213 verification independently admits the captured original human
  lineage with fresh UOA. The fixed 323 producer locks that same SID/generation,
  device, Project and credential through the native CAS and commit clock;
  it never selects the latest session or serving User token-version mirror.
  Source renewal DTOs add the original real Team and server-issued scope generation.
  Existing mobile decoding compatibility is not a native consumer proof.
  VoiceSession, transcripts, usage/history/outbox
  target are exact-team content before same-owner checks.
- ExecutorEnrollment and ExecutorDaemonChallenge are typed one-use key/
  challenge operations bound to exact Executor identity. Verify signature,
  challenge expiry, public-key digest, host/control epoch and monotonic sequence;
  a signed physical daemon is not an orgwide user actor. Executor, pairing/use
  grants, commands, sessions and local-inference resources/attempts are T.
- LocalInferenceDaemonChallenge retains exact org/team/host/binding/purpose/
  host epoch/expiry/consumed state. Its current challenge/claim flow
  (local-inference-daemon-claim.ts:35-108) becomes a fixed content-free challenge
  function; every inference claim/result/cancel includes binding/run/attempt/
  runFence/hostEpoch/dispatchFence and rechecks source tuple before payload.
- BrowserCookieImport, browser access grants/blocks and pending login/setup
  sessions are T. A callback consumes a purpose-specific exact-team capability,
  not a broad machine user actor. Browser access resourceId is explicitly a
  BrowserPersonalAccessGrant when that source kind is used; no untyped UUID lookup.
- ProductAccountLink changes from org/user/product uniqueness
  (schema:1643-1666) to exact org/team/user/product linkage. External account
  identities are control refs; private linked state/output remains team content.
- KnowledgeDocumentEvidence outcome source kind has no active writer/reader and
  is retired/denied; unresolved legacy outcomes quarantine. Active message,
  document_version and run evidence kinds resolve their exact typed same-team
  parents. A generic resource ID cannot change interpretation.

## OAuth callbacks and signed ingress protocol

Current BoardSource OAuth records org/user/payload only and atomically consumes
the token (board-sources/oauth-state.ts:24-82); Comms OAuth uses original org/user
(api/src/routes/comms/oauth-routes.ts:276-283,335-399); MCP OAuth state has no team
(mcp-oauth-state.ts:19-40,84-107). Preserve one-use deletion/CAS, add exact binding.

issueOAuthState runs in the admitted team scope and stores fixed purpose,
subject, session/capability generation, provider/issuer/audience/endpoints,
source ID/type/revision, exact pair, PKCE and redirect allowlist. Code/token
exchange uses the stored issuer/endpoints, never callback-supplied targets.
consumeOAuthState validates digest/purpose/provider/issuer/expiry, atomically
consumes once, then refreshes relevant UOA/capability authority and source
revocation. The callback continues the original exact team even if a browser
later switched team; it cannot use the browser's new scope to retarget. Store
tokens only in the bound team's vault after scoped source recheck. Failure is a
generic sign-in failure/status, not leaked account/connection metadata.

ProductWebhookSecret resolver currently scans product keys and returns the
first verified organisation (product-webhook-secret.ts:96-154). Board/comms
webhook endpoints enqueue unverified raw body/headers into the generic queue
(board-sources/webhooks.ts:59-104; comms-webhooks.ts:50-99). Meta verifies app HMAC,
which proves vendor identity, not owning team (comms-meta-webhooks.ts:48-65).

freeze verifyIngress as:
1. Bounded raw request size/header allowlist, provider enum and timestamp/replay
   verification. URL/token resolves one registered source capability; raw
   signature verification uses its exact key revision. For shared provider
   signing keys, each external resource/account/endpoint maps to exactly one
   active source binding before any content route is admitted.
2. Pending verification uses a dedicated encrypted InboundReceipt with provider,
   receipt digest, endpoint capability ID, received/expiry/consumed state and
   fixed size/TTL. No normal QueueJob payload/body until source authentication
   and target resolution succeed. Dispatcher returns receipt ID only.
3. Reject ambiguous multiple matches rather than choosing first/unioning
   organisations. Explicit fanout is allowed only where the protocol truly
   targets separately registered installs; each install independently verifies
   its own active binding and gets an independent exact-team job. No sibling
   content is read/combined to resolve it.
4. The consumed capability pins exact org/team/source/revision. Recheck source
   enabled/revoked epoch and required configured UOA authorizer. Admit ingress
   only for that source, then ordinary scoped parser/sync/content write. Signed
   body team fields must equal the pinned binding; they cannot grant scope.
5. Provider challenge responses remain narrowly typed challenge/ack without
   existence/content hints. Duplicate receipts are idempotent within source/
   team/provider event ID. No plaintext token/raw header/body logs.

## Queue claims, freshness, revocation, lease and paused work

Existing runtime/queue.ts:507-535 claims via SKIP LOCKED, increments attempt and
returns full payload. Acknowledge/nack already fence on id + attempt + processing
(:119-170); preserve that race protection and budget-slot retry behavior.
Introduce ClaimRef with immutable jobId/topicEnum/orgId/teamId/sourceKind/
sourceId/authorityGrantId/sourceAuthorizationRevision, attempt, workerId,
claimNonce, lockedUntil and claim expiry. Use one database-backed opaque claim
receipt protocol: generate 32 cryptographically random bytes per attempt, return
the base64url token once to the authenticated worker, and store only its SHA-256
digest in the private claim fence row. Bind it to deployment audience, registered
worker boot identity, the full immutable ClaimRef and lease. Token issue and
attempt/lease CAS commit atomically; no app-selected token or ownership fields.
The registered worker boot has its own opaque proof, stored digest-only; a boot
ID alone does not authenticate renewal/admission. No alternate receipt signature
or caller-created ClaimRef is accepted.

Claim is a disjoint union: TeamJobClaim has non-null real org/team/source/
authority references; ControlTickClaim has org/team/source/authority all null
and only a compiled maintenance kind/cadence bucket. A control tick cannot be
passed to admitJob/readClaimedPayload or the database signer. Its fixed handler
obtains new exact-team target receipts through its manifest; no synthetic team,
nullable-team wildcard or arbitrary service scope substitutes for that step.

| Target queue operation | Inputs | Result and validation |
|---|---|---|
| enqueueTeamJob | Scoped admitted transaction, closed TopicPayload, typed owned source, required authorizer capability. | Writes payload and tuple/fence atomically with source. Producer validates every resource ref. No caller-selected service authority or inherited actor snapshot. |
| claimNextJob | Authenticated worker service proof + closed topic enum + bounded lease duration. | Metadata ClaimRef only, no payload/error/auth snapshot. Fixed pending/due or expired-processing predicate, SKIP LOCKED, max-attempt limits and database clock. |
| admitJob | Opaque claim receipt + authenticated registered worker boot proof. | Fixed resolveCurrentClaim verifies digest, audience, current attempt/worker/processing/lease/source fence and returns the persisted immutable binding/authorizer ref privately to admission. Only then live UOA/team/epoch validation produces immutable TeamDataScope; caller tuple strings are never authority. |
| readClaimedPayload | New valid job-bound team transaction proof + ClaimRef. | Exact single payload and source; all tuple/source refs match. Source pause/deletion/revision check repeats under scope before handler. |
| renewClaim | Current id/attempt/worker/nonce fence and same immutable tuple. | New lease only; never extends UOA freshness/database assertion. Revoke/pause/changed source blocks renewed admission. |
| settleClaim | Same current fence + closed success/retry/refuse code + bounded retry time. | Fixed metadata update; returns accepted boolean only. Raw exception/body logs/error fields stay scoped; dispatcher gets coarse codes. |
| cancelOwnedJob | Normal selected-team source authority. | Cancel/pause fence atomically advances with source; old claim immediately cannot admit/settle effects. |
| claimControlTick | Private worker + closed SweepKind + cadence bucket. | Mechanical tick metadata only; cannot feed a normal content handler or carry arbitrary product payload. |

The trusted signer binds each proof to jobId/attempt/workerId/claimNonce/
sourceAuthorizationRevision and lease, plus the parent's actual database facts.
Private statement-time verifier checks the current processing claim, lease and
source/capability fence. Known user/team/credential revocation or source pause
invalidates subsequent statements immediately; live UOA proof lasts at most
30 seconds. A long provider call holds no content transaction; refresh job
admission before the next transaction. Renewal and stored role snapshots cannot
replace fresh admission. After reclaim, old attempt/fence cannot renew/settle/
send effects. Every transaction/retry receives a new assertion.

Immediate user jobs bind the source session/capability generation; configured
delayed/scheduled jobs bind their explicit long-lived source authorization grant
and captured UOA subject/epoch/exact team, not the creator's later active team.
A source grant is only evidence of who authorised configuration; the worker
still refreshes UOA authorisation for that exact team. Removing/changing the
authorizer, disabling the source, changing credential epoch or pausing work
advances its private admission fence atomically with the team-owned source.
Auth fence records contain stable refs/revisions/revoke state only, never prompts
or output and never copied membership authority.

Human/generative/external-effect sweeps require that configured authorizer.
A compiled mechanical lifecycle/indexing service capability may be minted only
from a broker-issued exact-team target lease for its fixed operation manifest.
It cannot author new work, invoke tools/model decisions, impersonate any user,
read arbitrary sources or issue arbitrary team IDs. The signer constructs this
capability from the authenticated service + closed manifest + current lease;
a request's actor=system string is never sufficient.

Paused/resume/schedule behavior stays pinned: an actor currently in sibling B
cannot resume A by guessed ID, claim a due A source under B, replace its authorizer
or move payloads to B. Reauthorization is explicit in selected original A, with
the original source tuple and new verified actor/revision. Failed live authority
produces scoped needs_reauthorization state, not a broader system fallback.
Existing final queued-run admission (queued-run-admission.ts:17-24) is retained.

## Closed sweep and startup manifest

The dispatcher may discover opaque org/team IDs because a service must find work,
but cannot discover labels/prompts/config/output/secret bytes. Fixed
claimSweepPage(kind, serviceProof, boundedLimit, opaqueCursor) returns only
targetId/orgId/teamId/targetRevision/authorityGrantRef/fence/leaseUntil and a
new database-backed opaque target receipt with the same digest/worker/audience
protocol as queue claims. resolveCurrentSweepClaim accepts only the matching
operation kind and current leased target, never arbitrary org/team strings.
Page cursor is another 256-bit digest-only private capability bound to kind,
worker boot/deployment, fixed last-sort key and a five-minute expiry. Fixed
cursor state is not content or caller SQL/filter JSON and cannot change kind.
Limits are fixed by the manifest, default 20, maximum 50 unless an existing
smaller limit applies. Database clocks and SKIP LOCKED or compare-and-swap
preserve due/lease semantics.

Only fixed structural status/due/epoch columns are readable by sweep owners.
Existing eligibility conditions encoded in content JSON are migrated into
explicit control envelope columns or evaluated after exact-team admission.
No sweep owner reads arbitrary config/metadata JSON. Each claimed target enters
normal scoped work, checks actual source predicate/revision, acts/enqueues
atomically and settles its fence. Refusal never means global privileged retry.

This is the exhaustive startup/timer operation list at the audited revision.
Names in the first column are the compiled SweepKind entries, not request input.
C = team claim then scoped operation; M = fixed mechanical metadata-only
maintenance; O = exact organisation identity/policy operation; G = verified
public descriptor/operational seed.

| Manifest kind | Current entry and line | Candidate/control envelope -> allowed continuation |
|---|---|---|
| executor_status_expiry C | worker-sweeps.ts:66; control/executor-status-sweep.ts:5-14 | Executor exact tuple/heartbeat epoch -> scoped status/refetch, never org presence roster. |
| task_set_due C | worker-sweeps.ts:67; task-sets/register.ts:19-31; state.ts:52-64 | TaskSet status/nextAttemptAt/revision -> scoped task_set.execute. |
| ticket_work_reconcile C | worker-sweeps.ts:68; ticket-work-sweep.ts:108,306-319,412 | AgentTicketWork due/status + exact job fence -> scoped ticket/session/run reconciliation; no global tickets/transcript read. |
| scheduled_trigger_due C | worker-sweeps.ts:89; control/trigger-scheduler.ts:32-77 | Trigger enabled/status/due/source revision -> scoped parse of config, captured authorizer and enqueue. Broker stops returning config or content target graph. |
| agent_reminder_due C | worker-sweeps.ts:98 | AgentReminder due/status/claim epoch -> scoped reminder delivery with captured authority. |
| gmail_send_due C | worker-sweeps.ts:114; gmail-send-sweep.ts:70-89 | GmailDraftAction held state/sendAt/revision -> scoped owner/action/token and final live external-send check. |
| active_call_expiry C | worker-sweeps.ts:131 | Call status/startedAt/revision -> scoped lifecycle close and team event. |
| dashboard_source_due C | worker-sweeps.ts:151; dashboard-refresh.ts:305-315 | DashboardDataSource enabled/status/due/claim revision -> scoped source config/ref graph and DASHBOARD_REFRESH_TOPIC. |
| board_source_due C | worker-sweeps.ts:175 | BoardSource due/status/epoch -> scoped source sync and authorizer. |
| board_webhook_renew_due C | worker-sweeps.ts:188; integrations subscriptions:170 | Registered board subscription expiry/epoch -> separate scoped renew per source; no credential union. |
| membership_domain_revalidate O | worker-sweeps.ts:206 | AutomaticMembershipDomain verified/due/status -> bounded DNS policy verification. No team content. |
| membership_reconciliation_resume O/C | worker-sweeps.ts:207 | Reconciliation lease/status/rule IDs -> fixed relay enumerates exact rule refs; each grant applies to its pinned UOA target, never arbitrary Team includes. |
| workflow_step_reap C | worker-sweeps.ts:227 | WorkflowStep status/lease/revision -> scoped run/step recheck and transition. |
| budget_reservation_settle C | worker-sweeps.ts:245 | Reservation own tuple/run status metadata -> scoped own reservation release; no amount/history enumeration. |
| push_claim_expiry M | worker-sweeps.ts:266 | PushSendClaim attempt/expiry/state only -> fixed claim release; no alert/body/endpoint secrets. |
| document_session_reap C | worker-sweeps.ts:297; document-session-reaper.ts:207 | DocumentSession state/lease/end time -> scoped preserve/pause/reap; captured data never unscoped. |
| cloud_browser_expiry C | worker-sweeps.ts:321 | Browser session lease/status -> scoped close/capture/retention via exact service lifecycle capability. |
| browser_control_expiry M/C | worker-sweeps.ts:326 | Control claim epoch/expiry -> fixed claim expiration; any session state/refetch after scoped admission. |
| deleted_agent_browser_reconcile C | worker-sweeps.ts:327 | Tombstone/agent-browser binding tuple/revision -> scoped retained state and release; no cross-team tab capture. |
| failed_trigger_delivery C | worker-sweeps.ts:344 | TriggerDelivery status/nextAttemptAt/revision -> scoped original source and live authorizer; retry stays original team. |
| mailbox_lease_reclaim M/C | worker-sweeps.ts:363 | AgentMailboxMessage state/lockedUntil/fence -> fixed release; source/body read only scoped. |
| stale_comms_reply C | worker-sweeps.ts:365 | CommsReply lease/state/revision -> scoped action/draft refusal or retry. |
| agent_delegation_reconcile C | worker-sweeps.ts:368 | Delegation state/lease/source fence -> scoped parent/child graph, no cross-team delegate context. |
| mailbox_dispatch C | worker-sweeps.ts:373 | Exact mailbox message envelope -> scoped body/run dispatch, at most 10 per tick. |
| runner_registration M | worker-sweeps.ts:389; worker-subscriptions-integrations.ts:353 | Authenticated worker instance + compiled provider/capability enums/coarse capacity -> fixed registry upsert. No caller metadata blob, team history or human labels. |
| execution_lease_renew C/M | worker-sweeps.ts:392 | Exact lease token/runner boot ID/attempt -> renew same tuple; no broad labelPrefix authority. |
| execution_lease_expire C | worker-sweeps.ts:406 | ExecutionLease due/fence -> scoped execution/task completion and release. |
| stale_runner_reap M | worker-sweeps.ts:410 | Worker registry lastHeartbeat and boot token -> fixed offline state/prune; never active content leases by guessed runner. |
| dead_queue_job_expire M/C | worker-sweeps.ts:416; lifecycle startDeadQueueJobSweep | Queue envelope expiry/attempt max -> fixed terminal claim; source/run effects scoped. Preserve terminal/outbox semantics. |
| pending_thread_batch C | worker-sweeps.ts:429 | Thread pending marker/status/revision -> scoped messages/authorizer batching, no global transcript scan. |
| comms_subscription_renew C | worker-sweeps.ts:447; integrations subscriptions:293 | Subscription expiry/source epoch -> per-source scoped renewal. |
| comms_incremental_due C | worker-sweeps.ts:466; integrations subscriptions:284 | Compiled connector enum + source due/epoch -> per-source scoped sync. Connector enum comes from code, not product discovery. |
| comms_endpoint_due C | worker-sweeps.ts:484; integrations subscriptions:255 | Endpoint enabled/due/revision -> scoped page/channel stream and source credential. |
| registry_sync G | worker-sweeps.ts:513; control/registry-sync-sweep.ts:105-177 | Fixed public registry attestation + run cadence/lease counts -> bounded known public importer. No private catalog read/update. Preserve REGISTRY_MAX_PAGES/RECORDS and session advisory lock. |
| deleted_message_embedding C | worker-sweeps.ts:520 | Tombstone marker/message tuple -> scoped derivative delete. |
| deleted_task_embedding C | worker-sweeps.ts:521 | Tombstone marker/task tuple -> scoped derivative delete. |
| pending_message_embedding C | worker-sweeps.ts:522 | Index status/source revision -> scoped text/basis/index only, no broker SELECT text. |
| pending_task_embedding C | worker-sweeps.ts:526 | Index status/source revision -> scoped task text/basis/index only. |
| executor_conversation_lease C | worker-sweeps.ts:542 | Conversation lease expiry/epoch -> scoped session event and release. |
| spreadsheet_idle_compact C | worker-subscriptions-core.ts:488; spreadsheet-sweeps.ts:115-130 | SpreadsheetHead idle/status/seq -> scoped journal/page check and compact enqueue. |
| spreadsheet_journal_prune C | worker-subscriptions-core.ts:489 | Spreadsheet head committed seq/retention -> scoped journal rows only, never knowledge version history. Preserve existing per-page 5000 cap. |
| spreadsheet_engine_migrate C | worker-subscriptions-core.ts:490 | Head engineVersion/source revision -> scoped page/attachment rebuild and exact engine-migrate job. |
| comms_meta_verify_due C | worker-sweeps-clients.ts:14-30; clients subscriptions:63 | Page connection due/status/revision -> scoped source credential/health; bucket tick contains no content. |
| deepwater_watch_due C | control/deepwater-worker.ts:161-165; runtime/deepwater-watch-state.ts:92-120 | ProductIntegrationRun due/status/reconcileSeq + exact team -> scoped advance and watch enqueue. Keep reconcileSeq supersession; current returned claim lacks team. |
| deepwater_unconfirmed_reap C | control/deepwater-worker.ts:121-125,169-173 | ProductIntegrationRun unconfirmed deadline/status -> scoped identity/status/notice; no org-run read before admission. |
| deepcrm_tools_due C | control/deepcrm-tools-sweep.ts:141-157,297-317 | ProductTeamEnablement enabled/due/health/revision -> scoped metadata.sync.identity then fresh exact-team UOA signing, probe/project/announce. Current dueTeams globally reads metadata; replace with envelope, preserve identity CAS. |
| realtime_replay_prune M/C | runtime/realtime.ts:483-533 | Fixed server cadence/retention plus storageLane/expiry -> metadata-only expiry claims, then exact-team scoped fixed deletion by leased IDs. No payload read, global broker delete or arbitrary cutoff. |
| deepsignal_key_separation M | worker/src/index.ts:103-105; runtime/deepsignal-mcp-identity.ts:223-258 | Fixed DeepSignal provider/purpose vault check -> bool or fixed failure enum only. Decryption/comparison stays internal vault operation; no global ciphertext list delivered to worker. |
| core_code_descriptor_seed G | Fixed integrated-product descriptor producer | Reviewed public connector manifest/version -> fixed descriptor upsert; cannot load/overwrite Team custom rows. Canonical builtin definitions are registered as TEAM_TOOL rows by admitted Team tool surfaces; no duplicate global builtin writer. |
| provider_transport_registration M | worker/src/index.ts:85-105,159-169 | Fixed deployment keys/provider IDs -> internal configured transport, no all-team credential preload. Resolve private credentials only after purpose+scope. |
| agent_email_retention C | worker-subscriptions-integrations.ts:342-345 | EmailMessage retention deadline/status -> scoped fixed retention delete and owned attachment lifecycle; no global mail contents. |
| api_approval_expiry C | api/src/services/api-maintenance.ts:41,122-124 | Approval pending/expiresAt/revision -> scoped expiration and conversation notice under fixed lifecycle capability. |
| api_agent_card_expiry C | api/src/services/api-maintenance.ts:75-89,125-127 | AgentCard and temporary browser-login card purpose/expiry/revision -> scoped card transition, exact browser/session/run cancellation; no userId/org-only actor. |
| expired_refresh_retirement I | api/src/services/api-maintenance.ts; immutable AUTH315 | Original live BOOT and fixed five-minute tick -> fixed DB-clock expired-family retirement and generation invalidation; no token material output, caller cutoff or raw credential scan. |
| api_push_presence_expiry C | api/src/services/api-maintenance.ts:97-103,131-133 | PushSurfacePresence exact tuple/expiry -> scoped presence cleanup; no orgwide channel/badge visibility. |
| api_local_inference_expiry M/C | api/src/services/api-maintenance.ts:110-117,134-136 | Challenge/attempt expiry/fence -> fixed challenge expiry; scoped attempt payload erase/lease release and status effects. |
| api_bootstrap_state I | api/src/index.ts:453; api/src/lib/server-context.ts:171-185 | Fixed configured no-IdP/install-initialized predicate -> bootstrap-needed boolean and private one-use capability flow. No unrestricted user count as content authority. |
| reconcile_policy_seed O | api/src/services/policy-seed.ts via admitted sign-in/team-switch (reconcile-cli.ts retired) | Reviewed code policy version + exact org directory -> fixed idempotent ORG_ACCESS_POLICY seed; live/issuer role authority, no copied first local owner attribution fallback. |
| reconcile_protected_grants C | retired with reconcile-cli.ts; historical backfill complete, live path is the owning policy mutation | Exact team/agent migration envelope -> scoped protected tool-grant validation; no unscoped Agent.toolPolicy scan. Historical lineage repair is offline migrator only. |
| reconcile_pa_grants C | retired with reconcile-cli.ts; owning request path is personal-assistant.ts | Exact per-team blueprint/PA instance/version -> scoped default grant seed; no org/user shared PA row. |
| reconcile_contacts C | retired with reconcile-cli.ts; one-off fold already applied, live paths own new rows | Exact team/source migration envelope -> scoped contacts/CRM disclosure read, name folding and projection. Unresolved lineage backfill is offline migrator only. |
| local_directory_asset_gc I/O | Planned dedicated local identity/brand store only | Fixed expired/retired local directory asset IDs/purpose/owner/revision -> delete own separately stored object after active-pointer recheck. No team Attachment lookup or arbitrary supplied storage key. |
| import_staging_expiry M | api/src/services/api-maintenance.ts; immutable core311 | Exact expired staging receipt and captured source presence -> fixed staging ciphertext/presence retirement; no plaintext read or caller-selected batch. |
| model_subscription_vault_erasure M | packages/model-subscriptions/src/subscription-vault-erasure.ts; immutable core37/313 | Original captured retirement/mint address and exact mechanical receipt -> repeated fixed erasure attempt with DB-clock cooldown; never current-pointer substitution or unproved terminal settlement. |

The table includes background intervals living outside worker-sweeps.ts; moving
one into a timer module cannot grant extra privileges. Registry sync currently
finds global run cadence then calls syncRegistry on unrestricted Prisma; its
replacement gets only cadence/claim metadata and writes validated public
descriptor DTOs. DeepCRM current dueTeams selects all enabled metadata and sorts
in application code; explicit lastAttemptAt/health/revision envelope replaces
that global metadata scan. Its actual probe already signs for the captured
exact team and records identity CAS (deepcrm-tools-sweep.ts:215-271); preserve it.

Fixed realtime prune uses the database clock, one original sixty-second control
tick and the existing twenty-four-hour retention window for both durable logs.
Each expiry receipt retains the exact original tick id/fence/nonce digest.
An ordinary sweep-page entry cannot claim replay without that tick. The expiry
selector retains older branches unchanged, adds the thread-stream lane and
includes durable realtime rows whose explicit expiry is NULL.
The append-only `20260930131650_original_sweep_control_delegation` correction
delegates ordinary sweep kinds to their original compiled RPC, which consumes
the exact transaction-bound control nonce once. The wrapper validates a replay
refusal locally; it never makes the nonce reusable or skips original admission.
claimReplayExpiryBatch returns only bounded original claim metadata: opaque
target/receipt ids, exact org/Team, lane, revision, fence, nonce and BOOT id.
Its physical key is resolved only after admission. The discovery owner has no
payload SELECT or content DELETE grants.
The runtime uses the private receipt's actual UUID or PostgreSQL BIGINT key,
preserving values above JavaScript's safe integer limit. Its callback receives
an exact Team-bound opaque claim; no event content can be hydrated by that
mechanical scope. deleteClaimedExpiredEvent consumes only its original frame
through the fixed control RPC. A separate NOLOGIN owner has thin metadata
and DELETE privileges, with exact-row RLS; it never selects either payload.
It rechecks the original tick, BOOT, source, receipt and DB clock after lock
waits, then marks only that pinned transaction's exact effect terminal.
A serving role cannot invoke arbitrary
retention/window or query/delete payload by guessed ID. Prune discovery privilege
is not replay-read privilege.

Independently admitting a notification recipient establishes its private Team
frame; it does not alone serialize the original author's retirement against
the recipient's eventual commit. The required fixed dual-source AUTH221
consumer and actual held-effect proof are specified in
[original notification producer commit](original-notification-producer.md).
That purpose remains an implementation and release gate.

Reuse RealtimeEvent for transient document_op, spreadsheet_op, thinking and
presence delivery kinds. Persist strict kind-specific payload/source references
under ordinary team assertion; publisher chooses deliveryKind and replay=false,
computes expiresAt from database now()+60 seconds, and excludes them from replay.
Existing durable websocket events use replay=true; ThreadStreamEvent retains its
existing durable lane. No caller-set transient/global flag relaxes RLS. The
NOTIFY DTO has exactly version, opaque event ID, org ID, real team ID and
storageLane (realtime_event or thread_stream_event), never payload/source names/
recipient list. Hub hydrates only after subscriber exact tuple/generation matches
and its scope/resource/disclosure checks pass. An expired transient recovers
through existing scoped document/sheet bootstrap or presence refresh, not replay.

Known mechanical tick topics are only:
BOARD_SOURCE_WEBHOOKS_RENEW_TOPIC, COMMS_SUBSCRIPTIONS_RENEW_TOPIC,
COMMS_SYNC_INCREMENTAL_SWEEP_TOPIC, COMMS_ENDPOINT_SWEEP_TOPIC,
COMMS_META_VERIFY_SWEEP_TOPIC, TICKET_WORK_SWEEP_TOPIC and
AGENT_EMAIL_RETENTION_TOPIC. Tick payload is strict kind/bucket (plus compiled
connector enum or fixed machinesOnly mode where required); every continuation
uses its manifest per-target claim. All other registrations in
worker-subscriptions-core.ts, worker-subscriptions-integrations.ts,
worker-subscriptions-clients.ts, worker-subscriptions-clients-alerts.ts,
task-sets/register.ts and deepwater-worker.ts are TEAM_CONTENT_JOB unless the
specific automatic-membership identity relay is O or verified incoming receipt
is the capability path above. Unknown topic rejects at producer and subscriber
registration. No tick topic passes the existing global Prisma to its handler.

Local API boot currently invokes runReconcile (api/src/index.ts:468), which reads
all organisations with the first local owner, then global tool/PA/contact
backfills. Serving/local mode is no exemption: use the fixed policy seed and
per-team continuations above for valid owned rows; historical ownership repair
runs once offline with migration credentials. The serving process cannot retain
an unrestricted credential just because it embeds the worker or runs locally.

## Refreshed browser and execution-scoped tool catalogue

The 6a87572 refresh preserves a new writeOriginGate(tx) plus postcommit cache
receipt (worker/src/run/browser-cloud/session-pool.ts:157-181), and adds a transaction
argument to withLockedLiveSession (browser-tool-access.ts:107-125). runAct now
uses that same tx for origin gate writes (browser-tool-act.ts:53-90). Preserve
the same pinned scoped transaction and receipt-after-commit behavior; an RLS
wrapper must not substitute a base/global client inside the locked callback.

Freeze acquireScopedBrowserControl(scope, ownedRun, ownedSession, grantRevision)
as exact org/team/run/session/browser/principal + control-epoch claim with a
short bounded lease. Every findLiveSessionForRun, personal grant, source basis,
cookie import and origin gate read validates the full tuple before private-owner
or origin restrictions. CDP/session cache keys include immutable org/team/
session/control epoch; no existing socket/cache entry is authority for a newly
admitted team. Reclaim/revoke expires its control capability and removes the
socket entry. Tab capture, close hooks and retention use the same target lease.

Network gestures use the existing bounded control-gesture transaction and cannot
extend proof expiry; transaction/gesture deadline is capped by remaining
admitted validity. Fail before a gesture when that window is insufficient;
expiration cancels the controlled gesture and prevents subsequent persistence/
observation delivery. Long tab capture/close network work holds no transaction,
uses the exact target lease, then renews admission for its short persistence.
Before returning observations/snapshot bytes to a model or
person, revalidate current control/source grant and record disclosure under the
same team; owner-only browser basis is team + subject, never user-only across
teams. A rollback cannot mark a cache write durable. Preserve existing granted
origin checks and untrusted-page-data framing.

ToolCatalog's refresh adds correctable selection errors
(packages/runtime/src/tool-catalog.ts:28-37,258-341), not new authority. Build
each execution-scoped snapshot from immutable public descriptors plus exact-team
tools/grants. capabilityId/groupId/operationId lookup searches only that snapshot;
unknown-operation messages may echo bounded caller input, never resolve a
foreign team label/guide. loaded IDs, active set and revision cannot be reused
across teams/resumed runs without revalidation. A correctable failure does not
admit a broader catalog or skip live grant/source revision checks.

## Exact I/O/G operations adjacent to M/Q

| Existing table(s) | Fixed target function / DTO | Authority and forbidden fields |
|---|---|---|
| User | resolveStableSubjectRef; getLiveUoaProfile -> stable ID plus bounded UOA-owned display/avatar URL projection. | Verified same subject or explicit live UOA roster policy. No local email/name/avatar/password authority; stable ref only persisted for UOA. |
| Organization / Team | getLiveDirectoryBrand -> stable binding + live UOA name/slug/palette/logo URL/address. | Directory grants nothing. Clear deprecated User.avatarAttachment and Organization.logoAttachment pointers; UOA-bound rows use live UOA URLs only and never dereference team Attachment. |
| LocalDirectoryAsset (planned) / local_directory_assets | localDirectoryAssets.create/replace/read/delete -> current local_profile or local_org_brand reference/revision and authenticated image gateway. | Exact no-IdP subject/organisation ownership and closed purpose contract below; separate object namespace with no Attachment FK/dereference. No profile bytes persisted for UOA-bound identities/orgs. Existing local uploader/brand surfaces are preserved. |
| OrganizationMember / TeamMember | liveUoaRoster relay; local install explicit membership methods only. | No durable UOA membership authority or include(content). Member UOA DTO exposes only identity/role allowed by UOA, no team activity/hints. |
| DeviceToken / WebPushSubscription / PushRegistrationGeneration | registerOwnTransport / selectOwnVerifiedTeam / rotateOwnRegistration / revokeOwnTransport -> owned slot/status/version and selection generation. | Stable subject/session + provider proof; one verified selected org/team per installation. Internal endpoint/token secrets never list output. Registration or selection change invalidates old send claims immediately; content hydrates only under current selected scope. |
| VoiceInstallation | registerOwnVoiceInstallation / revokeOwnVoiceInstallation -> own opaque ID/platform/status. | Same subject/device proof only; labels/settings live in team extension, no calls/transcripts nested. |
| PushCredential | getProviderCredentialStatus / configureProviderCredential. | Deployment operator capability, not org-admin alone. Status only provider/configured/APN environment/topic or FCM project metadata, no secretref/secret/private key. Source push-credentials.ts:190-215 already redacts; preserve. |
| BootstrapToken | consumeBootstrapCapability -> consumed boolean/binding flow above. | Hash at rest, short expiry, once only; no GET plaintext token/list. |
| RateLimitBucket | admitRateLimit(closedBucketKind, internalDigest, boundedCost) -> allow/retryAfter. | Server-calculated digest, fixed window/limit per enum. No arbitrary bucket query, counters or identity enumeration. |
| RealtimePruneState | claimReplayPruneCadence / claimReplayExpiryBatch. | Private service/TTL constants only; metadata receipts then exact-team scoped delete. No payload SELECT or direct content DELETE. |
| ExecutionRunner | registerOwnRunner / heartbeatOwnRunner / listCapacityForAdmittedExecution -> compiled provider/capability/coarse capacity. | Authenticated boot identity; team lease is exact-team. No metadataJson, host labels, other-team workload/counts/details. |
| IntegratedProduct | listPublicProductDescriptors -> code manifest slug/name/summary/category/launch docs/public auth-mode/capabilities. | Trusted seed only; private install/link/team enablement/config excluded. |
| McpCatalogOrganizationLock | setOrgPublicCatalogRestriction -> public descriptor ID/restriction. | Live org-admin, exact org; descriptor kind must be PLATFORM_DESCRIPTOR, no private entry dereference. |
| McpRegistrySyncRun | claim/finishPublicRegistrySync -> status/times/coarse counts/fixed enum. | Authenticated descriptor service/operator; no failuresJson/raw errorText to members, no private catalog contents. |
| PlatformBanner / PlatformNewsArticle / PlatformNewsImage | getPublishedPlatformNews / getPublishedNewsAsset. | Operator authors explicit platform-only content; public published revision and own published image only, no team-origin attachment references. |
| PlatformNewsReadState | get/setOwnPlatformNewsReceipt -> lastPublishedVersion/muted. | Current subject; no team read history, no cross-subject receipt enumeration. |
| EmailSuppression | admitRecipientDelivery(admittedSendRef, actualRecipient) -> permit/refuse. | Sender service for exact scoped approved send, recipient matches send; global address safety store cannot be listed/searched by members. Detail/provider response stays internal. |
| AutomaticMembershipDomain | claim/verify/revalidateOrgDomain -> normalized domain/status/structured DNS proof/expiry. | Fresh org-admin for mutation; fixed DNS verification. No raw DNS dump, product rows, mailbox/address includes. |
| AutomaticMembershipRule | get/setOwnTeamDomainRule -> exact team/domain/enabled/health code. | Team content access policy row is T; selected exact team. Org broker may relay fixed rule IDs/status for org access governance only, not read content or mutate via arbitrary team body. |
| AutomaticMembershipGrant | relayVerifiedDomainGrant -> subject-private receipt outcome/code/time. | Fresh org-scoped assertion for configured admin, same external org, pinned target team, authorized subject/epoch. Calls UOA addTeamMember with no role/backend bypass; never local membership writes. |
| AutomaticMembershipReconciliation | claim/advanceDomainRelay -> fixed cursor/status/counts/rule refs. | Fixed org identity control capability and short claim lease; grant work enters exact target rule capability. No raw lastError/profiles or arbitrary all-team includes. |

Automatic-membership-grant.ts:103-121,246-310 already refreshes the configured
admin proof and calls UOA addTeamMember; preserve that authority while freezing
control projections. Failure/revocation pauses rather than inventing backend
membership authority. Org access governance may list/select target UOA teams;
that directory exception never lists their projects or historical product state.

## Dedicated local directory assets

Preserve the existing no-IdP local avatar and organisation-brand capability through
a coherent control asset store, rather than deleting the feature or opening an
Attachment exception. UOA continues to own its identity/branding: use its live
profile/brand URLs/references and do not download/persist those image bytes or
copy its fields into this store.

Planned LocalDirectoryAsset / local_directory_assets is an identity/control
table, not T content. Closed immutable purpose = local_profile | local_org_brand.
Columns: id, organizationId, userId, purpose, opaque storageKey, mimeType,
byteSize, contentDigest, width, height, revision, createdAt, retiredAt,
deleteAfter. There is no AttachmentId, Project/Team/Channel/Message ref,
filename/path, arbitrary metadataJson or caller-selected storage key.
local_profile requires userId; local_org_brand requires userId null. Both
require a proven no-IdP organisation with Organization.externalOrgId null.
The profile subject must be a local identity, not a UOA relying-party subject.
Kind/owner/purpose cannot be changed by replace.

Replace the deprecated pointers with User.localAvatarAssetId and
Organization.localBrandAssetId. Integrity validation checks organisation,
subject ownership and exact purpose; UOA-bound owners require these refs null.
Org/user pointers must refer to the current revision of their own purpose.
No content relationship may target a LocalDirectoryAsset as a general file.
The namespace is generated by the service in shared durable storage outside all
checkouts; it is disjoint from team uploads and public platform-news images.
No content-hash dedup/guess resolves a team Attachment into a directory image.

| Fixed asset operation | Authority / closed input | Output / enforcement |
|---|---|---|
| localDirectoryAssets.create | Current verified no-IdP session proof, purpose and bounded decoded image bytes. Own stable local subject for local_profile; current local org owner for local_org_brand. | Generates object key/row ID/revision and atomically installs only the owned directory pointer. Reuses existing supported image limits/formats/decoder checks and metadata stripping; no arbitrary URL fetch or original path. |
| localDirectoryAssets.replace | Same authority + currently owned asset ID and expected revision + image bytes. | New immutable version/key; CAS owned pointer and retire former row. Cannot adopt an existing team upload, another subject's image or another org asset. |
| localDirectoryAssets.read | Current authenticated directory/roster entitlement for exact local org/subject, or the existing configured local-install public sign-in-brand context for that one org-brand purpose. | Existing gateway streams only the current published identity/brand bytes; no raw storage bearer URL, revisions/history/list/search or team Attachment lookup. Public sign-in context cannot name arbitrary org/profile/asset IDs. |
| localDirectoryAssets.delete | Own no-IdP subject or current no-IdP local org owner, owned pointer and expected revision. | Atomically clears that one pointer and retires its separate object; fixed later GC accepts only recorded expired/retired IDs and checks no active pointer. |

Authentication proof is verified server-side against current session/revocation
and explicit local no-IdP role authority; request userId/orgId/owner flags never
authorise it. NOLOGIN directory-asset owner has only LocalDirectoryAsset columns
and the exact local-auth/owner/pointer fields needed by these functions, no
Attachment/storage-ledger or content table privileges. Serving/auth roles have
EXECUTE only on named checked functions, no direct enumeration or SET ROLE.
Roster output is identity-only and never exposes file metadata/history.
The existing profile/avatar/branding controls and IdentityTile consume the
dedicated gateway; no new product surface or alternate uploader is introduced.

Migration proves original directory-upload purpose and exact local identity/org
owner before moving an asset once to the separate namespace, updating its
purpose-checked pointer and clearing the Attachment pointer. A team file merely
reused as an avatar/logo is not proof: ambiguous/mixed lineage quarantines,
including byte/source pointers, until audited explicit ownership resolution.
Do not publish/copy a team object as a directory asset or assign it by name,
author/current membership or content hash. Preserve old bytes and migration
evidence; old download capabilities are revoked/drained by the parent rollout.

## Verification and delivery dependencies

These checks are required before either exceptional protocol is considered done:
- Manifest closure: every 295-model entry has its exact branch; all 17 M and 7 Q
  decisions above match database manifest; every registered topic, timer,
  boot read and native SQL call is covered. Unknown operation/schema kind
  rejects. Lint prevents generic unscoped serving/worker client imports.
- Roles: actual deployment runtime/auth/policy/dispatch/descriptor logins
  cannot SELECT forbidden columns, SET ROLE to any owner, mint assertions,
  execute arbitrary helpers, read secret keys or bypass forced RLS. Verify
  function search_path, PUBLIC grants and exact column RLS predicates.
- Malformed projection: inject extra text/credential/foreign refs into every
  policy/catalogue/capability JSON and prove strict DTO rejects/omits it.
  Private rows with public/system flags remain inaccessible in sibling team.
- Bootstrap: same-org second team is directory-only then empty scoped roots;
  crash between binding/session/seed, first-request concurrency, retry,
  requested target mismatch, no-IdP versus bound UOA, divergent legacy links.
  No Project/board/channel/home/docs DML succeeds using auth credentials.
- Alternate auth/callbacks: same subject owns A and B; A paired/voice/OAuth/
  machine code cannot read/write B before or after browser switching.
  Expired/consumed/cross-purpose/changed issuer/source revision/wrong epoch
  proof fails; OAuth one-use race and original-team callback preserved.
- Queue: payload unavailable before admission; stale id/attempt/worker/nonce
  cannot read/renew/settle after reclaim; source pause/deletion/revocation
  races, 31-second UOA expiration, lost lease during transaction, retry fresh
  transaction proof, exact authorizer and captured tuple across scheduled
  work. Preserve existing budget-slot retry and terminal/outbox tests.
- Sweeps: two sibling sentinel datasets, several replicas and restart;
  dispatcher gets only fixed envelopes, per-target continuation scoped.
  Revoked configured authorizer cannot generate/send; mechanical capability
  cannot call generative/external-effect handler or arbitrary source. DeepCRM
  identity CAS, DeepWater reconcileSeq and registry caps/locks remain intact.
- Org spend/storage cap: two teams independently fit but concurrently exceed
  one inherited cap; permit/block semantics and reservation idempotency remain.
  Include personal-subscription spend/tokens and assert they do not consume,
  reserve or degrade the organisation funding route.
  Real budget predicate role has only listed columns and strict output shape;
  attempt arbitrary filters/target team/metadata projection/SQL fails.
  Org total used/reserved/remaining bytes/tokens/USD never appears in user DTO,
  alert, exception, refusal message or logs; team summaries remain accurate.
- Assets: UOA avatar/org logo cannot resolve own/sibling team Attachment by ID
  or persist profile/brand bytes. Positive no-IdP create/replace/read/delete and
  existing avatar/brand rendered flows remain usable through LocalDirectoryAsset;
  wrong subject/org/purpose/revision, UOA owner, guessed inactive image, arbitrary
  blob key and team-file pointer are refused. Public news image cannot point at
  team bytes; local sign-in-brand getter cannot fetch profile/team media.
- API/browser/async matrix in the parent flow audit exercises every positive
  A/B path and indistinguishable sibling refusals, offline outboxes, SSE replay,
  caches/drafts and actual downloaded bytes. Green mocked tests alone do not
  establish this result.

Implementation tranches must depend on approved schema kinds/roles and directory
inversion first, then transaction admission, then broker contracts/queue envelope
and route/worker callers, then flow cleanup and durable signed-in verification.
A broker callback that still requires unrestricted Prisma is a delivery blocker,
not an acceptable temporary exception. Update the affected routed standards and
the deployment upgrade contract in the implementation, after both review gates.

No tests/build/server/live data mutation were run for this audit-only amendment.
