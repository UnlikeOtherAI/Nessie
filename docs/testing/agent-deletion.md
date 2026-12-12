# Agent deletion

Admin → Agents row Delete and agent Settings use one `AgentDeleteDialog`.
Download ZIP is optional and separate from Delete agent. The HTTP deletion
request explicitly confirms document removal; older cached clients are asked
to reload before any deletion. It asks the deletion
service for every owned document home and its live page count, using the same
selected-team and edit-authority admission as deletion. Ordinary Documents
reads and authenticated binary exports retain their own access checks. A hidden
page, unreadable home, invalid tree or exceeded 500-item/60-MiB bound fails the
whole archive, with no partial download and no automatic deletion. A fresh
listing must contain every manifest item. Empty homes produce a valid empty ZIP.

Deletion atomically stops the agent's capabilities and removes every owned
Documents home using the normal space deletion marker and change journal.
A bounded, replica-fenced worker sweep purges uploaded bytes through the normal
file service and updates storage accounting before tombstoning each page. A
failed or interrupted page stays eligible for the next pass. FileService retains
attachment removal and storage deltas in one uncommitted transaction until both
the main object and thumbnail have been deleted; rollback retains their keys
even if a preceding object is already gone. No manual cleanup
or queue deletion is needed. Unrelated project folders and other agents' homes remain. The retained agent
row is named `Retired Agent` and has no portrait. Message text, conversation
history and relational references remain. The identity-only retired directory
returns identifiers for the caller’s own agents, an admin’s shared agents and
shared authors or conversation agents in visible history, inside the selected
team; another person’s private agent
and every other team stay excluded. It never feeds agent pickers or grants an
agent permission to run. The shared identity provider names historical authors,
references and avatar labels; server relation reads use the retained row's name.

Home provisioning and deletion share the agent-documents lock. Provisioning
refuses a retired agent, so a stale Docs request cannot recreate its folder.

The same Turbo task on worker verifies real filesystem bytes, attachment
references, storage accounting, real storage failures on the main object and
thumbnail, a rolled-back accounting write after byte removal, and replay.
The focused Turbo `test:agent-delete` API gate covers PostgreSQL teardown,
original UOA authority, copied/revoked custody, home removal, retained messages,
identity isolation and site-agent deletion. The admin `test:document-workflow`
gate retains ZIP paths, bounds, authenticated transport and team-retirement
checks. Run both with an isolated migrated `DATABASE_URL` exported.

The local-only `test:e2e:agent-setup -- --delete-only` journey drives the real
list and Settings components over synthetic HTTP fixtures, validates ZIP entry
paths and exact Markdown/uploaded bytes, checks failed and incomplete downloads,
blocks deletion while preparing an archive, cancels without deleting and retains
a refused deletion for retry. It also renders the actual retained-author and
message-reference components. It runs at 1280 and 390 pixels, never in CI.
Set `AGENT_SETUP_SCREENSHOTS` outside the checkout. Use
`AGENT_DELETE_CAPTURE_BEFORE=1` only with the base component sources for matching
Before screenshots. This fixture does not claim a signed-in production deletion;
the final Kelpie check owns that evidence.
