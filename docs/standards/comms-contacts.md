# Contact identities in Clients

A contact groups one person's channel identities inside one Clients team,
carries no profile of its own, and is merged with another only on structural
evidence, exact name equality or a model's judgement that a person accepts.
The conversation shows a live CRM/contact name when available. A transport
address is only a fallback; a later provider profile name replaces that
fallback in the conversation heading without changing the contact's identity.

Assign one observed address or number to a CRM person, business or location through its
identity row, the conversation's Customer details, or the CRM record's reverse
list. A contact linked to a person is seen on that person's page
(`/comms/customers/:provider/:teamId/:recordId`), which holds the record's
fields, every email and number linked to it, the contact's languages,
conversations and history; the contact's own address forwards there. A
contact not in the CRM yet keeps its own page, headed by "Not in your CRM
yet" with Link to a person and Create a person. This assignment is separate from contact and CRM merges; other identities
keep their own targets.

Linking and merging offer matches only for the text in the search field.
Editing it immediately removes the old choices and paging controls. Enter
cannot submit the previous match while a new lookup is pending. When a
directory returns a failed scope inside an HTTP 200 response, show the
search failure and allow retry. Other directories can still supply matches.

People and the unlinked preview hide earlier matches as soon as the web
search changes. The CRM list can arrive before the preview. The preview
must never show Link or Create person for a previous search beside that list.
Merge suggestions and their actions belong to the selected status and page.

The person page reads linked contacts in assignment order. It only shows
contact history, language controls and duplicate reviews once every linked
address belongs to the expected contact in that team. A failed read or a
merge between reads offers Retry while the CRM fields remain available.
Retry reads the current assignments again. Only a successful empty list
means there are no linked addresses.

A website chat visitor who gives an email is linked by the website chat's
CRM capture, in the name of the widget's CRM identity, through the same link
writer a person's link takes (`createContactRecordLink` in
`@nessie/team-admin`); a contact already linked to another record keeps it
([website chat](../plans/2026-10-16-website-chat/api.md#the-crm-capture-built)).

The built-in `clients_identity_*` tools look up an exact observed identity,
search live CRM people, businesses or locations, then assign with the observed contact
revision and assignment key. `clients_affiliation_*` prepares and records a
separate native CRM person-business relation. They require an interactive run
started by a human in the selected team. The API verifies the live sponsor,
channel-manager standing and agent channel access before a CRM read, then
rechecks grants in the assignment transaction. The worker reaches the API
through its authenticated internal route; browser writes stay human-only.
The writer records agent and sponsor attribution, a request receipt, and the
prior assignment. A retry with the same request ID returns its result; a stale
revision, changed target or changed CRM authority refuses the write. A
team-scoped, content-free WebSocket hint refreshes open contact and CRM views;
an in-progress choice is retained for explicit review against the new state.
Delivery rechecks the socket's selected team. In a local organisation, an
active member must still belong to that team unless they are an organisation
owner or admin; a UOA-bound organisation uses its current UOA team list.
A stale open socket cannot turn organisation membership alone into access to
another team's contact or CRM suggestion updates.

Run `DATABASE_URL=… pnpm exec turbo run test:clients-identity --filter=@nessie/api
--filter=@nessie/team-admin` against a dedicated migrated database for server
coverage. The headless `@nessie/admin` `test:e2e:identity-assignment` journey
exercises the chooser at desktop and phone widths. It holds the search timer
while replacing a match and pressing Enter, delays a merge lookup and retries
a refused people search alongside available businesses. All writes use fixtures.

## MCP

These tools use the selected Clients team. Contacts and suggestions are in
**Clients › People**. A linked person's record and conversation customer
details show assigned addresses and numbers.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_contact_list` | `clients_read` | List People or unlinked contacts. Filter by channel (`endpointId`) or lifecycle stage (`stage`). A contact list excludes other filters. |
| `nessie_clients_contact_counts` | `clients_read` | Read the People, unlinked and open suggestion counts. |
| `nessie_clients_contact_get` | `clients_read` | Read a contact's channel identities, current assignment keys and contact revision. |
| `nessie_clients_contact_assignments_list` | `clients_read` | List the addresses and numbers assigned to a CRM person, business or location. |
| `nessie_clients_contact_identity_assign` | `clients_write` | Assign or clear an identity. Pass the current contact revision and assignment key, and reuse the same request UUID on retry. |
| `nessie_clients_contact_record_link` | `clients_write` | Link a contact to a readable CRM person record. |
| `nessie_clients_contact_record_unlink` | `clients_write` | Remove a contact's current record link. |
| `nessie_clients_contact_merge` | `clients_write` | Merge contacts using both observed revisions. If their CRM records differ, choose the record to keep and whether to request a CRM merge. |
| `nessie_clients_contact_identity_split` | `clients_write` | Move one of a contact's identities to a new contact. |
| `nessie_clients_contact_merge_unmerge` | `clients_write` | Undo a merge using the returned `mergeId`. |
| `nessie_clients_contact_merge_retry_crm` | `clients_write` | Retry an unfinished CRM merge step using the returned `mergeId`. |
| `nessie_clients_contact_suggestion_list` | `clients_read` | List open or dismissed merge and link suggestions. |
| `nessie_clients_contact_suggestion_dismiss` | `clients_write` | Dismiss an open suggestion. |
| `nessie_clients_contact_suggestion_reopen` | `clients_write` | Return a dismissed suggestion to the open list. |

Changes require the same channel-manager standing as the People page. A merge,
undo or retry reports the CRM step's current state, including a pending approval.

## The name shortlist distance

`NAME_SHORTLIST_MAX_DISTANCE` in `packages/schemas/src/comms-contacts.ts` is the
cosine distance within which another contact's sender name joins an identity's
shortlist for the judge (at most `NAME_SHORTLIST_LIMIT` = 5 names). The design
asks for it to be calibrated once against the fixture: every pair the fixture
sends to the judge inside it, every unrelated pair of names outside it.

**Value: `0.6`, provisional — not yet calibrated against the production
embedding model.** Calibration needs the deployment's embedding model
(`jina-embeddings-v3` through Ledger), and the wave that introduced the
constant had no credentialed access to it and no embedding model on the
development machines. The value is chosen recall-first: a pair left outside
the distance is never judged and never suggested, while a pair let in costs
one utility-model call, at most five per identity, each pair asked once.
No per-team count delays a judgement. Cross-script names (`Юлия Петрова` /
`Yulia Petrova`), nicknames (`Honza Novák` / `Jan Novák`) and slang
(`Pepa z účtárny` / `Josef Dvořák`) are the pairs a tighter value would lose.

**How to calibrate.** From `worker/`, after building the worker, with the
deployment's `NESSIE_MODEL_*` / `NESSIE_EMBEDDING_*` configuration:

```sh
node scripts/contact-judge-eval.mjs --calibrate
```

It embeds every name in the fixture, prints each fixture pair's distance, the
nearest distance between names that share no pair, and — when one exists — the
midpoint that puts every pair inside and every unrelated pair outside. It says
so when no such value exists. Replace the value above with the one chosen, the
model and date it was measured on, and the two distances it sits between.

**The fixture** is `worker/test/fixtures/contact-judge-names.json`: the
thirteen pairs of the design's table (three exact, nine judged, one never
embedded because its name is its own address) plus five `unrelated` names
that belong to no pair. The same file scripts the mock LLM's verdicts for
`worker/test/comms-contact-judge.test.ts`, whose stub embedding space places
each pair together and everything else apart; that test proves the plumbing
around the distance, never the distance itself.

## CRM values and businesses

A person's page edits their CRM record with the same live schema-driven
editor as Businesses; there is no second record view on the contact's page.
Contacts and Businesses each expose **Fields** for custom definitions and values
in the selected provider, with no local customer profile. See
[CRM records and fields](clients-crm-records.md) for authority, write permissions,
redaction, version checks and the direct-human confirmation contract.
