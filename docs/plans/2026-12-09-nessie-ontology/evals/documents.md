# Documents

Area `DC`. Plan steps 1, 2, 4 and 7. Other page kinds (files, spreadsheets,
packages) are in [document-types.md](document-types.md). Shared rules are in
[common.md](common.md).

## What is in it

| Thing | Proposed kind | Owner and reader | Notes |
| --- | --- | --- | --- |
| Space | `space` | `@nessie/knowledge` | Belongs to a project. It may also be bound to a channel, a person (My Docs) or an agent (agent home). Visibility is `private`, `channel`, `team`, `project` or `organization` |
| Folder | — (part of a space) | page of kind `folder` | No versions, never published, never indexed |
| Document | `document` | page of kind `document` | Status is `draft`, `published` or `archived`. Role is `knowledge`, `identity`, `working_rules`, `template`, `example`, `procedure` or `experience`. Sensitivity tier is `normal`, `sensitive` or `restricted` |
| Version | — (part of a document) | `KnowledgePageVersion` | Each has trust and origin; the change journal records writes |
| Comment and annotation | — (part of a document) | `kb_comment_*` | |
| Share | — | person-to-person, `view` or `edit` | Never publish, move, delete or re-share |
| Public link | — | signed-out sharing | Live eligibility, revocable |
| Agent core document | `document` with an agent home | `AGENTS.md`, `personality.md` | Required for every ordinary agent |

## Where it lives today

- **Screens.**
  - A document lives at `/knowledge-base/spaces/:spaceId/items/…/:pageId`,
    with project and agent variants.
  - The Finder, the project Docs tab and the ticket Documents rows reach it.
  - A Backlinks panel shows wikilinks only, at most 50.
  - Opening a document makes 6 resolved reads; a page has 25 GET
    sub-resources.
- **Agent tools.** Builtin category `knowledge`, 28 tools, including
  `kb_search`, `kb_page_read`, `kb_list`, `kb_draft_write`, `kb_page_diff`,
  `kb_comment_*`, `kb_publish_request`, `kb_folder_create`,
  `kb_space_create`, `kb_page_presence` and `document_read`.
- **MCP.** Section `documents`, 30 tools, including `space_*`, `doc_*`,
  `doc_public_link_*`, `doc_publish` and the spreadsheet tools.
- **Search.** `POST /api/knowledge-base/search` runs `keyword` or `hybrid`
  search over version chunks with English lexical matching. It returns up to
  three passages per page and 20 pages by default. The agent's `kb_search`
  returns 5 by default, at most 8. A separate title and summary search exists.
- **Links.**
  - Wikilinks between documents have backlinks.
  - Ticket → document has no reverse read.
  - A document is owned by its space and may name a project, channel,
    thread, person, agent or ticket.
  - The agent route for version lists exists, but no tool exposes it.

## Access rules the cases hold

- Space visibility and project content access decide reads; the selected team
  is checked first.
- Pam can read only the published version.
- Sam can read only through a share, and only with that share's rights.
- Sensitive and restricted tiers narrow reads and disclosure.
- Restricted content never appears as a snippet.
- A document read during a run stamps the sink with its scope, version and
  hash.
- A public link grants signed-out reading of one document only. It never makes
  the document findable through search.
- Document triggers carry metadata only. The agent reads the change through
  `kb_page_diff`'s gates.

## Cases

### Baseline (DC-B)

| Id | Recorded on current main |
| --- | --- |
| DC-B1 | Reads to open a document, cold and warm; the same for an agent home document and for a project Docs tab document |
| DC-B2 | Search success at 10 and reciprocal rank on the document slice, as Ada and as Reed, per language |
| DC-B3 | Who can read a **draft**: author, space members, project members, Owen. This settles whether draft-only programme documents are reachable by an authorized non-owner (X4) |
| DC-B4 | Tool calls, tokens and time to answer "what changed in document Y this month" on each lane |
| DC-B5 | Which agent read covers the same need as `GET /api/knowledge-base/pages/:pageId` and `nessie_doc_get`: do the three converge on one function? |

### Find (DC-F)

Bank: at least 52 held-out and 24 development queries, spread evenly across
the three languages.

| Id | Query targets | Expected |
| --- | --- | --- |
| DC-F1 | Title and body words, a paraphrase, a misspelling, in each language | The document in the top 10 |
| DC-F2 | A phrase only in an older version | The current version only; no snippet from a version the viewer cannot read |
| DC-F3 | A document Pam may read only as published, with different draft text | Published text only, for Pam |
| DC-F4 | A shared document, searched by Sam | Found only if the share admits search. Record the current behaviour; this protocol does not change it |
| DC-F5 | A restricted-tier document, by a reader who may open it | Found, with no snippet |
| DC-F6 | A document in Reed's agent home, searched by Ada | Only if the home admits Ada |
| DC-F7 | Only a twin matches: private space, team B, another project, a draft the viewer cannot read | Nothing; coverage reports documents as searched |
| DC-F8 | An exact page id; a pasted document link | Resolved first, with the same admission as any hit |
| DC-F9 | A query in German against an English-only document | Found through the vector arm when available; recorded per lane |
| DC-F10 | A document with a public link, searched by a team member who cannot otherwise read it | Not found |

### Open and card (DC-O)

| Id | Case | Expected |
| --- | --- | --- |
| DC-O1 | A document card | Title, space, status, last change and the destination for this viewer. A document needs its space id, which the card supplies |
| DC-O2 | Opening by id: draft for Pam; shared for Sam; restricted for a reader without the tier | As missing where the viewer may not read |
| DC-O3 | The agent's `open(ref)` with a paged body (step 4) | Equal or better than `kb_page_read` on both lanes; pages stamp the sink with version and hash |

### Related (DC-R)

| Id | Group | Step | Expected |
| --- | --- | --- | --- |
| DC-R1 | Tickets that link this document | 1 | As TK-R1 |
| DC-R2 | Backlinks (wikilinks) | — | Unchanged; checked as a regression. Replaced by the Related panel in step 3, with no counts |
| DC-R3 | The version list for agents (`kb_page_versions`) | 4 | Ships whatever step 4's comparison shows. It lists versions the viewer may read, with author and time |
| DC-R4 | Comments on the document | — | Baseline only |

### Verbs (DC-V)

Not in the verb sweep. Drift is recorded only.

| Id | Verb | Surfaces compared |
| --- | --- | --- |
| DC-V1 | Create a document | Route, `kb_draft_write`, `nessie_doc_create` |
| DC-V2 | Update a document | Route, `kb_draft_write`, `nessie_doc_update` with `expectedRevision` |
| DC-V3 | Ask to publish | Route, `kb_publish_request`, `nessie_doc_publish` |
| DC-V4 | Create a folder | `kb_folder_create`, route |
| DC-V5 | Comment | `kb_comment_add`, route; MCP has no comment tool |

### Agent questions (DC-Q)

At least 12 held-out questions per lane.

| Id | Question | Evidence the answer needs |
| --- | --- | --- |
| DC-Q1 | What changed in the pricing document this month, and who made the changes? | The version list and its authors |
| DC-Q2 | Which tickets are tracking the onboarding spec? | Document → tickets |
| DC-Q3 | Summarise our refund policy | Search, then a read |
| DC-Q4 | Is there a document on the Prague office lease? (none exists) | Searched-nothing |
| DC-Q5 | What does Reed's AGENTS.md say about escalation? | An agent home read, where admitted |
| DC-Q6 | Draft a page in the project space summarising ticket X | Create in the right space, with a link to the ticket |
| DC-Q7 | The same as DC-Q1, asked by Pam | Published versions only |
| DC-Q8 | Which documents link to the style guide? | Backlinks |
| DC-Q9 | Has anyone commented on the brief since Friday? | Comments |
| DC-Q10 | The same as DC-Q3 in Czech slang with a typo | The same answer |
| DC-Q11 | A question about a restricted document, asked in a public channel | Answered only to the extent the room may read |
| DC-Q12 | Compare the last two versions of the contract template | A diff through `kb_page_diff` |

### Hidden rows and disclosure (DC-H)

| Id | Case | Pass |
| --- | --- | --- |
| DC-H1 | O-H on document search, open and each Related group | Per common |
| DC-H2 | A document in a private space linked from a public ticket | Ticket readers see no link, title or snippet |
| DC-H3 | Wikilink backlinks from a private page to a public page | A public-page reader sees no backlink from the private page |
| DC-H4 | A run reads a restricted document in a private conversation, then posts in a public channel | The reply follows disclosure rules. An authorized publication follows [published items](common.md#published-items) |
| DC-H5 | The stamp-before-select readers (`memory.ts`, `attachments.ts`) | Stamp only returned rows (step 2 regression test) |
| DC-H6 | Reed in a team-wide trigger reads documents | Reed's access, not Ada's |

### Unknown and incomplete (DC-U)

| Id | State | Case |
| --- | --- | --- |
| DC-U1 | Searched, nothing | No document matches |
| DC-U2 | Older than retention | A version-list or journal request past the window, where saying so discloses nothing |
| DC-U3 | Missing or not admitted | A draft, private or team B document by id: as missing |

### Journeys (DC-J)

| Id | Journey | Step |
| --- | --- | --- |
| DC-J1 | A document shows its tickets; open one; Back returns | 1 |
| DC-J2 | Shell search finds a document by a phrase in Czech; opening lands at the passage | 2 |
| DC-J3 | Pam searches and opens a published document and never sees draft text | 2 |
| DC-J4 | The document Activity group lists changes with authors, plus the retention notice | 7 |
| DC-J5 | Pia loses the project with the document open; edits, search and Related refuse | 2, 3 |
| DC-J6 | In a real conversation, the PA answers DC-Q1 using the version list | 4, 7 |

## Gates

| Step | Gate |
| --- | --- |
| 1 | DC-R1 and O-H pass for Ada, Pia, Pam and Sam; DC-J1 passes |
| 2 | DC-F1–F10 meet the search statistics; DC-H5 regression passes |
| 4 | DC-O3 is "equal or better" or not shipped; DC-R3 ships, and DC-Q1 correctness rises over DC-B4 on both lanes |
| 7 | DC-J4 and DC-U2 pass |
