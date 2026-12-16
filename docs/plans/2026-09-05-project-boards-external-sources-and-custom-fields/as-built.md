# As built

Part of [the project boards design](overview.md).

## 12. As built

Every phase in §9 shipped. This section records where the code differs from the
design above, so the design stays readable as intent and this stays true as
fact. Read this before treating any section above as a description of the code.

### Deltas

- **GitHub repositories import all issues, including older closed issues.** A
  paged repository-history walk precedes incremental polling once per source,
  including existing sources that previously imported only open or recent
  issues. The repository-history marker is independent of the old open-issue
  marker, so existing sources recover automatically. Historical timestamps
  cannot rewind the incremental clock. Comment pages preserve the marker;
  pull requests remain excluded. Repository history is complete regardless of
  the generic source lookback window; other providers retain their own policy.
  See the [GitHub board-source gate](../../testing/github-board-sources.md).

- **A column can carry an optional emoji.** Board → Settings → Columns offers
  the shared emoji picker both on existing columns and beside the new column
  input. `BoardColumn.iconEmoji` is nullable; omission preserves it and `null`
  clears it. Board copies retain chosen column emoji. The shared
  `boardColumnDisplayName` presentation carries it into board/list headings,
  ticket selectors, trigger summaries and agent column reads; the stored name
  remains separate from the emoji and localization key.

- **Built-in board labels are localized without rewriting authored names.**
  `Board.systemNameKey` and `BoardColumn.systemNameKey` identify an unrenamed
  product-provided label independently of its stored English seed copy. The
  API returns those nullable keys, and project surfaces translate only a
  present key for the current viewer. Editing a name clears its key; a custom
  name remains verbatim even if it matches one of the built-in labels. The
  migration backfills only the untouched default board with its exact four
  default columns, no board icon or filter changes, unchanged create/update
  timestamps, and no recorded creator; all other historical rows keep a null
  key.

- **Board administration now has its own project flow.**
  `/projects/:projectId/boards` is the table of every board, and its one
  primary action opens the shared New board dialog. A new board lands on
  the board itself (`/projects/:projectId/board?board=…`), from the directory
  and from the sidebar's "+" alike — a person makes a board to put work on
  it, and its settings are one press away in the board's Configure menu
  (changed 2026-10-21; it used to land on the settings page). The settings
  page, `/projects/:projectId/boards/:boardId/settings`, keeps General,
  Columns and Watchers as URL-backed tabs. The old all-in-one Boards settings section was
  removed; legacy `/settings?section=boards` links replace to the directory or
  selected board, preserving `board` and `create=board`. The directory returns
  to the working board and an individual board settings page returns to the
  directory. Boards own their tickets and their columns. Removal now asks for
  an explicit ticket disposition; see [board lifecycle](../../standards/board-lifecycle.md).

- **Changing the default no longer moves existing work.** `Task.boardId = null`
  means the default board at the time a board-unaware writer creates the task.
  Before promoting another board, `updateBoard` now materialises those null rows
  onto the old default. Future board-unaware writes continue to use null and
  therefore land on the new default. A database trigger and `updateBoard` take
  the same project-row lock, so a concurrent task write commits wholly before
  materialisation or wholly after the new default is active. This preserves
  ticket ownership and avoids turning a default change into an implicit
  audience change.

- **The board assignee filter is a rich, linkable listbox.** Mapped people use
  their `UserAvatar` through the authenticated UOA relay in both the trigger
  and the `People` options. Provider people with no identity link remain
  enabled `remote:` filters, retain their provider display name, and show a
  crossed-out user tile with the explicit state *Not mapped* rather than being
  mistaken for *Unassigned*.

- **§5.8 email auto-matching shipped later than the rest of §5.8.** The column,
  the `matchedBy: 'email'` vocabulary and the People table all shipped with the
  first release; nothing wrote a match, so every provider user had to be mapped
  by hand. It now runs in `packages/team-admin/src/board-source-identity.ts`
  from three places: attaching a container matches the members the adapter
  describes, and each sync page and webhook delivery matches the assignees the
  items themselves name — which is what covers somebody who joined the upstream
  team after the source was attached, without a second provider call. An
  external user that already has a link row is never re-matched, so a person's
  choice — including a deliberate *Not linked* — survives every sync. The
  duplicate-tolerant insert reloads the durable row before projection, so an
  existing People-table choice that makes that insert a duplicate keeps that
  promise.
- **A mapping reaches the items already mirrored.** §5.8 did not say what
  happens to the cards that were synced before a link existed, and the answer
  was "nothing until somebody upstream touches them", because an unchanged item
  fingerprints identically and is skipped. `reprojectIdentityLinks` re-applies
  a changed link to every `TaskExternalLink` in the tenant that names that
  provider user: the assignee, the `todo`-category `inbox`/`assigned` split,
  and `remoteAssigneeDisplay`.
- **§6.4 the unmapped-assignee pill is not "muted".** A muted chip is what a
  *known* colleague and *Unassigned* both render as, so a third identical chip
  claimed an account that does not exist. It ships as
  `admin/src/components/kanban/RemotePersonPill.tsx`: the outlined chip the
  item's own key pill uses, a crossed-out person glyph, and a title naming the
  remedy. The `TaskDialog` says the same thing in words beside the assignee
  picker, and the People table shows each member's address with a *Matched by
  email* chip on the rows an address resolved.
- **Two defects the above closed.** A link row that named nobody used to count
  as a resolved identity, which cleared `remoteAssigneeDisplay` and left the
  card reading *Unassigned* rather than naming the provider user; and saving the
  People table rewrote every submitted row as `matchedBy: 'manual'`, which both
  erased the provenance the table shows and created an empty row for every
  stranger — the row that then blocks a later email match. The save now writes
  only the rows whose identity actually changed.
- **§3.7 the board filter** is stored, contract-checked and applied
  (`boardFilterWhere`), but **has no editor**. A board's filter can only be set
  through the API today. Deliberate: a control that narrows a board is only
  legible once a project has more than one source or a select field to narrow
  by, and shipping an empty picker would have been a control that names no
  decision.
- **§5.7 write-back for `updateProjectTask`** covers title, detail and deadline.
  Priority and custom fields are **not** written upstream — they are mapped
  *inbound* only. A person editing a mapped custom field on a mirrored task
  changes Nessie's copy, and the next sync overwrites it. This is the one place
  where local and remote can disagree, and it is the first thing to close.
- **§5.10 `misconfigured` for `FIELD_GONE`** is not detected: a mapped external
  field that disappears upstream simply stops being written. `UNMAPPED_STATE`,
  `CONTAINER_GONE`, `WEBHOOK_REGISTRATION_FAILED` and
  `PROVIDER_NOT_CONFIGURED` all are.
- **§6.1 two doorways** are not built: the column header's *Edit columns* menu
  (the settings page is reachable from the header's Configure menu instead), and
  the Overview Work section's per-source health line (the board's own
  `SourceStatusStrip` carries it).
- **§7.5 `ticket_list`** did not gain its optional `boardId`. It still lists a
  project's tasks; `ticket_board_read` lists every board with its columns, which
  is what `ticket_move` needs.
- **§9 phase 6, GitHub Projects v2** is read-only. `applyChange` refuses a
  write-back to a Projects board by name
  (`GITHUB_PROJECT_READ_ONLY`) rather than pretending to have made one;
  repository issues write back fully.
- **§5.6 `board-source.sync.sweep`** is not a queue topic. The worker's own
  30-second interval claims due sources directly, exactly as the dashboard
  refresher does, so there is no second scheduler. Each successful claim gets
  its own queue key: durable completed jobs cannot suppress the source's next
  polling interval, while duplicate enqueues for one claim still collapse.
- **§6.1 the board's source strip** now carries *Sync* as well as the health
  chip, and says whether the provider is pushing (*Live*) or the board is
  waiting for the next poll (*every 5 min*). The sync action already existed;
  the only door to it was Settings, which is not where "is this current?" is
  asked. Its board-scoped source read uses the complete server-side task pool,
  not the 500 rendered cards; each source stays visible on its owning board
  before it has a card, while an explicit native/source filter wins.
- **Source controls now stay usable on touch screens.** Source rows, the board
  strip and Connect source dialog actions expose 44px settings, sync and
  connection targets. State, field and people mappings stack their name above
  the picker on narrow screens, and each mapping control waits for its
  in-flight save before accepting another edit. Moving a state to another
  category clears its default designation until somebody explicitly chooses
  that category's write-back state.
  A source that is healthy now reads *Ready*, reserving *Syncing* for a sync
  actually in flight.

- **§5 gained a live read: `searchItems`.** The adapter contract now has a
  seventh method, required of every provider, and the four implement it on
  Linear's `searchIssues`, Jira's `text ~` JQL, Trello's `/1/search` and
  GitHub's `/search/issues`. It does **not** reopen the "live query-through"
  the §2 sync model rejected: nothing it returns is written to a `Task` and no
  board reads it. What it serves is the case the mirror structurally cannot —
  an item outside the sync window, in a state the mapping drops, or newer than
  the last sweep is invisible locally, and the assistant's only honest answer
  used to be "I cannot see it". Three decisions bound it:
  - **The container, not the workspace.** A source is one person's delegated
    authority pointed at one Jira project, Linear team, Trello board or GitHub
    repository, so every query carries that container. Trello's `idBoards` and
    GitHub's `repo:` are load-bearing for this, not tidiness — without them the
    provider's own search ranges over everything the credential can reach.
  - **The text is data, and both text grammars are escaped in one named place**
    (`jiraSearchJql`, `gitHubSearchQuery`), each with tests that assert a quote
    in a person's words stays inside the literal instead of becoming a clause
    or a second `repo:`.
  - **A source that could not be asked is named in the answer.** One
    unreachable Jira must not withhold what Linear found, but a partial answer
    that looked complete would be worse than the refusal.
  The assistant reaches it as `ticket_search_remote`, which marks every result
  with the local `ticketId` when one exists — an item that is not mirrored
  cannot be moved or assigned until it syncs, and saying so is what keeps that
  usable rather than confusing.
- **The assistant can search tickets at all.** §7's tool table mirrored the
  routes, and neither had a search: `ticket_list` takes a project and a status.
  `ticket_search` and human Search (text over title, purpose, detail and the
  provider key, with project/board/status/priority/assignee narrowing) share
  one entitled, disclosure-filtered keyset search. Each result names a project
  board that opens its existing task dialog; projectless and restricted-run
  tasks never become unopenable or disclosive rows. Its resolver
  `ticket_people_read` close that, and they are the surface where **unmapped
  provider people became reachable**: they hold tickets through
  `TaskExternalLink.remoteAssignee*` and have no user id, so `unmappedAssignee`
  names them by the provider's own id or their display name. Being unassigned
  and being held by somebody Nessie cannot resolve stay different answers.

### Superseded

- **§5.1 "Webhooks" for Linear and GitHub is no longer app-level only.** Both
  register a **per-source** webhook after the first successful sync — Linear
  `webhookCreate` scoped to the team, GitHub a repository hook — so a deployment
  that configured no app webhook, and every API-key connection, gets pushed
  changes rather than a five-minute floor. Linear mints the signing secret and
  returns it exactly once, so `WebhookRegistration.signingSecret` carries it to
  `BoardSource.webhookSecretCiphertext`, sealed with the credential envelope;
  GitHub takes the secret the caller offers. `ensureWebhook` returning `null`
  now means "the provider declined", which is the ordinary answer for a Linear
  key that is not a workspace admin's and for a repository the person cannot
  administer — it leaves the declared poll running instead of raising
  `WEBHOOK_REGISTRATION_FAILED`. GitHub Projects v2 still has no per-source hook.
- **Removing a source un-registers its webhook** (`BoardSourceAdapter.removeWebhook`,
  best-effort), which the design did not say and which matters now that the
  registration is per-source rather than one app-level webhook for everything.
- **§5.6 `WebhookSecrets.signingSecret` had two meanings.** Trello read the
  *callback URL* out of it — it signs `body + callbackURL` — and nothing ever
  passed one, so no Trello delivery could verify. The URL is now
  `WebhookSecrets.callbackUrl`, rebuilt from the delivery's own token rather
  than stored, so it cannot drift from the URL Trello is calling.
- **§5.1 "Auth (deployment ↔ person)" is no longer OAuth-only for Linear.**
  `BoardSourceAdapter.oauth` is now `auth: { oauth?, apiKey? }`, and Linear
  declares both: a personal API key that needs nothing registered on the
  deployment, and the OAuth grant where an app exists. Linear therefore
  registers unconditionally, and `GET /api/board-sources/providers` answers
  which ways in each provider offers here rather than a bare list of names.
  `BoardSourceConnection.authMethod` records which one made a connection, so
  the remedy offered is the one that can actually work. Jira, GitHub and Trello
  are unchanged and still OAuth-only; the design for their key paths is
  [2026-09-05-api-key-board-source-connectors](../2026-09-05-api-key-board-source-connectors/overview.md).

- **§5.3 "comments are not imported" is superseded** by
  [ticket comments, attachments and labels §4.3](../2026-09-21-ticket-comments-attachments-labels/import.md).
  The objection was that an upstream comment can have a narrower audience than
  its issue; per provider that is true of exactly one feature. Linear, GitHub
  and Trello comments are visible to everyone who can see the issue and are
  imported. A Jira comment with a role or group `visibility` — and, as built, a
  Service Management internal note (`jsdPublic: false`) — is flagged
  `restricted` by the adapter, carries no text past it, and is never stored.
  §8's "Comments, attachments and history import" non-goal is lifted for
  comments and files; history import stays out.
- **Labels are native project labels, not a *Labels* custom field.** Every
  adapter now lists its container's labels first-class
  (`ContainerDescription.labels`, with colour where the provider has one) and
  no longer declares a `labels` field; the attach maps `labels` to
  `native:labels` and creates no definition. `fields.labels` is still emitted
  beside the native labels so an existing source's fingerprint does not move.
  GitHub prefixes its hex; Trello's named colours map to Trello's own palette,
  and a colour-only label is named after its colour; Jira labels have no colour
  and no per-project list, so Jira describes `labels: []`.
- **Jira's issue type stays a *Type* custom field** (`issuetype`, a `select`)
  beside Nessie's own board-owned ticket types until provider types are mapped
  ([epics and ticket types](../2026-09-29-epics-and-ticket-types/agents-and-integrations.md)
  §6.6, Phase C); sync never writes a ticket's own type.
- **Webhook subscriptions grew.** Linear registers `resourceTypes: ['Issue',
  'Comment', 'IssueLabel']`, a GitHub repository hook `['issues',
  'issue_comment', 'label']`, and a Jira webhook adds `comment_created`,
  `comment_updated` and `comment_deleted`. A comment delivery names its issue
  for a re-read and, on deletion, the removed comment — the only way a deletion
  lands. A label delivery re-describes the container. Registrations made
  before this change keep their old subscription until re-registered; the
  comment lanes still bring their comments on the poll.
- **Comment lanes per provider.** Linear and GitHub page a flat comment feed
  after the item pages, on a clock of their own; GitHub resolves a page's issue
  numbers to node ids in one aliased GraphQL read. Trello walks the board's
  `commentCard` actions backwards with `before`; an edit to an old Trello
  comment arrives only through the webhook. Jira has no flat feed: comments
  ride on the search page (50 issues per page, under the 1 MiB envelope), and
  the webhook re-read tops a long thread up with its newest hundred.

### Managed Linear reconciliation freshness

After a provider accepts an exact managed move or mapped edit, ordering-pool,
aggregate-project and agent-principal discovery finishes before refreshing the
source owner's authority. Reconciliation retains the one-second snapshot and
prepared-UOA-read limits. It locks tasks, projects, then the source, reads the
canonical task/link/source once under those locks, and rechecks the aggregate
project and pool fingerprint before applying the echo. Changed route, attempt,
credential or entitlement still refuses; a slow structural read does not spend
the fresh authority budget or repeat an accepted provider mutation.

The shared inbound writer validates the owner's snapshot once, then runs the
managed actor, readable-pool and exact-column checks through its `beforeApply`
callback before any mutation. Ordinary inbound callers retain their existing
owner gate. An already reconciled echo instead validates authority directly
before the same checks and ordering-only update. The reconciliation receipt
captures the ticket after its column event updates the admission pointer.
No unchecked authority skip
or renewed snapshot timestamp is used.

`linear-managed-move-db.test.ts` covers delayed ordering discovery and a held
project lock that expires standing, releases the transaction and refreshes it.
The API's managed MCP regression exercises this same reconciliation path.
Retiring the target after the provider effect proves callback refusal leaves
the canonical task, placements, remote-state pin and history unchanged.

### Live verification and remaining vendor checks

Every adapter is unit-tested on its normalisation, its state mapping and its
signature verification, and the whole inbound and write-back path is tested
against a real database with a stand-in adapter. On 7 September 2026, a local
Nessie instance connected to the UnlikeOtherAI Linear workspace with a personal
API key. The disposable UNL-10 ticket imported, a manual person mapping persisted,
and remote assignment plus Backlog → In Progress → Done changes arrived through
successive polls. Human watchers received alerts; the Done change also created
and dispatched an agent run. Its inference failed at the deliberately disabled
local model endpoint, so this verifies wake delivery, not completed agent work.

The test exercised read-only API-key polling, including manual Sync. It did not
verify Linear write-back, OAuth, webhooks, local executors, or another vendor.
See [configuration](../../deployment/configuration.md) → "Project board sources".
The remaining provider checks are:

- **Linear, webhooks** — that `webhookCreate` takes `{url, teamId,
  resourceTypes: ['Issue', 'Comment', 'IssueLabel'], enabled, label}` and returns the signing secret on
  `webhook { secret }`; that a *personal API key belonging to a workspace admin*
  may call it, since Linear documents the gate as "workspace admins, or OAuth
  applications with the `admin` scope"; and that `Linear-Signature` is an
  HMAC-SHA256 of the raw body. Every wrong assumption here costs freshness
  only — a refusal is caught by name and the adapter's five-minute poll runs.
  The board's source strip says which of the two is happening.
- **Linear, API key** — authentication and workspace identification passed the
  live test. The key's own scopes are **not** readable; a key without Write is
  expected to connect and sync but refuse a write with `LINEAR_UPDATE_REFUSED`.
  That refusal and the OAuth authorization path still need a live check.
- **Jira** — that `/rest/api/3/search/jql` paginates by `nextPageToken` as
  documented, and that the developer console permits this deployment's callback
  domain for webhook registration.
- **GitHub** — that a classic OAuth token reaches `projectsV2` on the viewer
  (a GitHub App installation token does not).
- **Trello** — that the token arrives in the fragment as `token=` and that
  `x-trello-webhook` is base64(HMAC-SHA1(body + callbackURL)).
- **Comments and files, GitHub, Trello and Jira** (recorded fixtures only, no
  live run yet) — that `github.com/user-attachments/…` answers a HEAD carrying
  the token with a redirect to a signed `private-user-images` URL (the adapter
  takes that one hop by hand, without the token); that a Trello upload
  downloads from `api.trello.com` with `Authorization: OAuth
  oauth_consumer_key=…, oauth_token=…` and no redirect; that Jira's
  `attachment/content/{id}?redirect=false` streams through the gateway, that
  `comment/list` answers each comment's `self` link, and that a dynamic webhook
  accepts the three comment events. Each wrong assumption costs one file row or
  one event kind, recorded on the row or covered by the poll.
