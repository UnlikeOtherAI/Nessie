# Wireframe packages

## Delivery contract

Documents and Project Docs offer a wireframe package as one item. Opening it
shows the existing wireframes renderer, clickable page navigation, Cards/Lines
and an editing conversation on the right. Cards is the initial mode; changing
the mode changes the package for everyone. The browser is the delivery target.

A package is a versioned collection of named UTF-8 files, stored unpacked.
Wireframe packages contain `content/manifest.yaml`, `content/sitemap.yaml`,
shared components/templates and individual `content/pages/*.yaml` files. Export
creates a normal ZIP named `<name>.wf.zip`; importing that ZIP restores the
editable package. Rendering consumes the same files through the existing
`UnlikeOtherAI/wireframes` engine, pinned to a committed revision.

ZIP reads are capped at 8 MiB compressed and expanded, with separate per-file
and logical character limits. This accommodates UTF-8 expansion so multilingual
packages retain the same export/import round trip as ASCII content.

Package mutations are atomic, versioned deltas with explicit preconditions.
A stale edit cannot overwrite another writer. Shared component edits invalidate
the whole package preview, including viewers on other pages. The existing
document live lane carries invalidations; reconnect loads the authorized
current snapshot. The existing collaboration strip shows participants throughout
the package, with a page/file anchor rather than a separate presence service.

Each person has one durable editing conversation per wireframe package, with DeepSeek
Flash, the ordinary agent runtime and its context management. The drawer reuses
the conversation UI. The current package and page are explicit context; private
conversation history is never broadcast to other package viewers. Every read
and mutation checks selected-team and document entitlement. Identity display
continues to resolve through UOA.

## Acceptance evidence

- Create and open a package through Documents and Project Docs.
- Follow links between rendered pages; exercise Cards and Lines at desktop and
  phone widths, with a second viewer observing the shared selection.
- Edit through a real DeepSeek conversation, follow up in the same conversation,
  reopen it, and verify retained context and precise file deltas.
- Edit a shared footer while another browser views a different page; observe
  the change and the existing-style participant strip without reloading.
- Refuse stale conflicting changes, malformed packages and unauthorized reads;
  reconnect without losing saved content or exposing another team's package.
- Download `.wf.zip`, inspect its paths and YAML, then import and navigate it.
- Run focused automated gates, translations and headless browser journeys;
  retain matching base/final screenshots for visibly changed states.
- Exercise the deployed revision with the authorized FullSend account and real
  agent, recording what was observed separately from CI and deployment status.

## Current state

Implementation and local verification are complete. Production deployment and
the authorized FullSend real-provider journey are separate post-merge checks;
their results are recorded in the delivery PR rather than inferred from fixtures.
Reference checkouts are read-only: the wireframes primary checkout contains
uncommitted rendering changes, and the mobile editing example is on its own
`codex/interactive-designs-01a1a66a` branch.

## Private authoring and shared output

A private, server-bound thread belongs to one person and package. Each editor
send captures the exact package, selected file and explicit shared-edit intent.
The API validates that binding and current document write access; the worker
rechecks live access before each tool. The dedicated agent cannot read or edit
another package through these tools.

The ordinary run retains its full private provenance, including checkpoints
and summaries. Only a package save projects the requesting person's own editor
instructions into shared output. It requires an interactive, authenticated
editor turn, the exact owned thread and all batched messages' matching intents.
Foreign or unknown private authors and unrelated source scopes refuse the save.
The version retains every inherited package restriction and all other admitted
scopes. An audit event records the author, package, revision, run and authorizing
messages. No private transcript, summary or run is published by this projection.

The instruction budget is approximately 300 tokens plus 700–1,000 tokens of
tool definitions. The guide and selected YAML files are read on demand; the
ordinary runtime owns conversation compaction. The configured model identifier
is `deepseek-flash`, the current Flash alias in DeepSeek's API documentation.

Package content is read through its explicit file tools, not embedded as raw
container JSON into document search. Package conversations do not automatically
recall unrelated memory; their own thread and checkpoint retain prior decisions.
Uploads through the existing Documents picker recognize `.wf.zip` and import an
editable package directly, without storing the ZIP as a server attachment.

Verification also covers concurrent compare-and-swap edits, rejected YAML with no
new version, restore invalidating stale revisions, and notification failure after
a committed save. Each YAML file has one recognized document type; page documents
live in `content/pages/`, and duplicate page, dataset or shared-definition identities
are rejected instead of silently overriding another file. Live invalidation runs
after canonical package saves and restores commit, including generic document edits.
Reusable component definitions follow the upstream `{ root: node }` contract.
Text and heading nodes use `props.text`; buttons use `props.label`. Opening a package
selects its root sitemap route, then its first route when no root route exists.
The private editor excludes connector/computer tools and file
attachments; its durable composer preserves the original package/page intent on
an uncertain resend. Packages participate in Latest, Get Info, and sharing through
the same page-kind contract as other documents.

Edit-share recipients use the same current team and page grant as the document
API. A dedicated editor save preserves the package’s retained source restrictions;
reading its own storage home does not add a new audience restriction to the saved
version. Foreign private sources still refuse shared output. Browser verification
has a dedicated headless journey; its desktop and phone results are recorded below.

The editing drawer is a browser capability for this release; native shells keep
the package preview and download without offering the new chat action.
Native folder sync excludes packages until it has a package rendition contract;
creating one must not interrupt synchronization of ordinary documents.

The opaque preview iframe loads only the bundled upstream interaction runtime
from the app's own origin. Page state travels as inert JSON. Package scripts and
network resources remain blocked; the hosted admin's script policy stays intact.

## HTML files share the designer

From 7 December 2026 the same designer and the same private-thread binding
also edit an uploaded HTML file. The thread is still found by the document id
in `Thread.metadata.wireframePackageId`; the stored name predates HTML files.
A send from an HTML file carries `kind: html` and no `path`, the API admits it
only for an HTML file page, and the worker's note tells the agent which pair
of tools applies. The save rule above is unchanged: the same admission, the
same projection of the author's own instructions, and an audit event named
`kb.file.authoring_authorized`. The tools and limits are in
[document agent editing](../standards/document-agent-editing.md#the-designers-conversation).

The `wireframe-authoring` skill gained `references/elements.md`: the engine's
own element guide for the pinned revision (54 elements, the box rules, sizes,
severity colours, mobile chrome and popups), without its command-line
sections. Regenerate it from `node_modules/wireframes/docs/cli/agent-guide.md`
when the pin in `packages/wireframes/package.json` moves.

## Local verification, 4 November 2026

Maxis ran the focused Turbo gate at `2ec5b3f8ab` with an isolated PostgreSQL
database and all 721 migrations applied. Schema (17), knowledge (5), private
conversation (2), worker provenance (4), API (11) and admin (42) tests passed,
with zero skipped tests. The API run includes the multilingual ZIP round trip
and an actual symlink rejection. The folder-sync gate also passed: knowledge
(46) and executor-manage (38), including exclusion of packages from native
snapshots while ordinary documents remain available.
After the phone upload integration, API (66, including the workspace declaration
boundary), admin (42) and document-link sharing (2) checks passed at `aad86d16b7`.
The renderer build copies its public declarations into `dist`, as required by
the API build contract. All seven translation catalogs pass.

Headless Chrome on Maxis exercised production UI with fixture HTTP/live
boundaries at 1440 × 900 and 390 × 900, revision `30614bf699`. Both journeys
created a package through Documents, followed page buttons, synchronized Lines
and shared-footer edits with a second browser context, displayed another
participant's file location, recovered from a stale revision and disconnected
live lane, and sent/reopened the private editing chat. The preview ran under
the hosted `script-src 'self'` restriction; no application exceptions or CSP
violations occurred. The phone uses the existing More page actions menu. The folder-upload and
link-sharing browser journey also passed at 390/1280 px on `30614bf699`, including
returning from a selected nested folder and retaining the correct upload target.

[Browser results and screenshots](../evidence/2026-11-04-wireframe-packages/)
pair the actual base `13937869a3` with implementation `30614bf699` in the same theme
and viewport. The new viewer, creation dialog and chat have no base equivalent.
These fixtures do not establish real DeepSeek edits, deployed cross-device
behavior, or physical voice input. The authenticated FullSend journey covers
the first two after deployment; no native source or installation changed.

Phone folder toolbars use the active folder after Back, preserving the shared
New and Upload actions alongside the wireframe creation doorway.

## File menu and reusable modules

The package is labelled `<name>.wf` in Documents and Project Docs. Its row
expands directly into named pages; YAML suffixes, configuration files and the
reusable-components subfolder are hidden from browsing. All logical files stay
in the editable package and in the downloaded `<name>.wf.zip`. Uploading that
archive extracts it through the existing package importer; the ZIP is not stored
as a document attachment. The reading pane has no page dropdown. Columns
view and standalone windows reuse the page list; phones open it through
the Files action. The selected file is scoped to the package in the URL, and
wireframe links and presence links select that same file.

New packages include `content/components/footer.yaml`, kept inside the package.
The root `components.yaml` imports it through the existing wireframes engine
namespace format. The browser and filesystem adapters share import traversal,
cycle detection and conflict handling. Validation checks raw YAML before imports
and bounds resolved expansion before rendering. Legacy inline definitions remain
valid. Pages and component modules preview through that same engine; other
package configuration files display their source.

The `wireframe-authoring` platform skill is seeded as an unpublished draft with
Available as its default mode. After ordinary Check content and Publish, its
metadata is discoverable; bodies load only on demand. The designer enables the
existing read-only skill tools. Permissions and explicit exclusions still apply.

## Prototypes split across packages

A package is bounded (128 files, 128 KiB per file, 2 MiB of text, 50,000 source
nodes), so a large prototype is delivered as several packages in one folder, each
with its own sitemap. Route ids stay unique across the siblings. When a link or
menu entry names a route the open package does not own, the editor looks for it
in the other packages of the same folder (same space, same parent, kind
`package`), in folder order, and opens the first sibling whose sitemap holds the
route on that route's page. The viewer keeps the address shape of the current
route (Documents, Project Docs or a window) and replaces only the document, so a
sibling is reached only by someone who can already open it. A route nobody owns
does nothing, as before. Each sibling is read through the ordinary page read and
cached for 30 seconds; nothing is stored or indexed across packages.

The engine draws a menu entry, tab or breadcrumb as a link only for a route its own
sitemap names; any other route is dead text. So the viewer reads the siblings' route
ids first and renders the open package with an empty stand-in page for each
(`external-routes.ts`; the stand-ins are dropped from the result), which makes those
entries real links that then open the owning sibling.

`pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit test/wireframe-sibling-route.test.ts`
covers route lookup and the sibling address.

## Fullscreen

An open package offers Fullscreen in its page actions. It covers the window with a
bar holding Exit fullscreen, the current page name and the participant strip above
the same clickable preview, so reading and clicking through a prototype uses the whole
screen. The state is the `wfFullscreen=1` address parameter, replaced rather than
pushed, so it survives following a link into a sibling package and a reload. Exit
fullscreen, Escape (real key presses only) and the app's Back close it before they
can leave the document; native chrome is suspended while it is open. The editing
conversation, Files and the style switch return on exit.
