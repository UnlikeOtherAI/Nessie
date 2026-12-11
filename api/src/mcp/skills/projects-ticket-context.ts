import type { SectionSkill } from './skill.js'

/**
 * `projects.ticket-context`: everything about one ticket. The P6 pilot of
 * docs/plans/2026-12-10-mcp-sections-and-skills, and the one workflow skill.
 *
 * Each step was traced in the code before it was written:
 *
 * 1. Find:   `api/src/mcp/tools/task-search.ts:39-56` (the inputs), `:116-134`
 *            (the short card), `:173-177` (`hasMore`, `nextCursor`).
 * 2. Read:   `api/src/mcp/tools/boards.ts:273-327` (`nessie_task_get`), and its
 *            documents at `api/src/mcp/tools/task-documents.ts:20-45`.
 * 3. Comments: `api/src/mcp/tools/task-activity.ts:130-158`.
 * 4. A file: `api/src/mcp/tools/task-activity.ts:353-406`; the list at `:247-271`.
 * 5. A document: `api/src/mcp/tools/documents.ts:182-212` (`nessie_doc_get`);
 *            a withheld link at `api/src/mcp/tools/task-documents.ts:34-44`.
 * 6. Around it: `task-search.ts:52`, `api/src/mcp/tools/task-checklists.ts:15-27`,
 *            `api/src/mcp/tools/task-assignment.ts:15-25`.
 * 7. Add:   `api/src/mcp/tools/task-activity.ts:159-192` (a comment),
 *            `api/src/mcp/tools/document-search.ts:63-97` (finding a page),
 *            `api/src/mcp/tools/task-document-links.ts:40-86` (the link).
 * 8. Person: `api/src/mcp/tools/task-document-links.ts:22-25` and `:77-79`
 *            (`copy_required` links nothing; making the copy is the person's).
 */
export const ticketContextSkill: SectionSkill = {
  id: 'projects.ticket-context',
  section: 'projects',
  title: 'Gather a ticket’s context',
  when: 'Everything about one ticket named by words, id or key: its fields, comments, files and linked documents.',
  scopes: { read: ['boards_read', 'documents_read'], change: ['boards_write', 'documents_read'] },
  things: [
    'ticket `taskId` ← nessie_task_search, nessie_task_get',
    'comment `commentId` ← nessie_task_comment_list · file `attachmentId` ← nessie_task_attachment_list',
    'document `pageId` ← nessie_task_get, nessie_doc_search',
    'epic `parentTaskId` ← nessie_task_search with `isEpic`',
  ],
  links: [
    'ticket → comments, files and linked documents, each read with the ticket’s `taskId`.',
    'ticket → its epic (`parentTaskId`) and the epic’s other tickets: nessie_task_search `parentTaskId`.',
    'document → ticket: nessie_task_document_link_add. A link the person cannot read is left out of the list.',
  ],
  steps: [
    { by: 'agent', text: 'Find it: nessie_task_search with `text` (words of its title, its id or a mirrored key), narrowed '
      + 'by `projectId` or `boardId`. The cards are short; when hasMore is true the list is partial: pass nextCursor as '
      + '`cursor`.' },
    { by: 'agent', text: 'Read it: nessie_task_get `taskId` returns its fields, description, labels, files and comment '
      + 'count, with the linked documents this person may read. documentsNotRead says why none were read.' },
    { by: 'agent', text: 'Comments: nessie_task_comment_list `taskId`, oldest first. A long thread pages: pass nextCursor '
      + 'as `cursor`.' },
    { by: 'agent', text: 'A file: nessie_task_attachment_get `taskId` `attachmentId`. Images and text files come back as '
      + 'contentBase64; other files only as details, downloadable from the ticket in Nessie.' },
    { by: 'agent', text: 'A linked document: nessie_doc_get `pageId`. A page this person cannot read is left out of the '
      + 'list and not counted.' },
    { by: 'agent', text: 'Around it: nessie_task_search `parentTaskId` for an epic’s tickets, nessie_task_checklist_read '
      + '`taskId` for its checklist, nessie_task_assignee_list `taskId` for who can take it.' },
    { by: 'agent', text: 'Add to it (write runner): nessie_task_comment_add `taskId` `body`. To link a page, find it with '
      + 'nessie_doc_search `query`, then nessie_task_document_link_add `taskId` `pageId`.' },
    { by: 'person', text: 'When a link answers copy_required, the person makes a copy from the ticket in Nessie. Nothing '
      + 'is linked until then.' },
  ],
  rules: [
    'A partial list is not the whole: when hasMore is true, page to the end before answering.',
    'documentsNotRead means documents were not read, not that the ticket has none. Say which.',
    'The search lists only tickets this person may read. Do not answer from a look-alike title.',
  ],
  elsewhere: [{ section: 'documents', for: 'Reading a linked page' }],
  toolSetHash: 'b9cc051b9a912c5d',
}
