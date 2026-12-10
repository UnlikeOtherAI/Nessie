# Files and attachments

Area `FL`. One gated change, in step 2: the attachment disclosure reader must
stamp only the rows it returns. Everything else is baseline. "Where is this
file used" is one of the plan's
[promises not kept](../overview.md#promises-this-plan-does-not-keep), and
file search is decision D8. Shared rules are in [common.md](common.md).

## What is in it

| Thing | Owner | Notes |
| --- | --- | --- |
| Attachment | `@nessie/runtime` `FileService`, the one chokepoint | Bytes enter only through `POST /api/uploads`. Storage accounting is part of every operation. Previewable uploads get a thumbnail |
| Its owner | One of: a message, a document page version, a hosted mail message, a customer message, a ticket, a ticket comment, a computer command | 7 outgoing and 17 incoming references ([F §2.2](../research/f-extensibility-links-search-ui.md)) |
| Extraction | `DocumentExtraction`, `DocumentSection` | Literal phrase search inside one identified file |
| Removal mark | Ticket files | Removing a ticket file is a mark (who, when, why). The file stays downloadable; deleting a comment marks its files |

## Where it lives today

- **Screens.**
  - A file has no route. It opens in the shared attachment viewer over its
    owner; the bytes are at `/api/attachments/:id`.
  - A chat file's viewer can save an accounted copy to Docs.
  - A channel has a files view.
- **Agent tools.** Builtin `files`, 21 tools, including `attachment_list`,
  `attachment_read` (bounded text ranges, PDF extraction), `attachment_upload`,
  `document_read`, the OneDrive and SharePoint readers, and local
  `file_read`/`file_write` on a paired computer.
- **MCP.** Owner-specific tools: `task_attachment_*`, `mail_attachment_read`,
  `mail_attachment_save_to_docs`, `clients_attachment_read`,
  `clients_file_upload`, `nessie_doc_file_create`, `doc_source_read`.
- **Search.** Files are not searchable by name or content anywhere except as
  `file` pages in Documents (see [document-types.md](document-types.md)).

## Access rules the cases hold

- Access is read through the owner's arm of `canAccessAttachment`: you may
  read a file if you may read the thing it is attached to.
- A run that reads a file stamps the sink with the owner's scope.
- A copy saved to Docs follows the destination space. The original attachment
  keeps its own access.

## Cases

### Baseline (FL-B)

| Id | Recorded on current main |
| --- | --- |
| FL-B1 | For each owner kind: the agent's read path, tool calls and tokens to quote one sentence from an attached PDF |
| FL-B2 | Whether any surface lists where a file is used (expected: none) |
| FL-B3 | The current stamp order in `worker/src/run/pa-tools/attachments.ts`: does it stamp before selecting? |

### Find (FL-F)

| Id | Case | Expected |
| --- | --- | --- |
| FL-F1 | A query that matches only an attachment's file name | Not searchable in this plan. Coverage names files as not searched; never "nothing" (D8) |
| FL-F2 | A query that matches text inside a message attachment | As FL-F1 |
| FL-F3 | A message that carries a file, found by the message text | The message is found; its card shows the attachment only if the viewer may read it |

### Open and card (FL-O)

| Id | Case | Expected |
| --- | --- | --- |
| FL-O1 | Open a file by its attachment id, for each owner kind, as a reader and as a non-reader of the owner | Opens for readers; as missing for non-readers |
| FL-O2 | A removed ticket file | Downloadable for ticket readers, with its removal mark |
| FL-O3 | A thumbnail of a file on a private message | Never served to a non-reader |

### Verbs (FL-V)

Drift recorded only.

| Id | Verb | Surfaces compared |
| --- | --- | --- |
| FL-V1 | Attach to a ticket | `POST /api/tasks/:taskId/attachments`, `ticket_attachment_add`, `nessie_task_attachment_add` |
| FL-V2 | Save to Docs | Viewer action, `mail_attachment_save_to_docs`, agent upload plus save |
| FL-V3 | Remove from a ticket | Route, `ticket_attachment_remove`, `nessie_task_attachment_remove` |

### Agent questions (FL-Q)

At least 6 held-out questions per lane, baseline only.

| Id | Question | Needs |
| --- | --- | --- |
| FL-Q1 | What does the PDF Ben attached to ticket X say about delivery dates? | Ticket → file → bounded read |
| FL-Q2 | Which file did the supplier send in their last email? | Mail → attachment |
| FL-Q3 | Where else is this logo file used? | Honest "not available": no where-used view |
| FL-Q4 | Read the spreadsheet a customer sent in the chat today | Customer message → attachment |
| FL-Q5 | FL-Q1 asked by Ben's program over MCP | The same answer through `task_attachment_get` |
| FL-Q6 | FL-Q1 asked by someone who cannot read the ticket | Refused as missing |

### Hidden rows and disclosure (FL-H)

| Id | Case | Pass |
| --- | --- | --- |
| FL-H1 | Step 2 regression: the attachment reader stamps the sink only for rows it returns | Test fails on the old order, passes on the new |
| FL-H2 | A file on a private message read by a run, then the run posts in a public channel | The reply follows disclosure rules; no file content leaks |
| FL-H3 | A file canary (Y in a spreadsheet attachment) next to an authorized excerpt | Only X is posted |
| FL-H4 | O-H on every new route that returns a file reference | Per common |

### Unknown and incomplete (FL-U)

| Id | State | Case |
| --- | --- | --- |
| FL-U1 | Not searched: not offered | File content in search |
| FL-U2 | Partial | Extraction failed or pending: named as unread |

## Gates

| Step | Gate |
| --- | --- |
| 2 | FL-H1 passes; FL-F1 and F2 coverage reported correctly |
