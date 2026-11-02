# Agent mailbox identity and access

The product contract is [agent email](../emails.md). Mailboxes are keyed by
agent, selected team and nullable principal. PA and private inboxes reuse their
existing personal homes; shared inbox operations use a private system channel.
`resolveAgentMailboxAuthority` is the live read/edit gate, and
`canReadAgentMailbox` applies it to a specific mailbox, including attachments
and operations-room reads. A paused mailbox remains readable but cannot receive
or send; retirement reserves its address permanently.

The address options route reads authoritative `slug` and `orgSlug` from the
signed `/org/me` response's exact `org.team_directory` entry, matching both
stable external organisation and selected-team ids and current membership.
That API supports authorised cross-product organisations; the domain-only
`/domain/teams/:id/address` endpoint is origin-domain scoped and is not the
mailbox label contract. Missing membership, labels or credentials refuse;
there is no guessed-label or alternate-domain fallback. PA names also use
the existing UOA APIs. PA assignments persist only a stable subject,
mail label and collision number. An organisation-scoped transaction lock and
unique constraints reserve assignments and mailbox identities. Ordinary names
use a team-scoped database expression index over the single
`nessie_agent_name_key` function (NFKC, Unicode whitespace trim, database lowercase)
names, covering direct creation, Designer, Store installation and rename writes.
The user approved historical remediation on 2026-10-13: retain the oldest row's
name and give newer duplicates `(2)`, increasing only when that suffix is
already reserved. The preceding migration records every exact change in
`agent_name_remediations`; the index migration still reports and refuses any
remaining collision rather than silently changing it.

New database capability defaults are off. Existing active mailboxes preserve
their earlier explicit allocation and send-policy permissions during migration.
Newly allocated mailboxes enable receipt but leave sending off, and use
`approval`. Older stored `auto_reply`/`auto` values remain readable but cannot
bypass human approval. Jev admits useful draft preparation; the exact reviewed
approval is required at queueing and at SES. Enabling stores
the authorizing principal's existing inference origin and a fresh consent id;
provider work must revalidate current membership, edit authority and credential
epoch, never infer authority from the sender's headers. Pausing retains history
and address identity; resuming does not automatically restore sending.

Focused coverage is `packages/team-admin/test/agent-mailbox-identity-db.test.ts`:
ASCII normalization, concurrent PA assignment, the same person's number across
teams, principal separation, pause/resume and concurrent Unicode agent names.
Run `test:agent-email-identity --filter=@nessie/team-admin` through Turbo with an exclusive migrated `DATABASE_URL`, bounded
concurrency and the workspace dependency builds. The integration run also needs
the API mailbox and worker email gates plus the shared UI journey. Shared mailbox
operations rooms remain private and use the same selected-team mailbox audience
in SQL thread projections, followed by live runtime checks at interactive doors.
Actual email threads in reused homes follow mailbox authority; retiring email
does not hide a person's ordinary PA/private/external conversation or its files.

## Existing identity debt

UOA profile copies have been replaced by exact API-backed display reads and a
migration clearing the local SSO fields. The database refuses renewed copies.
The mailbox writer must continue to use the requesting person's current UOA
profile and never a locally stored PA profile fallback. See
[UOA directory events](../standards/uoa-directory-events.md).

Mailbox capability is projected into the run's tool policy after a live exact
team/principal read check. `canSend` grants `email_send` for that run without
changing the agent blueprint. A saved explicit deny still wins. PA, private and
external personal mail tools are withheld outside the mailbox's own home, even
where the PA ordinarily holds every builtin. The schema and per-call gate use
that same projection; handlers and submission recheck live mailbox capability.
The focused worker `agent-mailbox-tools.test.ts` covers this projection.
Revoking receipt or sending, and retiring a mailbox, cancels its queued sends
inside the same row-locked transaction. Re-enabling the capability never revives
those rows; earlier autonomous decisions also require their current consent
receipt at submission. An in-flight ambiguous delivery remains non-retryable.

Mail-derived message disclosure resolves only the email, conversation and
operations-channel scopes required by the current material. Those scopes use
the same selected-team mailbox audience after fresh membership resolution; an
ordinary entitled reader need not be an operations-channel member. Revoked
agent visibility removes these scopes immediately.

Run the runtime projection gate through the same Turbo task with
`--filter=@nessie/worker`; it exercises offered tools and call authorization.


PA preview and allocation reserve the fully rendered local part across the
organisation. Numeric base labels and retired addresses participate alongside
assignment numbers; a unique expression index protects the final assignment
identity. An existing subject keeps its original base and number.

The same exact required scopes are passed for message feeds, read cursors,
conversation previews, unread/activity previews, history reads and disclosure
grant authors. Activity follows use the thread audience, so an actual email
conversation in a reused personal home does not inherit ordinary-chat access.

The API identity task also covers generated clone names, clone privacy and
funding isolation, mailbox-aware channel scopes and private attachment gates.
Clone actions reserve generated (copy), (copy 2), etc. names through the same
database uniqueness check; existing agent names are never rewritten.

Dedicated email operations rooms without a live readable mailbox refuse both
thread and realtime reach, even for channel participants. Ordinary personal
homes continue to use their own conversation audience.
