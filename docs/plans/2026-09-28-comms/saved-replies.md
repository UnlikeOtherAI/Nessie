# Saved replies implementation

Clients → Saved replies is the directory doorway. The selected team's Knowledge
space selector, search and reply list appear together; New reply and Import open
focused dialogs. A writer can create a reply space from this page, including on
a later selector page. Creation resets the existing page cursor and selects the
new space in the URL; the next reply, reload and Back retain the correct target.
An explicit selection absent from the bounded page uses its canonical entitled
space read, and a refusal never falls back to another space. The conversation composer has a
Saved replies picker and Save as reply action. These use the selected outbound
endpoint's team, not the session's ambient team. The directory lists readable
Knowledge spaces explicitly owned by the selected team. New reply saves and
publishes the reviewed answer; Save as reply below saves a draft for later review.
The existing Knowledge page remains the editor, version history and publication
surface; there is no second reply content store or approval inbox.

The picker searches the selected space with the `comms-saved-reply` label through
the canonical Knowledge search endpoint and exposes pagination. It inserts
only a published document version. On selection it fetches the page again
through the live Knowledge read route and checks its space, label and published
state before passing the body to the composer. The composer must disable this
action once a reply has been submitted, including uncertain delivery. A draft
or a revoked source never supplies reply text. An inserted reply is still a
human-edited draft and uses the existing send authorization and delivery fence.

Save as reply opens an editable copy of the staff response beside the chosen
writable team Knowledge space. Staff review and remove customer-specific details
before saving the displayed text as an unpublished, labelled Knowledge draft.
The original conversation reply remains in the composer. The canonical Knowledge
page opens for further editing and publication; the draft cannot enter the
composer picker until it is published. A selected JSON export can also be imported to
that space. Each row requires `sourceId`, `title`, `body`, and `topic`; it may
carry `sourceUrl` (HTTPS), `author`, `sourceVersion`, and `importedAt` (ISO time).
The importer preserves these fields in page metadata, reconciles by stable
`sourceId` across the selected space's complete accessible Knowledge inventory,
including archived pages. The native provider returns a complete unpaged tree;
HTTP states completion explicitly. Missing or inconsistent continuation metadata,
including a capped shared subtree without a continuation, refuses the import.
Inventory bodies stay omitted. Only matching selected records cause entitled
detail reads. The whole inventory and all selected existing records are checked
before the first write: duplicate sources, archived records, moved/refused detail,
local body edits and ambiguous title changes require review. Receipt comparison
does not depend on JSONB property order. Unchanged published replies remain
unchanged; changing one requires review in Docs. Import creates drafts or updates
matching drafts with `If-Match`, preserves other labels/metadata and publication
pointers, and never fetches source URLs or publishes. Each changed row is read
back through Knowledge to verify source ID, body, scope and draft state.
This preflight is not a transaction across subsequent client writes; concurrent
failures can still interrupt that phase. Re-running leaves unchanged rows intact.
The focused test and rendered evidence are catalogued in
[bounded selector verification](../../testing/bounded-selector-pagination.md).
Real source exports remain
outside Git and require an authorized user to select a file and audience.

This manual content path does not enable automatic customer replies, learning
from private conversations, or bulk publication. Those require the separate
source disclosure, review, agent assignment and send controls in the reviewed
Comms plan.
