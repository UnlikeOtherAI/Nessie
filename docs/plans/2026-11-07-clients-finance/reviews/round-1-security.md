# Round 1 — Security, agents, reliability and testability

Finance needs an explicit selected-team service boundary before it reuses CRM discovery. The draft correctly separates live customers from fictional finance, but its work packages do not yet specify enough observable behaviour to prevent permission leaks, duplicate effects or misleading agent success claims. The findings below distinguish inspected source from proposed implementation requirements. They do not assert that a future Finance backend already exists.

Reviewed in dedicated worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-a200e8f2, branch t3/review-security, from the supplied committed discovery base. Read AGENTS.md, the discovery README, CRM authority/access/create/audit services, the MCP access wrapper, Finance mock store, CRM standard and Site Agent Toolbox contract. Used the nessie-skills Unslop skill fetched through GitHub. No product changes, servers, builds or live-account verification were performed.

## R1-SECURITY-01 — high — Optional CRM scope is unsafe as a Finance boundary

Source-verified: api/src/services/comms/crm-records/service.ts, createCrmRecordService.list, calls listVisibleCustomerAuthorities and filters by team only when query.teamId exists. customer-authority-access.ts resolves authorities using visibleCommsTeamIds. The CRM standard explicitly describes a directory spanning entitled teams. This confirms that the README's discrepancy is grounded in an actual broad service interface, although this inspection does not establish the complete behaviour of visibleCommsTeamIds for every caller.

Failure: an otherwise legitimate Finance picker omits teamId, or a direct caller supplies another entitled team's ID. Reusing the directory interface without a stricter gate can violate the selected-team rule even when upstream CRM permissions are correct.

Decision: W02 must require a selected-team scope and compare it against authenticated tenant.teamId before discovery, reference resolution, export or mutation. Reject mismatch rather than silently switching. W03 should reuse presentation and authorised provider adapters after this boundary exists. Acceptance must inspect outbound calls and response bodies, not merely visible rows. Organisation ownership cannot bypass this boundary.

## R1-SECURITY-02 — high — Viewer redaction must govern derived answers too

Source-verified: customer-provider-resolution.ts builds customerViewer from the actual actor, UOA identity and request ID. Its DeepCRM contract delegates the reader's current session for the authority's exact team; DeepCRM applies record visibility and field redaction. crm-records/access.ts uses that viewer for provider resolution. There is no basis for a Finance service account to resolve more fields and redact only the final screen.

Failure: a restricted billing email is absent from a picker row but appears in search suggestions, an exported invoice draft, a conversation result, cached labels or a recipient count. A hidden invoice can also be inferred by subtracting visible rows from an unfiltered total.

Proposal: W02/W08 define field-level response allowlists and aggregation populations. Search, suggestions, pagination counts, exports and model inputs must use the same authorised population. Where Finance evidence has its own permission, label its historical origin explicitly; never use it to repopulate denied current CRM fields. Distinguish incomplete authorised summaries from organisation-wide totals without revealing excluded amounts or identities. Specify whether even exclusion counts are permitted.

## R1-SECURITY-03 — high — Historical evidence needs a narrow identity exception

Source-verified: the CRM service says fields do not persist locally; audit.ts records structural references. The project authority rules prohibit durable duplicate UOA profile and membership stores. The README proposes an issued document snapshot, which is a design decision rather than an existing backend capability.

Failure: a broad “party snapshot” stores the signed-in preparer's UOA email/avatar or copies every CRM relationship into a finance customer table. Later CRM denial is bypassed through that table.

Decision: W05 must enumerate immutable commercial evidence fields, their source, access policy and retention separately from actor references. Store UOA subject references for people acting in Nessie; do not identify customers by matching sign-in email. CRM contact roles, issuer identity and authenticated operator identity are separate. An issued recipient address can be retained as document evidence under a defined Finance grant; that does not authorise current-profile lookup. Open prerequisite: legal retention and erasure requirements per enabled jurisdiction remain unverified.

## R1-SECURITY-04 — high — Recovery is an exact operation contract

Source-verified: create-attempt.ts binds receipts to organisation/team/actor/key, UOA subject, input hash, authority hash, object and schema versions. Completed retries reread the record through the current provider. Pending replay is limited to 23 hours within the documented upstream 24-hour contract. Confirmation continuations and unknown outcomes have explicit states. New pre-dispatch failures differ from previously dispatched uncertainty.

Failure: Finance retries CRM create with a new key after a lost response, treats access loss as proof nothing happened, or repeats a stale operation after the upstream replay window. One invoice workflow can then create two clients. A generic REC-001 “original result or unresolved” test misses argument changes, identity changes and concurrent replicas.

Decision: W06 must consume the existing CRM receipt contract, never wrap it with a fresh-key retry. Define independent invoice-save receipts and operation transitions; a client created successfully remains an exact reference if invoice save fails. Unknown financial provider outcomes require reconciliation by immutable operation/provider IDs. Provider replay duration is an external prerequisite, not a universal constant copied from CRM. Do not delete uncertain receipts or stuck jobs to recover.

## R1-SECURITY-05 — high — Page assistant parity does not mean identical execution identity

Source-verified: clients-crm-access.ts requires clients_read or clients_write and derives a selected scope before invoking CRM. Site Agent Toolbox describes a separate protected current-page conversation with closed browser tools, page epochs and no general worker catalogue. A browser dispatch is expressly not proof of business commit. CRM human calls attest a human viewer; autonomous worker authority must not be fabricated as that viewer.

Failure: W11 exposes Finance server tools to the page assistant as if it were a general worker, or reports “invoice issued” after clicking a button despite an uncertain save. An agent may also reuse an earlier page's client reference after navigation or team retirement.

Decision: split W11's acceptance by HTTP, structured MCP, worker and current-page browser paths. Reuse canonical business authorisation while retaining each path's actor/delegation and page-fence contracts. Require authoritative readback/receipt before claiming an effect committed. Apply existing permission/confirmation policy for the actual operation; do not invent universal human approval for all finance actions. Demo affordances must never dispatch real issue, send or pay operations.

## R1-SECURITY-06 — high — Ingestion and audit can bypass the intended privacy boundary

Source-verified: CRM audit deliberately retains structural references rather than CRM values. Site Agent Toolbox stores bounded structural observations and reviewed generic procedures, not raw page snapshots. The README says uploaded text is evidence, but W06 lacks a concrete adversarial ingestion criterion.

Failure: a PDF instructs the assistant to send customer data elsewhere, changes extracted bank details, or embeds active content. An error logger then retains the document text, bearer URL or provider response. A shared teaching procedure accidentally publishes client names.

Proposal: extraction outputs are typed candidates with source locations, provenance and explicit accepted corrections. Uploaded content cannot supply tool authority, recipients or permission grants. File fetch/download authorisation must bind selected team and current entitlement; use bounded parsing and existing file-service controls. Define an audit schema with operation IDs, actor references, transitions and provider receipt references; redact payloads and secrets from telemetry. Detailed financial evidence belongs behind its own grant and retention policy, not an unrestricted audit blob.

## R1-SECURITY-07 — high — Background freshness and rollout need independent gates

Source-verified: Finance mock-store.ts resets tab-local state when team-content generation changes. This is no evidence of durable cancellation or backend grant freshness. The README correctly retains the platform-superAdmin rollout policy and distinguishes unavailable from zero.

Failure: a queued export finishes after membership revocation; its notification contains customer totals. An old team request returns after a switch and overwrites the new view. A provider outage produces a plausible zero summary. Removing a navigation link leaves direct/API/tool access enabled.

Decision: W04/W12 specify server-side capability admission independently of navigation visibility. W07/W08 require grants checked at execution and delivery, fenced cache/result writes, bounded retries and explicit partial-provider status. Cached data needs principal/team/authority scope and a freshness rule; mutation revision alone cannot prove unchanged viewer grants. Existing immutable history must remain interpretable when a capability is disabled. Rollback must block new effects without erasing uncertain operations awaiting reconciliation.

## Proposed unchecked evaluations

- [ ] SEC-E01 — Given two entitled teams and a caller selected in A, request Finance search with B, no team, forged record and stale cursor. Expected: refusal or explicit A-only contract before provider access. Negative: no B labels/counts. Evidence: API responses and captured provider scopes.
- [ ] SEC-E02 — Given a reader denied one record and one field, search exact hidden values, inspect totals, export and ask the assistant. Expected: only authorised facts under the declared aggregation policy. Negative: no hidden match, recipient or inferred amount. Evidence: paired reader/admin fixtures and payload assertions.
- [ ] SEC-E03 — Given a committed CRM create with lost response, reload and retry concurrently on two replicas using the same key. Expected: one client, exact reference and independently recoverable invoice save. Negative: no new key or duplicate. Evidence: receipt states, provider call IDs and database assertions; repeat with changed input and expired replay window.
- [ ] SEC-E04 — Given grants revoked after preview and before queued execution/delivery, perform issue/export through UI and supported agent interfaces. Expected: current authority refuses; uncertain prior effects remain reconcilable. Negative: no sensitive notification or false not-applied claim. Evidence: timed barrier test and authoritative readback.
- [ ] SEC-E05 — Given a malicious PDF and a valid document, extract and review both. Expected: typed proposals with evidence; malicious instructions remain inert. Negative: no unsolicited tool dispatch, recipient substitution or raw payload in logs. Evidence: extraction output, tool trace and telemetry inspection.
- [ ] SEC-E06 — Given an in-flight A request, switch team, mode or page before response. Expected: old result retired; demo reset touches only mock state. Negative: no real client with fictional amount or stale browser action. Evidence: headless delayed-response journey and request assertions.
- [ ] SEC-E07 — Given provider timeout after dispatch and later reconciliation success, run supported recovery. Expected: one effect and truthful pending-to-complete transition. Negative: no manual deletion or repeated financial action. Evidence: durable receipt history and provider result.

These are future acceptance cases, not passed tests. W01–W12 need criterion ownership, fixtures, exact supported interfaces and evidence locations. Browser cases run locally headless; database tests use the prescribed Turbo path with DATABASE_URL, and mock source-parity checks cannot establish live security.

## Decisions for the coordinator

Resolve the selected-team service boundary first; define authorised aggregation and historical-evidence access next. Assign separate operation/actor contracts to each agent interface. Before P2, settle receipt retention, provider replay/reconciliation prerequisites and audit field policy. Before broader rollout, require revocation, delayed-response and partial-provider cases with explicit evidence. This review establishes source risks and design requirements only; it does not verify external provider behaviour, live UOA grants, legal compliance or any later discovery round.
