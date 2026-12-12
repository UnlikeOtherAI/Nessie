# Clients saved replies

Open **Clients → Saved replies** to find reusable replies in team Knowledge
spaces. Open a reply to edit it in Documents. The conversation composer's
**Saved replies** picker inserts the published version. See the
[saved replies contract](../plans/2026-09-28-comms/saved-replies.md) for the
editor, picker and import behavior.

## MCP

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_space_create` | `documents_write` | Create a team-visible Knowledge space in a project the caller can use in the selected team. |
| `nessie_clients_saved_reply_list` | `clients_read` | Search documents labelled `comms-saved-reply` in a team space from `nessie_space_list`. Pass `nextCursor` to continue. |
| `nessie_clients_saved_reply_create` | `clients_write` | Create a labelled Markdown draft in a writable team space. It returns the document address and opens a publication approval for the granting person when they have publication access. Reuse the same `creationKey` UUID to retry. |
| `nessie_clients_saved_reply_update` | `clients_write` | Save a draft edit with the page revision from the list. The person can open the returned document address to publish the edited version. |
| `nessie_clients_saved_reply_import` | `clients_write` | Import a JSON export of up to 1,000 replies and 2,000,000 bytes into a writable team space. Reconcile by source id and content hash. Review drafts in Knowledge. |

The publication request uses the same approval as `nessie_doc_publish`.
A person publishes each version before it becomes available in the picker.
The import uses the same service as **Clients → Saved replies → Import**.
It returns counts for created, updated and unchanged replies. An archived match
or a locally edited reply body stops the import for review in Knowledge.
