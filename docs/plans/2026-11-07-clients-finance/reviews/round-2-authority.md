# Round 2 — Data authority and architecture

The revised plan closes the round-1 authority choices at the design level. Three lifecycle contracts still need decisions before durable Finance references or provider ingestion ship. None is a demonstrated current Finance defect: the current Finance surface remains a fictional in-memory mock.

Reviewed base: aa2ea5e3b3189e58835c1eb71f74cd04d537913e. Worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-7162af7f. All seven plan documents and the round-1 authority report were read. Source checks included api/src/services/comms/access.ts and crm-records/resolution.ts, plus the revision-pinned deepfinance.live README through the GitHub connector. Unslop was read through that connector after gh reported no authentication. This report changes no product code and executes no implementation evaluations.

## Prior-finding disposition

R1-AUTHORITY-01 is closed as a source question. visibleCommsTeamIds admits only the live selected team for a human actor; optional query.teamId is not evidence of a leak. The revised README and architecture reference contract preserve that guard. Correcting stale directory prose remains future implementation work.

R1-AUTHORITY-02 is partially resolved. Identity and observation versions are now explicitly separate, and W02 owns the binding lifecycle. The remaining reconnect fencing problem is R2-AUTHORITY-01 below. The design has not demonstrated a stable adapter namespace or implemented its lifecycle.

R1-AUTHORITY-03 and 04 are closed in the proposed contract: actual ready DeepCRM capabilities govern selection, and observations are never debt or inferred pipeline. resolution.ts still explicitly refuses non-DeepCRM storage. Runtime capability and negative-path evaluations remain unchecked.

R1-AUTHORITY-05 and 06 are closed as design decisions. Billing roles are separate; snapshots have a bounded commercial allowlist, issuing-actor source rights, provenance and an independent historical-document permission. This is not executed evidence of those protections. Jurisdiction retention remains an explicit prerequisite rather than a discovered legal entitlement.

R1-AUTHORITY-07 is partially resolved: failed reads preserve links and automatic merge inference is prohibited. Reviewed mapping now exists as a concept but its concurrency and financial-history effects remain unspecified; see R2-AUTHORITY-02.

R1-AUTHORITY-08 is closed. The pinned README at d6d9f056cf340a1718536a24b88a862fdfc9a34e describes investor market intelligence, a DeepSignal configuration over DeepWater, and a mock-data website. It supplies no Nessie invoice-ledger contract. Choosing native Nessie Finance introduces no dependency on that repository. This review makes no claim about its deployed services.

## R2-AUTHORITY-01 — Binding identity lacks a commit-time fencing contract

Severity: high. Plan sections: architecture.md, Reference contract and Provider integration; implementation.md, W02 and W07a–c. The plan requires immutable namespace identity, changes generations only when the namespace changes, and suspends old writes when a connection switches organisations. PROVIDER-003 tests reconnect with pending operations. It does not define the serialization point between Apps changing a connection and a Finance dispatch consuming it.

Reproduction: prepare an invoice for external books X under binding generation 4. A worker validates generation 4 and pauses. Apps reconnects the credential row to books Y, retires generation 4 and publishes generation 5. The worker resumes and obtains credentials/current tenant selection from that same mutable connection. Its persisted payload can still describe X while its request reaches Y. Checking permission and binding before dispatch is insufficient unless the checked namespace and credential resolution remain coupled at the actual effect boundary. An equivalent CRM race can resolve native record 17 before a namespace switch and save that reference after the switch.

Source boundary: resolution.ts constructs the current DeepCRM call from authority.externalOrgId/externalTeamId and the supplied connection. That proves current namespace inputs exist; it does not prove a future Finance operation pins them atomically. No existing Finance dispatcher is claimed here.

Coordinator decision: require an immutable binding generation on every persisted reference and operation, with an explicit retirement/fencing protocol shared with Apps. Credential refresh for the same namespace must preserve identity; namespace replacement must never retarget a prepared operation. Specify whether retirement waits for admitted dispatches or leaves them unknown against their original authority. Do not promise cancellation of an already accepted external effect.

- [ ] Extend REF-003 and PROVIDER-003 with barriers after validation, after credential acquisition and after external acceptance. Reconnect X to Y at each barrier. Assert zero requests addressed to Y under generation 4; accepted X effects reconcile against X or remain explicitly inaccessible/unknown.
- [ ] Repeat same-namespace token refresh and connection-row recreation. Expect stable references without accidentally accepting a different namespace. Record original and effective outbound tenant IDs, generation and receipt state.

## R2-AUTHORITY-02 — Reviewed remapping has no defined unit or history semantics

Severity: medium. Plan sections: architecture.md, Reference contract; evaluations.md, REF-006/007 and FORECAST-015. Requiring old/new anchors, permissions, impact preview and history is useful, but does not say whether mapping changes one invoice, all current documents, party defaults or future imports. It also does not pin the preview to a revision.

Reproduction: A has GBP 100 due and B GBP 200. An administrator previews moving A's reference to surviving CRM record B. Another user creates a GBP 50 draft for A before confirmation. A bulk mapping implementation may unexpectedly include that draft; a per-document implementation may leave future provider imports mapped to A. Both can satisfy an informal reviewed-remap promise. A saved client schedule may then change from 200 to 300 or 350 without an explicit distinction between current attribution and original run inputs.

Coordinator decision: define remapping as a versioned Finance association decision, separate from immutable issued commercial debtor evidence. State its exact scope, effective time, handling of defaults/provider mappings and concurrent drafts. Confirmation must compare the reviewed revision/impact set and refuse or re-preview changes. Preserve original forecast manifests; current summaries may recompute from the new association with traceable provenance.

- [ ] Add a remap race using the 100/200/50 fixture. Assert exact affected IDs and totals before/after, unchanged issued evidence and unchanged original forecast run. A concurrently added draft must follow the declared inclusion policy, never an accidental query-time choice.
- [ ] Test remap against a denied target, another team and a retired binding; all refuse without changing links or disclosing target fields. Retry the same accepted mapping without duplicate events.

## R2-AUTHORITY-03 — Native export can return as a second externally owned obligation

Severity: high. Plan sections: architecture.md, Provider integration; implementation.md, W07a and W07g; evaluations.md, PROVIDER-008. One economic writer and one-way export ownership are required, but the export/import round trip has no explicit admission rule or acceptance fixture.

Reproduction: native invoice N is GBP 120, exported to provider object X. The export response is lost before its mapping is confirmed. Provider sync discovers X while N remains native-owned. Creating an externally owned projection makes outstanding GBP 240. Treating X as authoritative instead silently transfers writer ownership. Refusing only similar supplier/date/reference matches preserves uncertainty but needs to block this newly discovered object's contribution until the mapping is resolved.

Coordinator decision: make outbound export correlation part of the durable operation/mapping contract before enabling export. A provider observation of an exported native document is evidence of that same obligation, with explicit synchronization direction; it does not create another writer. If correlation is unknown, preserve the candidate and label incomplete coverage rather than count both or silently suppress an unrelated invoice. Export can remain unavailable until this contract is implemented.

- [ ] Extend PROVIDER-008 with native export, response loss, sync-before-receipt recovery and restart. Expect exactly GBP 120 once correlation is proven, one native writer and preserved provider evidence.
- [ ] Include a legitimate separate provider invoice for GBP 120 with matching commercial fields. Expect no heuristic merge; unresolved coverage is explicit until reviewed, then exact totals reflect the decision. Assert provider payment changes cannot silently overwrite native allocations outside a separately supported import operation.

## Remaining gates and limits

W02 needs namespace identity and fencing evidence before P2 persistence. Reviewed remapping needs explicit scope before it can repair merges safely. Native export must remain disabled until round-trip ownership and uncertainty are specified. Module ownership otherwise remains coherent: canonical Finance services own financial facts, Apps owns credentials, FileService owns bytes, DeepCRM owns customer records and UOA owns human identity.

All additions above are unchecked proposals. No browser, live CRM account, provider mutation, jurisdiction rule, database race or recovery flow was exercised. Documentation acceptance does not execute the 92-case checklist or establish implementation readiness.
