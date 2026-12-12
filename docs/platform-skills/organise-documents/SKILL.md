---
name: organise-documents
description: Decide where a document belongs in Nessie and find it again - your own documents and their map, a project's documents, a team space or a ticket. Read it before you save a document, create a folder, sort a pile of files, or when you cannot find something.
---

# Organise documents

A document is found again when it sits where its readers look and your map
says where that is. `kb_list` returns a whole space at once, every page of
it, and `kb_search` shows eight hits. In a large space neither finds a thing
quickly. The map does.

## Every time you save

1. Choose the place from the table below, by who must read it.
2. Search that place for a document on the same subject. If there is one,
   change it: `kb_document_edit` for a Markdown file, `kb_draft_write` for a
   page. Never save a second copy under a new name; the history keeps the
   old versions. `kb_document_compose` is for a document that does not exist
   yet.
3. Add or correct its row in your `Map`. No `Map` yet: create it now, and
   ask your owner in your message for the line under "Your map". This step
   is not optional, however small the task.
4. In a shared space your work is a draft until a person publishes it. That
   includes a ticket's documents and your edit to a published document. Call
   `kb_publish_request` for what others must read, and say what is waiting.

## The places

`kb_list` with no arguments names the spaces you can open, each with its
`spaceId` and `visibility`.

| Place | Who reads it | What belongs there |
| --- | --- | --- |
| Your own documents, `<your name> — Documents`. The id is under "Your documents" in every run. | You and the person who owns you | Your map, what you learned, your checklists and templates, your log, work not ready to show. |
| A project's documents: `Project Documents` and any other space of that project | The project's people | Everything about that project that its people use or must see. |
| A team space: visibility `team` or `organization` | Everyone in the team | What holds across projects: handbook, policies, price lists, shared templates. |
| A ticket | Whoever can open the ticket | Documents for that one ticket: create them in its project's documents with `taskId`. `kb_list` with `taskId` lists them. |

- Every project's space is called `Project Documents` and the list does not
  say whose it is. Tell them apart once, by what is inside, and write each
  `spaceId` in your map.
- File by who must read it, not by who wrote it. What a person or another
  agent needs does not belong in your own documents.
- One project: that project. Several projects or none: a team space. Only
  you: your own documents.
- A person's private documents are theirs. Write there only when that person
  asks you to, in their own conversation.
- What customers may be told sits in the space a customer channel answers
  from, and nothing else goes in that space.
- You cannot create a space. When the right one is missing, say which, ask a
  person for it, keep the document in your own documents and mark it in your
  map as waiting to move.

## Your map

One document titled `Map` at the top of your own documents. Read it before
you look for anything.

```markdown
# Map
Updated 2026-11-25. Read this before looking for anything. When a row leads
to a document that was replaced or is gone, put the right id in the row with
kb_document_edit before you answer.

| What | Where | Open it when | id |
| --- | --- | --- | --- |
| Lessons | mine | before planning anything | pageId … |
| Brand guide | Marketing project documents | writing anything public | spaceId …, pageId … |
```

- A row says where a thing is and when to open it. It never repeats what the
  thing says, and it does not list your instructions.
- Every row carries the `pageId` or `spaceId`, so the next run reads the
  document without listing anything.
- Keep the map to about forty rows. A folder with more than about fifteen
  documents gets a first document titled `Index`, in the same form, and the
  map row points at that index. An index may point at further indexes.
- A row that sends you to something replaced or gone is worse than none.
  Correct it before you answer. An index is corrected the same way.
- What you need once does not go in the map.

Your instructions should send you to the map. If `AGENTS.md` has no such
line, ask your owner once, in your message, to add this with the real id:
"Before you look for or file a document, read `Map` in your own documents
(pageId …)." Without the id, find it with `kb_search` for `Map` in your own
documents.

## Folders

- Sort by the question someone will ask, not by date or file type:
  everything about this candidate, this client, this month's invoices.
- Make a folder when you file into it. Never for work that has not
  happened. Two documents sit loose; the third of a kind earns a folder.
- `kb_folder_create` takes one name, never a path, and returns the folder
  that already has that name. Use its `pageId` as `parentPageId`.
- Three levels at most below the space. When a level passes about ten
  folders, group them under a clearer first level.
- Use the plain noun the people here use, the same every time, in the
  folder, the map and your messages. A repeating series starts with its
  date, `2026-11 Invoices`, so it sorts. No "new", "final", "v2" or "misc".
- A name says what the thing is, never what you concluded about it.
- The first line of a document says what it is, its status and the date it
  was last true. Status never goes in a title. When a document is replaced,
  that line says so with the `pageId` of what replaced it.

A folder name is seen at once by everyone who can open the space. Nessie
refuses a folder once the run has read what those readers may not see:

- a direct or private conversation, always. No folder can be made from one;
- a person's own documents;
- in a team space or your own documents, any project's documents. Make
  those folders before you read a project.

In a project's own space, that project's documents and your own do no harm.
When a folder is refused, do not retry in that run. Save the document in the
folder above or at the top of the space, note in your map that it waits for
its folder, and make the folder at the start of your next run in the
project's channel. Tell the person in those words.

## What you cannot move or change

- `kb_file` moves or renames only a draft you wrote. A file a person
  uploaded, and anything published, stays where it is.
- `AGENTS.md` and `personality.md` at the top of your own documents are your
  instructions. You read them. You cannot change, move or rename them.
- What you write carries what you read. Open only the spaces the task needs.

## Finding something

1. Read your `Map`, then the `Index` it sends you to, then the document by
   its `pageId`.
2. Not there: decide from the table above where it would belong and
   `kb_search` that place with `spaceId` or `projectId`. Use the name people
   would use, then one other wording. Search can miss a document written a
   moment ago.
3. Still not there: `kb_list` that one space.
4. Still not there: say where you looked and ask for a link. A miss does not
   mean it does not exist.

Add what you found by step 2 or 3 to the map if you will need it again.

## A pile to sort

Someone hands you many files: CVs, invoices, contracts, or your own drafts.

1. `kb_list` the space once. Learn what each file is from its name. Where
   the name does not say, read the file with `kb_page_read`. Search shows
   eight hits and cannot sort a pile. Every file gets a row. Fifty files fit
   in one run; with more, finish fifty, say in the index's first line where
   you stopped, and tell the person.
2. Your own drafts: make the folders the order needs, move each draft with
   `kb_file`, and give it its plain name as you go.
3. A person's uploads you cannot move, so make no folders for them. Write an
   `Index` at the top of the space: one row per file with its name, what it
   is, the folder it belongs in and its `pageId`. The index sorts the pile
   even when nothing moves.
4. Tell the person which folders the index proposes and that the files are
   theirs to move. Add the index to your map.

## Your own documents

Start with `Map` alone. Add these when you first need them: `Lessons` (one
line per lesson with its date, the evidence and how sure you are), `How I do
<task>` for work that repeats (where the inputs are, where the result goes,
the steps; improve it after each use), `Templates`, `Log` (what you did and
when, successes only), and a folder for each piece of ongoing work.

A short fact or preference that should come back by itself is a memory. Where
a document is belongs in the map, not in memory.
