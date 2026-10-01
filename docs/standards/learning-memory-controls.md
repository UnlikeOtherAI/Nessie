# Learning memory controls

Team-isolation integration is a release prerequisite. The selected real team
must contain personal as well as shared memory; historical null-team personal
cohorts are sealed rather than admitted. The original-admission, storage and remote
database gaps and acceptance tests are recorded in
[the integration gate](../plans/2026-09-30-remember-team-isolation.md).

An agent's Documents tab and its Knowledge doorway share one Memories view.
Remember holds the canonical versioned Markdown. These routes proxy it; Nessie
does not create another editable Knowledge page or transcript store.
Browser views use the canonical package's contracts entry, which excludes Node
hashing and transport code from the UI dependency graph.

Personal learning belongs to the current person. Shared learning belongs to the
explicitly selected team; its controls name that team. Switching teams uses the
existing team navigation. Organization owners and administrators manage shared
cutover and edits. Private source material never becomes team knowledge merely
because its agent is team-visible.

Each cohort deliberately selects legacy, Remember or disabled for both reads and
writes. Cutover takes an exclusive table lock against capture's shared lock,
including the first configuration insert. Enabling Remember checks captured UOA
identity, current authority and the delegated canonical service for both memory.read and memory.write before saving.
A failed setup check leaves the previous mode in place. No key, grant or
membership is created by this control.

Semantic search requires explicit Jina processing consent for the selected
scope. Search sends authorized descriptions and queries, not full procedures.
Without consent, the recent list remains available. A failed search is shown as
unavailable rather than an empty memory list.
Discovery runs only for a submitted non-empty query with active Jina consent.
The consent-free inventory remains available while discovery is disabled;
disabled search does not display a loading or failure state.

Inspection materialises a whole exact revision. Editing creates a candidate
using the inspected revision as its concurrency base and immutable source
provenance; it never replaces the active revision or claims browser verification.
The canonical service rejects stale edits. Forget removes the canonical record,
dependent guidance and measurements within its owner scope and suppresses relearning there. Native source deletion still withdraws all dependent owner scopes.

Human route admission requires agent access; canonical delegation and fresh
source authorization independently check every operation. The broker compares
attribution against the original branded admission and refreshes that same
proof around delegation and provider delivery. A response arriving after
revocation is discarded. Stored actor JSON, a live roster
or a directory lookup cannot create replacement authority. Revocation during
delegation prevents grant persistence and delivery. Configuration is
product-specific data and stores only stable human/team references. Browser
profile persistence is separate from these learned procedures.

Tests cover explicit scope validation, personal/shared control separation,
processor consent and missing-identity refusal. The headless learning-controls
flow covers inspection, draft editing, forgetting, refresh and mobile rendering.
Fixture and protocol coverage does not prove live Browserbase task improvement.

Deployment pairing follows Deep CRM: the existing UOA human identity, fixed
registered product/domain/resource grants, asymmetric product trust and current
external organization/team references. No second human account or per-user
Remember credential is stored. Check connection probes both read and write;
operator setup, absent sign-in, denied access and a transient outage have distinct
messages. Enabling a cohort never creates a missing operator grant. The source
domain is registered independently of the API context issuer.

The source-free inventory exposes opaque IDs and state so revoked-source memories
can still be forgotten. Shared forgetting checks current UOA management standing
at the signed source callback; materialisation never skips source checks.

Learned text is a concise summary with source links, never a copied transcript.
Procedures retain only the shortest complete execution unit. Model/Jev selection
reads authorized summaries for the current task and may select none; only
selected exact versions consume the bounded instructional context budget.

Owned metadata inventories paginate through opaque version cursors. Load more
keeps older and source-revoked records reachable without returning their titles
or document bytes before source authorization.

## Team-scoped personal and shared memories

Both scopes require the exact UOA organisation and team. Personal also requires
the original person. Configuration names the local team explicitly; legacy
null-team rows await the sealed correction and cannot become a current cohort.
Private source authors and inherited disclosure restrictions survive summaries.
Another person's or unknown private lineage cannot be republished as personal
guidance simply because the current person can read it.

The client rechecks original authority after a complete response body arrives,
before delivering the parsed result. Memory views use person/org/team/session
cache keys and reset selected content and editors when that identity changes.
The combined database/callback release gate remains documented in the
[isolation plan](../plans/2026-09-30-remember-team-isolation.md).
