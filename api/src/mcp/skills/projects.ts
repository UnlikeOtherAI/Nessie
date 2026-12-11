import { TICKET_DOCUMENT_LINK } from '@nessie/schemas'

import type { SectionSkill } from './skill.js'

export const projectsSkill: SectionSkill = {
  id: 'projects',
  section: 'projects',
  title: 'Projects and tickets',
  when: 'Find projects, boards and tickets; read and change tickets, comments, files, checklists, labels and types.',
  scopes: { read: ['boards_read'], change: ['boards_write', 'documents_read'] },
  things: [
    { kind: 'project', text: '`projectId` ← nessie_project_list' },
    { kind: 'board', text: '`boardId` ← nessie_board_list · column `columnId` ← nessie_board_get' },
    { kind: 'ticket', text: '`taskId` ← nessie_task_search, nessie_task_create' },
    'epic `parentTaskId` ← nessie_task_search with `isEpic`, nessie_board_get · '
      + 'epic alias `parentTicketId` ← nessie_task_create',
    'ticket type `typeId` ← nessie_task_type_list · label `labelIds` ← nessie_label_list',
    'comment `commentId` ← nessie_task_comment_list · file `attachmentId` ← nessie_task_attachment_list',
    'assignee `assignee` ← nessie_task_assignee_list',
    { kind: 'document', text: '`pageId` ← nessie_task_get, nessie_doc_search' },
  ],
  links: [
    { link: TICKET_DOCUMENT_LINK, via: 'nessie_task_get, nessie_task_document_link_add' },
  ],
  rules: [
    'nessie_board_get lists a board’s columns, types and epics and no tickets: find tickets with nessie_task_search. '
    + 'Its cursor works only for this connection.',
    'Mirrored tickets (Linear, Jira, GitHub, Trello): nessie_task_update and nessie_task_move push the change there '
      + 'or are refused; a ticket nessie_task_create makes on a mirrored board exists in Nessie only.',
    'Labels and ticket types belong to one board: use the ticket’s board’s ids. nessie_task_update `labelIds` '
      + 'replaces the whole set.',
    'nessie_task_document_link_add also needs `documents_read`. When the ticket’s project cannot read the '
      + 'document, nothing is linked and the person makes a copy from the ticket in Nessie.',
    'Removals use the delete runner. nessie_task_delete deletes a native ticket and its comments for good; a '
      + 'removed file stays downloadable.',
  ],
  elsewhere: [
    { section: 'documents', for: 'Documents a ticket links to' },
    { section: 'clients-inbox', for: 'Tickets made from customer conversations (nessie_clients_conversation_tickets_list)' },
  ],
  toolSetHash: 'fae65b9b71f6494f',
}
