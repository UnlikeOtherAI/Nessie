import { PROJECTS_SHARED_RULES, TICKET_DOCUMENT_LINK } from '@nessie/schemas'

import type { SectionSkill } from './skill.js'

export const projectsSkill: SectionSkill = {
  id: 'projects',
  section: 'projects',
  title: 'Projects and tickets',
  when: 'Find projects, boards, tickets, quality readiness checks and remembered engineering corrections.',
  scopes: { read: ['boards_read'], change: ['boards_write', 'documents_read'] },
  things: [
    { kind: 'project', text: '`projectId` ← nessie_project_list, nessie_project_create' },
    { kind: 'board', text: '`boardId` ← nessie_board_list, nessie_board_create · column `columnId` ← nessie_board_get' },
    { kind: 'ticket', text: '`taskId` ← nessie_task_search, nessie_task_create' },
    'epic `parentTaskId` ← nessie_task_search with `isEpic`, nessie_board_get · '
      + 'epic alias `parentTicketId` ← nessie_task_create',
    'ticket type `typeId` ← nessie_task_type_list · label `labelIds` ← nessie_label_list',
    'comment `commentId` ← nessie_task_comment_list · file `attachmentId` ← nessie_task_attachment_list',
    'assignee `assignee` ← nessie_task_assignee_list · eval `evalId` ← nessie_task_evals_read, nessie_task_evals_write '
      + '· correction `thoughtId` ← nessie_corrections_list, nessie_project_quality_readiness_get',
    { kind: 'document', text: '`pageId` ← nessie_task_get, nessie_doc_search' },
  ],
  links: [
    'ticket → the tickets it waits for: nessie_task_dependency_list, nessie_task_dependency_update '
      + '(`addTaskIds`, `removeTaskIds`).',
    { link: TICKET_DOCUMENT_LINK, via: 'nessie_task_get, nessie_task_document_link_add' },
  ],
  rules: [
    'nessie_board_get lists a board’s columns, types and epics and no tickets: find tickets with nessie_task_search. '
    + 'Its cursor works only for this connection.',
    ...PROJECTS_SHARED_RULES,
    'Record meaningful progress once on the ticket. A comment, checklist update or status change is enough. '
      + 'Nessie moves the same chat card and shows 👀 during work. Leave that to Nessie. Never repeat the update '
      + 'in a message, mention or DM. Answer direct questions and ask for decisions when needed.',
    'nessie_task_document_link_add also needs `documents_read`. When the ticket’s project cannot read the '
      + 'document, nothing is linked and the person makes a copy from the ticket in Nessie.',
    'Removals use the delete runner. nessie_task_delete deletes a native ticket and its comments for good; a '
      + 'removed file stays downloadable.',
  ],
  elsewhere: [
    { section: 'code-reviews', for: 'Reviewing a project’s code and importing what it finds' },
    { section: 'documents', for: 'Documents a ticket links to' },
    { section: 'clients-inbox', for: 'Tickets made from customer conversations (nessie_clients_conversation_tickets_list)' },
  ],
  toolSetHash: '554b582a74ee3090',
}
