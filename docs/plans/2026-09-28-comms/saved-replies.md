# Saved replies implementation

Clients → Saved replies is the directory doorway. Team and Knowledge space selectors,
search, and the reply list appear together; New reply and Import open focused
dialogs. Space creation appears when a team has no reply space. The conversation composer has a
Saved replies picker and Save as reply action. These use the selected outbound
endpoint's team, not the session's ambient team. The settings page lists teams
the caller can see, then the Knowledge spaces explicitly owned by the chosen
team. A writer can create a team Knowledge space with the team's project scope,
then create a labelled draft and open its canonical Knowledge page for editing.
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
`sourceId` across the selected space's paged Knowledge listing (including archived
pages, which require review before re-import), creates draft pages or draft versions,
and never fetches source URLs or publishes. A local edit that diverges from the
last imported body hash stops reconciliation for human review rather than being
silently overwritten. Each changed row is read back through
Knowledge to verify its source ID, body, scope and draft state. Re-running after a partial failure
is safe for unchanged rows. The 46-record fictional test checks complete import,
repeat idempotence and one corrected source version. Real source exports remain
outside Git and require an authorized user to select a file and audience.

This manual content path does not enable automatic customer replies, learning
from private conversations, or bulk publication. Those require the separate
source disclosure, review, agent assignment and send controls in the reviewed
Comms plan.
