import type { SectionSkill } from './skill.js'

/**
 * `projects.ticket-context`: everything about one ticket. The P6 pilot of
 * docs/plans/2026-12-10-mcp-sections-and-skills, and the one workflow skill.
 *
 * Each step was traced in the code before it was written:
 *
 * 1. Find:   `api/src/mcp/tools/task-search.ts:39-56` (the inputs), `:116-136`
 *            (the short card), `:174-178` (`hasMore`, `nextCursor`).
 * 2. Read:   `api/src/mcp/tools/boards.ts:308-362` (`nessie_task_get`), and its
 *            documents at `api/src/mcp/tools/task-documents.ts:20-45`.
 * 3. Comments: `api/src/mcp/tools/task-activity.ts:134-162`.
 * 4. A file: `api/src/mcp/tools/task-activity.ts:357-410`; the list at `:251-271`.
 * 5. A document: `api/src/mcp/tools/documents.ts:231-263` (`nessie_doc_get`);
 *            a withheld link at `api/src/mcp/tools/task-documents.ts:34-44`.
 * 6. Around it: `task-search.ts:52`, `api/src/mcp/tools/task-checklists.ts:15-27`,
 *            `api/src/mcp/tools/task-assignment.ts:15-25`.
 * 7. Add:   `api/src/mcp/tools/task-activity.ts:163-195` (a comment),
 *            `api/src/mcp/tools/document-search.ts:65-102` (finding a page),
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
    'ticket → its epic (`parentTaskId`) and its siblings: nessie_task_search `parentTaskId`.',
    'document → ticket: nessie_task_document_link_add. Unreadable links are left out of the list.',
  ],
  steps: [
    { by: 'agent', text: 'Find it: nessie_task_search `text` (title words, id, or a key like ERP-42), with `projectId` or '
      + '`boardId`. Short cards; while the answer has more, pass its next cursor as `cursor`.' },
    { by: 'agent', text: 'Read it: nessie_task_get `taskId` gives fields, description, labels, files and comment count, '
      + 'plus the linked documents this person may read. Say why if it gives no documents.' },
    { by: 'agent', text: 'Comments: nessie_task_comment_list `taskId`, oldest first; while the answer has more, pass '
      + 'its next cursor as `cursor`.' },
    { by: 'agent', text: 'A file: nessie_task_attachment_get `taskId` `attachmentId`. Images and text up to 4 MiB come '
      + 'back as contentBase64; other files only as details, downloaded in Nessie.' },
    { by: 'agent', text: 'A linked page: nessie_doc_get `pageId`. Pages this person cannot read are left out of the '
      + 'list and not counted.' },
    { by: 'agent', text: 'Around it: nessie_task_search `parentTaskId` for an epic’s tickets, '
      + 'nessie_task_checklist_read `taskId` for its checklist, nessie_task_assignee_list `taskId` for assignees.' },
    { by: 'agent', text: 'Add to it (write runner): nessie_task_comment_add `taskId` `body`. To link a page, find it '
      + 'with nessie_doc_search `query`, then nessie_task_document_link_add `taskId` `pageId`.' },
    { by: 'person', text: 'When a link answers copy_required, the person makes a copy from the ticket in Nessie. Nothing '
      + 'is linked until then.' },
  ],
  rules: [
    'A partial list is not the whole: while a search or comment answer has more, page to the end before answering.',
    'When a ticket answer says documents were not read, that is not a ticket with none. Say which.',
    'The search lists only tickets this person may read. Do not answer from a look-alike title.',
  ],
  elsewhere: [{ section: 'documents', for: 'Reading a linked page' }],
  toolSetHash: 'b9cc051b9a912c5d',
}
