# Photo to café opening hours, and Clients MCP parity

The acceptance example is a regular person attaching a shop-door photograph
and asking an agent to record that café's opening hours. A completion sentence
does not prove success: the saved business/location must be reachable and its
typed hours must read back through both the UI and DeepCRM MCP.

## Photo journey

1. Use an actual photograph with readable hours, recording its source and
   expected visible values independently. For a public example, use a clearly
   labelled test café; do not assign another shop's hours to a real business.
2. In the ordinary agent conversation, attach the image and ask to save its
   opening times for the named café and place. Do not put the extracted hours
   in the prompt. Use the agent's existing authorized model and tools.
3. Check the model saw the attachment, searched the authoritative CRM, resolved
   the correct business/location and read its schema before writing. Meaning,
   weekdays and time interpretation are the model's responsibility, never
   keyword or regex intent detection.
4. Save structured local weekday intervals and the IANA zone through the
   canonical `clients_crm_record_write` MCP-backed product action, defining a
   typed Hours field through `clients_crm_schema_write` if needed. This keeps
   native data authority and the UI's hours presentation together. Preserve
   other fields and existing exceptions. Unknown or
   unreadable times remain unknown; the model asks when the business is
   ambiguous instead of picking an arbitrary record. Explicit closed days
   remain closed, distinct from missing information.
5. Read the exact saved record through MCP, then open it through Clients →
   Businesses/Locations and inspect its structured hours. Compare every day
   and interval with the photograph. A note, an unsaved draft or a claim in
   chat is not a pass.
6. Leave the original failed attempt visible if recovery is needed. Use the
   normal model/connection recovery and retry the task; never rewrite a stuck
   work item or fabricate a success from test doubles.

## Outreach and services parity

External programs can independently read saved photo-derived data through
`nessie_clients_crm_catalog_get`, `nessie_clients_crm_schema_get` and
`nessie_clients_crm_record_list/get`. Record create/update, field and object
definitions, relationship operations and native journal reads/writes use the
same canonical Clients services. The selected team comes from the admitted
connection, never from a second provider/team field in the tool arguments.
`test:mcp-crm` on `@nessie/api` runs SDK/PostgreSQL coverage for structured hours,
read-only scopes, foreign teams, stale versions, nonwritable fields and native
approval states. The native provider response is controlled in that gate; it
does not establish the live photo result.

Internal Clients tools and public MCP reads present SHA-256 revision metadata
as `nessie_crm_revision_<digest>` identifiers. Return these references unchanged
in schema, record and profile writes. Both adapters decode only contract-owned
revision fields before canonical admission and dispatch. Canonical hashes,
idempotency receipts, sealed continuations and exact-version checks remain
unchanged. User values, labels and field configuration still pass through the
ordinary secret filter; arbitrary nested revision-looking keys are not exempt.
The management gates cover a real fingerprint through read, secret filtering,
exact own-source authorization, write and readback, plus stale-reference refusal.

The canonical internal typed record writer is `clients_crm_record_write`;
`clients_crm_schema_write` defines a typed hours field through the same product
writer as Fields, including its presentation metadata. Read via
`clients_crm_read`, not a guessed static record schema. Test requester-private
read provenance and the exact CRM-write disclosure admission as well as native
policy/revision checks. The internal profile tools retain deliberate reviewed
administration and cannot accept native continuations themselves. The public
human MCP adapter can advance an exact reviewed profile confirmation through
its canonical administrator/owner checks.

For native CRM decisions, exercise `nessie_clients_crm_decision_list/get/answer`
with the original confirmer and with a required different admin/owner for an
approval. Foreign people/teams and generic publication, send or tool approvals
must refuse. `nessie_clients_crm_record_confirm` accepts only its sealed exact
record continuation and explicit `confirmed:true`; raw native arguments or
request state cannot be supplied. A decision acknowledgement alone does not
prove a mutation completed: read its native result back. Internal PAs cannot
approve their own actions.

Object, relationship and journal confirmations have their own public MCP
doorways: `nessie_clients_crm_object_confirm/relation_confirm/journal_confirm`.
Exercise the canonical sealed token for each family, then refuse another
family's token or a changed record. The management gate runs the canonical
journal and native object PostgreSQL suites through the public SDK as well as
their existing revoked-human, hidden-record and changed-schema checks.

Pair a test program through the normal device or OAuth flow. Keep credentials
in memory and out of logs. Call the real `/mcp` endpoint with the SDK, discover
tools with `tools/list`, and perform the same work the UI exercises:

- Discover channels/lists; create and read a template; change or translate a
  variant; create a batch, enter custom field values and Review it. Verify the
  same draft through the UI. Sending requires `clients_send`; without it,
  verify the named refusal and zero sends. A changed revision must also refuse.
- Inspect recipient delivery state through MCP and the batch report, including
  failed and unknown outcomes. Unknown delivery is never resent by a retry.
- Discover service-manageable channels; create, read, edit, pause/resume and
  remove a test service. Inspect each change through the channel's Services
  section. An absent resource, lost manager grant or another selected team
  must refuse; open requests must prevent deletion.
- Read WhatsApp approval status from the template. Submission is a provider
  operation, separate from actual customer delivery; name a controlled
  provider boundary when live credentials are unavailable.

`test:outreach` on `@nessie/api` includes the SDK/PostgreSQL parity gate
`outreach-mcp-postgres.test.ts`; `test:mcp-oauth` covers scope declarations,
pairing, selected-team admission and revocation. Export a migrated
`DATABASE_URL`. Browser checks remain local and headless.

Record the source and deployed revisions, model route, prompt, attachment,
tool names, record ids and independent readback. Separate real-provider
acceptance from controlled transport tests. A provider or sign-in failure
leaves the corresponding criterion open.

## Exact own-source CRM admission

`test:clients-management` on `@nessie/worker` covers the exact private-source
CRM capability through the real authorizer and management handler. It includes
Czech photo wording, preflight without a permit, one dispatch, opaque/replayed
capabilities, changed operation/target/values/record revision, request or
authority changes, stopped runs, admitted-source changes and expiry. Model
denial, malformed output or failure, delegated attribution, unknown/other
private authors and file/document payloads refuse. Export `DATABASE_URL` and
use Turbo; these narrow provider/Prisma fixtures do not prove live inference
or CRM persistence. The ordinary structural approval-proof suite runs in the
same gate; existing approved-send return shapes remain unchanged.

In Full Send, verify a person can save their own photographed hours from their
PA conversation and read the exact saved typed field through both Clients and
MCP. Also verify a third author's private source refuses without a CRM write.
Schema changes still require the exact human approval and live administrator
authority. The same gate covers template HTML beyond the photo proposal cap
without a CRM binding, changed template wording/values, revoked sources,
foreign authors, selected-team settings, cancellation during changing delivery
counts and a changed reviewed profile. Profile per-call approval and the
internal prohibition on native self-confirmation still apply.

The exact-write fixtures also cover request deletion during judgement, current
source-admission revocation and server-resolved native display-name/anchor
changes before consumption. Real target reads retain their separate registry,
human/team and native visibility checks; no model-supplied label is admitted.

## Create-response recovery

Public MCP create requires `record.idempotencyKey`, one UUID retained with the
exact original body. Exercise accepted-create/lost-response and a retry after
canonical finish bumped the authority cache revision: it must return the same
native record id and leave one record. A changed value/target under that key
must refuse; a new stale key is a fresh write and must also refuse. Revoking
the current native read/authority grant must prevent replay from disclosing an
old result. Internal creates instead bind the server-owned dispatch row and
canonical argument hash; a forged tool-call id or changed body stops before CRM.

The API/worker `test:clients-management` gates cover these controlled loss
boundaries and preserve ordinary unknown-effect behavior. An unresolved double
network loss is still unknown, never permission for a second key or deletion.
The UI reviewer owns the routed headless create/reload/confirmation journeys.
