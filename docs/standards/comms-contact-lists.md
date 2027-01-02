# Contact lists and import sources

Read this before changing a Clients contact list, what an import can read
people from, or the sign-in an import reads another service through. The
importer's own contract is in [client-import-api.md](../client-import-api.md);
what a person sees is in [client-import.md](../client-import.md).

## Contact lists

A list is a team's named set of contacts for one purpose: a mailing, a call
sheet, the guests of a workshop. Clients' Newsletter addresses its campaigns
to them.

- **A list is the team's.** `CommsContactList` carries the organisation and
  the team, and every read and write is gated by `visibleCommsTeamIds`, the
  selected team. Every member of the team sees, renames, fills and deletes
  every list of that team; there is no private list. A list of another team
  answers `404 CONTACT_LIST_NOT_FOUND`, exactly as a missing one does. A name
  is unique in its team, letter case aside
  (`comms_contact_lists_team_name_key`), and a team holds at most 200 lists.
- **A member is a CRM record, by reference.** `CommsContactListMember` is
  `(listId, authorityId, providerRecordId)` and nothing else about the
  person: no name, no email. This is the rule the rest of Clients follows:
  the CRM owns who a person is. A list row is drawn by reading the record
  live, as the person looking (`deps.records.read`), and joining it to the
  channel contact it is linked to when there is one.
- **A member the reader cannot see keeps its row.** The CRM may hide a record
  from one colleague and not another, or be unreachable. The Contacts list
  then answers a row of kind `missing` with status `restricted` or
  `unavailable`, so a list never looks shorter than it is, and such a member
  can still be taken out.
- **A member says which forms they came through.** Several contact and signup
  forms can fill one list. Each row carries `forms`, the names of the forms
  whose submissions or added signups name that record (`formsCameThrough`), and
  the web, iOS and Android lists show it as "Came through …". The form's own
  **Name** is the label: there is no second one to keep in step.
- **Joining needs a readable record.** `addContactListRecords` adds only the
  records the caller's own CRM read returns as `ready`; an id it cannot read
  is left out rather than trusted. An import adds through
  `addImportedContactListMember`, for the row it has just written or just
  found to exist.
- **A contact form's list requires consent.** `consentRequired` is true for a
  list a [contact form](contact-forms.md) makes, and a campaign to it reaches
  only members who confirmed marketing. Every list read carries the flag;
  lists a team makes or imports are false and send as before.
- **Deleting a list deletes its membership and nobody in it.** The database
  cascades the member rows; the CRM is not called. A team's CRM choice cannot
  be removed while a list still has members under it
  (`authorityIsReferenced`).
- **One function per operation**, in `api/src/services/comms/contact-lists/`,
  called by `routes/comms/contact-lists.ts`. Each change writes a
  `comms.contact_list.*` audit event.

Routes, all under `/api/v1/comms/contact-lists`: `GET` and `POST /`, `GET`, `PATCH` and
`DELETE /:id`, `POST` and `DELETE /:id/members`. A list's members are read
through the Contacts list itself, `GET /api/v1/comms/contacts?listId=`, which
takes no stage, account or search beside it.

In the admin a list is a row under **Contacts** in the Clients menu and a view
of the Contacts page (`?view=all&list=<id>`). The menu's **+** makes one; its
title opens an editor. Enter or leaving the field saves the name, and Escape
cancels the edit. Each list owns its queued saves, retry action and dialogs
even when the person opens a different list before a save finishes. The row
menu and page header can delete a list. A contact's row joins one (**Add to
list**) and, on a list's page, leaves it (**Remove**).

## Import sources

Add contacts reads people from a file, from pasted text, and from two
services. Every source is staged as one table and then takes the importer's
one path: columns are mapped, every row is checked, the person chooses who is
added, and each write checks the CRM for that person first. A source is a way
of filling the table, never a second import.

| Source | How it is read | Who may |
| --- | --- | --- |
| Upload, saved document | Parsed in the bounded worker | Any member |
| Pasted text | One model call, as data | Any member, where a model is configured |
| Mailchimp | The person's sign-in, an audience a page at a time | Any member, where the server has a Mailchimp app |
| LinkedIn | The export file; or the member's sign-in, where LinkedIn allows it | Any member |

- **A remote source is read in bounded requests.** `RemoteContactSource`
  (`customer-import/remote.ts`) is `open`, `page` and `close`. Staging one
  leaves the batch `reading`; `POST /:id/read` reads pages for at most twenty
  seconds and answers how far it got, and the open dialog asks again. Nothing
  reads unattended, and nothing else may start until the read ends
  (`IMPORT_STILL_READING`). A source larger than the importer's row limit is
  refused whole (`IMPORT_REMOTE_TOO_LARGE`): the first ten thousand of an
  audience would look complete and not be.
- **A sign-in lasts one import.** Mailchimp and LinkedIn are reached through
  `CommsImportSourceSession`: the OAuth state, then the outcome the waiting
  dialog polls, then a pointer to the token. The token is in the encrypted
  secret store (`secret_mcp_*`) and is erased when the read ends, or by the
  maintenance sweep half an hour after the sign-in began. There is no
  connection to list among a person's accounts, keep healthy, or revoke. A
  session is its owner's, in the team it was started in, for the service it
  was made with; any other id answers as a missing one.
- **The callback is public and constant.** It is authenticated by the
  single-use state alone, trades the code server-side, and answers the same
  self-closing page whatever happened. A service's description of an error is
  never stored, logged or shown; only `denied` or `provider_error` is kept.
- **Egress is pinned and named.** `import-sources/http.ts` dials HTTPS on the
  hosts a source names and nowhere else, without redirects, through
  `safeFetch`. A Mailchimp data centre becomes a hostname, so it is accepted
  only in the shape Mailchimp gives one.
- **HubSpot transfers belong to agent connectors.** HubSpot is not an Add
  contacts source: no route lists or stages it, and an import made from it
  earlier still shows in history. See
  [the connector-only contract](../hubspot-sync.md).
- **Pasted text is untrusted data.** `text-people.ts` sends it as the user
  message of one call on the shared model, under an instruction to follow
  nothing in it and to invent nothing. An answer cut off by its length is
  refused whole, since the people after the cut would be lost. Meaning is the
  model's to read; no code matches words in the text.
- **A source is offered only where it can work.** `GET /api/v1/comms/import-sources`
  says what this server and this team have, and the dialog draws nothing
  else: no Mailchimp without the server's app, no Paste text without a model.

What each service's API offers, and what is still to be checked against a live
account.

## MCP

Paired credentials can stage a CSV or XLSX upload, pasted text, a saved Documents
spreadsheet, a Mailchimp audience or LinkedIn connections in the selected team. The person
opens the provider sign-in address and approves access there. The import
tracks its owner, the pinned source version, the live CRM authority and the
chosen mapping when it writes rows.

HubSpot transfers use the [HubSpot agent connector](../hubspot-sync.md), not Add contacts.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_import_documents_list` | `clients_read` | Find readable spreadsheets and current saved version ids. |
| `nessie_clients_import_source_connect` | `clients_write` | Start Mailchimp or LinkedIn sign-in and return the provider address. |
| `nessie_clients_import_source_get` | `clients_read` | Read the outcome of that sign-in. |
| `nessie_clients_import_source_audiences_list` | `clients_read` | List audiences the completed Mailchimp sign-in can read. |
| `nessie_clients_import_create` | `clients_write` | Stage people from a source after confirming the selected destination. For an upload, pass `filename` and `contentBase64` up to 8 MiB decoded. |
| `nessie_clients_import_get` | `clients_read` | Read the batch, progress and paged receipts. |
| `nessie_clients_import_read_next` | `clients_write` | Continue staging a remote source while the batch is reading. |
| `nessie_clients_import_prepare` | `clients_write` | Detect the worksheet and header row and save a complete suggested mapping. |
| `nessie_clients_import_preview` | `clients_write` | Preview a worksheet and header row or refresh mapping suggestions. |
| `nessie_clients_import_map` | `clients_write` | Save the column mapping. |
| `nessie_clients_import_people_list` | `clients_read` | Review staged people and their source row numbers. |
| `nessie_clients_import_choose` | `clients_write` | Choose the rows to include and a destination list. |
| `nessie_clients_import_confirm` | `clients_write` | Confirm the reviewed import and get its mapping hash. |
| `nessie_clients_import_execute_next_page` | `clients_write` | Run the next page with the confirmed mapping hash. |
| `nessie_clients_import_retry_row` | `clients_write` | Retry an eligible row using its ordinal and the confirmed mapping hash. |
| `nessie_clients_import_cancel` | `clients_write` | Cancel a batch. Completed writes stay in the CRM. |
| `nessie_clients_import_issues_read` | `clients_read` | Read the issues CSV. |

Use `nessie_clients_contactlists_list` to find a list or
`nessie_clients_contactlist_create` to make one before choosing the destination.


## Verification

`pnpm exec turbo run test:customer-imports --filter=@nessie/api` with a
dedicated migrated `DATABASE_URL` runs the list, importer, sign-in and adapter
suites; the adapters run against recorded answers, with no request leaving the
process. The browser walk is in
[client-import-e2e.md](../testing/client-import-e2e.md).
