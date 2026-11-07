# Round 1 — Data authority and architecture

The smallest useful connection is a reader-authorised CRM selector and exact client navigation, with financial data explicitly unavailable. There is no basis for turning the illustrated Finance balances into real client facts. The plan broadly chooses the right authority boundary, but needs executable reference, lifecycle and capability contracts before implementation.

Reviewed in C:/Users/ondre/.t3/worktrees/Nessie/t3-403a85d5 on branch t3/client-finance-authority, from the assigned committed parent base. This is source discovery only. No product code, servers, builds or user data were changed. Sources include AGENTS.md, the discovery README, CRM and team standards, the CRM browser facade and service/provider implementation. Unslop was read through the GitHub connector after local gh authentication failed.

## R1-AUTHORITY-01 — Broad directory wording contradicts the implemented selected-team guard

Severity: high. Source-verified: api/src/services/comms/access.ts, visibleCommsTeamIds, takes actor.tenant.teamId, checks live membership with isLiveCommsTeamMember, and returns either that one team or an empty array. customer-authority-access.ts uses that result for both listVisibleCustomerAuthorities and loadVisibleCustomerAuthority. Although their names and comments describe entitled teams in the plural, they do not currently expose every entitled team. The README correctly identifies a documentation discrepancy but leaves verification pending; this source inspection resolves the central question.

Failure scenario: an implementer interprets the directory introduction as permission to aggregate all teams where the person is a member, then feeds that aggregation to Finance. An organisation administrator sees another team's counterparties or debt. Conversely, applying a session-project filter inside the selected team hides permitted customers.

Decision: retain the existing selected-team service boundary and correct broad-directory documentation. Finance should require an explicit selected-team scope for pagination and exact resolution, but should reuse the existing live guard rather than invent another membership store. Test forged team parameters as well as omitted parameters. Human access is explicit here: visibleCommsTeamIds returns no teams for a non-human actor. Agent parity must use supported human-delegated context, not an assumption that a generic service actor can call this reader.

## R1-AUTHORITY-02 — Authority revision cannot be part of durable customer identity

Severity: blocker for a persistent link. Source-verified: crm-records/service.ts finish updates CommsCrmAuthority.updatedAt after a successful mutation, with a monotonic timestamp. access.ts assertRevision compares that timestamp to the request version. records.ts and its scope include both authorityId and authorityVersion; these serve different purposes.

Failure scenario: changing a telephone field increments the authority version. If Finance uses the whole browser scope as a customer key, the same customer becomes a new counterparty and existing invoice links stop resolving.

Decision: persist organization/team, provider, stable authority binding, native object ID and record ID. Carry authorityVersion, schemaVersion and record.version separately as optimistic concurrency observations. Require a documented authority replacement policy: do not silently resolve an old ID against the team's new authority. A local authority row ID is useful, but its stability across reconnect/re-provisioning must be established before treating it as an eternal provider identity. This remains an external lifecycle prerequisite, not a proven reconnect guarantee.

Implementation implication: add a narrowly named reference schema in packages/schemas, then one server resolver using createCrmAuthorityAccess and the exact native object anchor. Do not persist CrmScope wholesale. Browser caches should retain viewer identity scoping from useCrmIdentity and clear selections on a different authority binding.

## R1-AUTHORITY-03 — Provider enum support overstates the actual CRM storage capability

Severity: high. Source-verified: records.ts and service.ts accept deepcrm or hubspot. However resolveCrmAuthorityProvider in resolution.ts explicitly rejects a non-DeepCRM authority with “HubSpot is an agent connector, not CRM storage.” Provider type membership is therefore insufficient evidence of a working reader.

Failure scenario: Finance displays a HubSpot option because the shared TypeScript union permits it, then every schema/get call fails. Worse, an implementation bypasses the facade and creates a second CRM store to make the option work.

Decision: P1 uses the actual ready CRM authority and runtime catalog. Preserve unsupported and unavailable states. Do not promise HubSpot Finance selection from the legacy union. Any future provider support requires a functioning reader-authorised storage adapter and explicit mapping policy. A capability flag should describe the operation actually available; it must not be inferred from an integration card or a provider's name.

## R1-AUTHORITY-04 — Financial observations exist; opportunities and contracts are unproven

Severity: high. Source-verified: CLIENT_PROFILE_OBJECTS in profile-definitions.ts includes financial_observation, with required metric, currency amount, period bounds, observed date, source, basis and entity reference. Business current_turnover points to a selected observation. Its description explicitly says observations are never summed. The same standard object recipes cover person, business, location, affiliation, address and social profiles. They do not define opportunity or contract roles.

Failure scenario: Finance presents a customer's reported turnover as our sales, or builds probability-weighted revenue from a generic object whose fields happen to resemble a pipeline. A recipe existing in source also does not prove the selected team's live schema was configured successfully.

Decision: inventory runtime mappings and live catalog before exposing any role. Financial observations may be displayed as sourced customer context, never receivables, settlement or our forecast revenue. Defer pipeline/contracts until the actual native object, semantic fields and supported service are demonstrated. A negative search in this scoped CRM implementation is not proof that no opportunity functionality exists anywhere in external DeepCRM.

## R1-AUTHORITY-05 — Business, person and location IDs encode different commercial roles

Severity: high. Source-verified: profile-definitions.ts separates legal parent, physical parent, owned_by and operated_by. Affiliation has person, optional business/location, start/end dates and preferred flag; concurrent affiliations are explicitly supported. Address purpose distinguishes registered, billing and delivery. deepcrm-authority.ts returns relation history and validates source IDs and relation types.

Failure scenario: a venue operated by one business and owned by another is automatically billed to its owner. A preferred contact with an ended affiliation receives an invoice. Traversing a legal parent silently combines independent companies' balances.

Decision: make legal debtor, delivery recipient, service location and payer distinct references. P1 should select businesses or people as prospective bill-to parties; location context may narrow a task only through a deliberate choice, never an inferred debtor. Supplier/customer are product roles on one canonical external party, not duplicate records. CRM affiliation does not authorize financial disclosure. Any suggested contact/address must preserve its source and require confirmation before future document delivery.

## R1-AUTHORITY-06 — Historical snapshots need an explicit permission contract

Severity: high. Design proposal grounded in CRM redaction: provider.ts rejects edits to redacted keys; current details are viewer-authorised. The README proposes immutable commercial evidence at issuance, but does not define how evidence is captured, which actor can capture it, or how another reader sees it.

Failure scenario: a preparer who cannot read a tax identifier issues a document containing it because a background resolver runs with broader credentials. Alternatively, Finance serves an old snapshot as a substitute after CRM denies current access.

Decision: capture only explicit document fields from authorised sources at a defined transition, with source references, versions, actor and timestamp. Store them as invoice evidence, not a mutable customer profile table. Financial-document permission and current CRM permission need separate tests and UI treatment. UOA subject references identify the actor; they must never be joined to CRM people by email or copied into a Finance identity directory. Exact legal snapshot requirements remain jurisdiction-specific prerequisites and are not verified here.

## R1-AUTHORITY-07 — Archive, delete and merge behavior is not supplied by the record facade

Severity: high. Source-verified: CrmRecordProvider exposes get/list/create/update and field definition/archive operations. Its archiveField is not record archival. No record merge or delete contract appears in that interface. Generic get failures cannot safely establish that a customer was deleted rather than hidden or temporarily unavailable.

Failure scenario: a denied read deletes an invoice link, or an upstream merge makes Finance automatically reassign historical obligations to a surviving record based on a matching label.

Decision: keep durable references even when resolution fails. Return unresolved status with safe information for the caller; do not distinguish existence through error details that bypass provider ACLs. Require authoritative merge/tombstone evidence before remapping. Until supported, block new writes requiring a resolved party and preserve authorised financial history independently. Never recreate a missing CRM record automatically. This is a provider-contract gap to resolve before P2, not a reason to build a compatibility customer table.

## R1-AUTHORITY-08 — Deepfinance authority is an open prerequisite, not a discovered service

Severity: medium. Scoped git search found no deepfinance reference in packages, api/src or docs/standards. This does not establish absence from another repository or an external deployment. No service contract was available in this review.

Decision: P1 needs no deepfinance dependency. Before P2 choose the financial authority and record its API, tenant binding, durable IDs, lifecycle owner and migration responsibility. Native and provider-owned invoice records must carry an explicit authority discriminator. Do not create two editable masters or use an accounting ContactID as the canonical CRM record ID. Shared accounting organisations across teams require deliberate isolation; defer them initially if the adapter cannot enforce selected-team disclosure.

## Smallest implementation boundary

Use admin/src/facades/comms-crm/records.ts for authorised schema/list/detail reads; refactor a cohesive selector from existing CRM UI before sharing it. Keep crmRecordPath as the canonical route helper. Server resolution belongs beside api/src/services/comms/crm-records/access.ts, with the existing routes and schema responses extended only where necessary. FinancePage and the finance mock components need an explicit real-data region or mode; mock amounts must remain separate. No CRM migration is needed for a read-only connection. P2 adds Finance-owned persistence only after the authority decision, without CRM profile columns. Update clients-crm-records.md and focused evaluation documentation alongside that later implementation.

## Proposed evaluations — all unexecuted

- [ ] AUTHORITY-E01 Given one person entitled to teams A/B and selected A, list and direct-get B through Finance; expect refusal/empty scope, no B labels, counts or model inputs. Evidence: request/response and headless selected-team journey.
- [ ] AUTHORITY-E02 Given one linked CRM party, edit an unrelated field; resolve its existing Finance reference. Expect unchanged durable identity and refreshed revision; negative: no second counterparty. Evidence: stored reference before/after and resolver response.
- [ ] AUTHORITY-E03 Given a replacement authority reusing a native ID, open the old link. Expect unresolved/review-required; negative: no automatic reassignment. Evidence: authority fixtures and exact response.
- [ ] AUTHORITY-E04 Given a mapped observation and no invoices, open Finance. Expect sourced customer context or unavailable financial data; negative: no revenue/debt derived from turnover. Evidence: rendered output and source provenance.
- [ ] AUTHORITY-E05 Given a location with distinct owner/operator and an ended affiliation, start an invoice task. Expect explicit debtor/contact decisions; negative: no inferred recipient or inherited access. Evidence: fixture graph and saved draft references when P2 exists.
- [ ] AUTHORITY-E06 Given redacted CRM fields and an issued snapshot, read current details and historical evidence under each permission combination. Expect independently authorised results; negative: no snapshot fallback in current profile. Evidence: permission matrix, API responses and browser states.
- [ ] AUTHORITY-E07 Given get outcomes denied, unavailable and missing, resolve the party. Expect preserved reference and suitable unresolved state; negative: no record recreation, link deletion or inferred merge. Evidence: provider fault fixtures and persistence comparison.
- [ ] AUTHORITY-E08 Given a HubSpot enum value without storage capability, enter live selection. Expect unsupported state; negative: no success or sample fallback. Evidence: resolver error and rendered state.

## Decisions for the coordinator

Confirm selected-team behavior as already implemented and correct the broader wording. Approve the durable reference tuple separately from versions. Limit P1 to demonstrated DeepCRM capabilities. Assign an owner for reconnect/merge/tombstone contracts before P2. Decide the financial authority and snapshot permission policy before introducing durable invoices. Keep opportunities/contracts and deepfinance explicitly unverified until their real contracts are inspected. These findings close source questions only; they do not claim live-account verification, implementation acceptance, or any later review round.
