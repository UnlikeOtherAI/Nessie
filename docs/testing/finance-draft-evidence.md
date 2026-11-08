# Existing evidence for Finance drafts

This foundation resolves metadata for a bounded set of existing files from one
explicit human-selected source. It does not provide a global file directory or
an integrated draft-editor doorway. The parent owns that integration and its
local headless browser verification. No central acceptance case is completed
by the source checks in this worker.

## Source boundary and extraction

There is no shared permission-aware inventory spanning messages, hosted email,
Clients messages, tickets and computer results. An organisation-wide attachment
scan followed by ACL filtering would introduce hidden-row pagination and search
leaks. This implementation does not scan or discover sources.

The host obtains references through an existing human reader, then provides
one source and at most 100 distinct attachment IDs. Relevant existing readers:

- Thread messages: GET /api/threads/:threadId/messages uses findThreadForUser,
  listThreadMessages and mapMessageRecordWithAttachments. Choose one message
  and use only that message's current attachment references.
- Tickets: GET /api/tasks/:taskId/attachments uses listTaskAttachments and the
  canonical task reader. Only stored attachments can resolve here; external
  links are not copied or downloaded.
- Clients: GET /api/comms/conversations/:id/messages uses conversation access
  before loadCommsMessagePage. Choose one stored message and its references.
- Hosted agent email has its existing mailbox conversation reader; provider-only
  connected-mail parts without a stored Attachment are not eligible.
- Computer images use loadToolCallAttachments and the canonical run reader.
  Its public reference does not always expose the command holder ID. This
  change does not add that missing source-selection adapter or expose commands.

These are existing readers, not newly implemented selectors. Parent integration
may initially offer just the readers for which it has a current source selection.
Never synthesise holder IDs from an uploader, project, organisation role, cached
metadata or another user's context. Never show a technical-ID entry control.
Sources larger than 100 references require an explicit bounded selection through
the owning reader; coverage here never claims to exhaust the source.

files.ts now shares financeDraftFileSource, canUseFinanceDraftFile and
financeDraftFileMetadata between requireFinanceDraftFile and the directory.
Eligibility is separate from authorisation: bare uploads, org assets and KB
files have no supported holder; canAccessAttachment remains the final source
ACL for list, select, save and delivery. Existing saved references keep using
requireFinanceDraftFile. Byte acquisition now rechecks that ACL after
FileService.openStream and destroys a refused stream.

## HTTP contract

POST /api/finance/drafts/evidence/query uses the normal JSON API envelope,
private, no-store and the browser-origin/JSON gate. It requires the live original
human Finance View authority, selected-team membership and Finance pilot.
Finance authority is consumed again after waits, on success and protected error.
Agents and reconstructed claims cannot supply the original-human carrier.

FinanceDraftEvidenceQuerySchema is strict:

- requestId: a new UUID per host query generation, including retries/selection;
- source: { kind, id }, with kind message, email, clients_message, ticket or
  executor_command and an existing holder UUID;
- attachmentIds: 1–100 distinct UUIDs from the chosen reader;
- search: trimmed filename text, at most 120 characters, default empty;
- page: zero-based integer 0–99, default 0;
- pageSize: 10, 25, 50 or 100, default 25.

The strict FinanceDraftEvidencePageSchema returns requestId, actual
scope { organizationId, teamId, actorId }, source, search, page, pageSize,
files, total and coverage: provided_source_files. Each file is exactly
{ id, filename, mime, sizeBytes: decimal string }. It contains no storage keys,
provider locations, bytes, credentials, signed URLs, raw-row cursors,
hasMore or withheld counts.

The database query is bounded by the supplied IDs and current organisation.
Every result must match the supplied primary holder and pass canAccessAttachment
as the original selected-team actor. Holder mappings, metadata and ACLs are
read again after the initial pass. Search, sort, total and pagination apply
only to authorised metadata. Missing, wrong-source, unsupported and inaccessible
candidates all disappear identically; an empty result never identifies why.
The response is not an org-wide or source-wide completeness claim.

To accept a selection, send a new query for the same source with just the exact
chosen attachment ID, page 0 and empty search. Accept only the matching current
response. The result is a reference, never a permission grant. Saving the draft,
linked-file metadata and byte delivery each recheck original file ACLs. Adding
evidence does not publish it, transcribe it, extract values, issue a document,
send anything or make a payment.

## Controlled picker and parent doorway

FinanceDraftEvidencePicker and its exported props/choice types live in
admin/src/components/features/finance/evidence/FinanceDraftEvidencePicker.tsx.
The parent owns all requests, query cache policy, selection state and lifetimes.
No token, transport or file bytes enter the view.

The owning home is the draft editor's Evidence section. The intended doorway is
Evidence → Choose existing file → choose a source through its existing human
view → select a currently authorised file → accept its attachmentId reference.
The parent supplies source labels/current source references after that human
selection. An empty source list explains the supported next step. Do not insert
an uploads control, Documents picker, global filename search or technical-ID box.

Pass open, active, sources (key, human label, source), sourceKey, parsed request,
actual scope, query (data/isLoading/isError/refetch), choosing, selectionFailed
and controlled source/search/page/page-size/choose/close callbacks. Each source
change or search/page change resets the appropriate state and creates a new
requestId. The host binds its request to the actual actor, selected team,
source, candidate set and filters; identities/candidate changes also retire
in-flight selection. Abort/ignore every response whose generation is retired.

The host must retire active, query data and protected source labels immediately
on original-authority loss, renewal failure, hidden/covered page, unmount or
identity/team/source changes. It renews authority before reactivation. Do not
persist this directory's metadata. onChoose must itself check the live host
mount/identity/lease and the new one-ID response before accepting a reference;
a late promise or old click cannot commit selection.

The view also refuses mismatched requestId, actor/team/org, source, filter and
page responses, and clears metadata immediately when closed or inactive. Dialog
owns Back, Escape, focus trap and restore. Its title/Back label are generic;
all source labels, input values, filenames, metadata and pagination render
inside data-nessie-private, including portalled content. A preview must use the
existing authenticated linked-file route and ViewableAttachment.privateContent.
The picker itself neither previews nor reads bytes.

## Focused evidence and remaining verification

New independent files, leaving the existing P1 fixtures and central 117 cases
untouched:

- packages/schemas/src/__tests__/finance-draft-evidence.test.ts: strict bounded
  inputs/output, no authority filters, cursors, URLs or numeric byte sizes.
- api/test/finance-draft-evidence-db.test.ts: real Finance authority/file fixture;
  API no-store/strict input/origin, A/B/C and private sources, owner without a
  private-read shortcut, hidden-name search/pagination invariance, duplicate
  names selecting exact IDs, uploads/KB withholding, held Finance/source/pilot/original-authority
  retirement, and source ACL rechecks on save and stream acquisition.
- admin/test/finance-draft-evidence-ui.test.tsx: local-only controlled selection,
  duplicate IDs, private portal DOM, generic Escape, initial search focus,
  request/source/filter/page/identity retirement, retry, paging and denied
  selection. This rendering suite must remain outside CI.

The parent must register these in its focused Turbo gate without changing the
ordinary admin unit-only test boundary. Database tests require an exclusive,
migrated DATABASE_URL whose name contains clients_finance and TZ=UTC. Follow
[the testing standard](../standards/testing.md) and run schema/API suites through
Turbo. Run the component file through the existing local admin UI runner, then
the integrated headless draft journey at desktop and mobile sizes. Verify the
real Evidence entry, source-selection return, same-name exact selection,
withheld/error recovery, retirement and private page-assistant observation.
Capture matching base/final changed-state screenshots outside Git for the PR.

This worker is forbidden to run DB, component, browser, compiler, server or
native jobs. Bounded TypeScript syntax parsing, exact-config changed-file lint,
strict pure-source schema probes and diff review are substitutes only, not
runtime or rendered-flow acceptance. No native component source or dependency changed; no native build is warranted.
The parent must include this browser-only schema module and its explicit barrel
symbols in the native-input audit so its CI skip matches that scope. The parent
owns full translation lint, focused-gate registration,
integration, builds and runtime/browser results.

Worker check evidence: all 10 changed TypeScript/TSX files passed syntax parsing
and the exact worktree ESLint rules with zero warnings. The lint runtime used
existing shared installed tools with only module-resolution paths substituted;
repository config/rules were unchanged. Seventeen direct strict-schema assertions
used the actual type-stripped schema source with the shared installed Zod v3
compatibility export. Eight source-projection assertions passed. All seven
locale key/interpolation probes passed. These are not pinned package suite,
translation-lint, typecheck, database, component or browser results.

## Integrated ticket doorway

The draft editor’s Linked evidence tab now offers Choose existing file. The next dialog reuses TicketSearchPicker and the canonical selected-team GET /api/tasks/search reader, including archived tickets and all boards/types. Existing board and epic callers keep their explicit filters. The shared picker can mark its portalled body private without changing ordinary callers.

After a person chooses a ticket, the host reads its current canonical task detail and attachment list through the shared private Finance page-read lifecycle. Only stored, unremoved attachment references enter the evidence query. Large sources expose explicit batches of at most 100 references, labelled by their current ticket title and range. Search and result counts refer to the selected batch. The host accepts a reference only after a new one-ID query with exact current actor/team/org/source/request checks. Hidden/covered/renewed sources and unmounted or changed contexts retire old selection callbacks and clear pending state.

The editor stores at most 20 evidence references and offers Remove link without deleting source bytes. Unsaved links wait for the ordinary durable draft save before exposing the existing linked-file metadata and download route. Directory metadata is not persisted. Current message, email, Clients-message and computer source readers still need their own host selection adapters; this doorway offers tickets only.

The local headless draft runner includes desktop and phone source selection, same-name exact selection, refused selection and retry, accepted save/remove, hidden late-success retirement and actual page_inspect privacy checks. These authored journeys and the schema/API/component suites remain unexecuted at this integration checkpoint. The focused task registrations and native-input audit include finance-draft-evidence; native app source/build inputs remain unchanged.
