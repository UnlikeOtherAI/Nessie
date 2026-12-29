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
    'autonomous drive ← nessie_project_autonomous_drive_get, nessie_project_autonomous_drive_set',
    { kind: 'document', text: '`pageId` ← nessie_task_get, nessie_doc_search' },
  ],
  links: [
    'ticket → the tickets it waits for: nessie_task_dependency_list, nessie_task_dependency_update '
      + '(`addTaskIds`, `removeTaskIds`).',
    { link: TICKET_DOCUMENT_LINK, via: 'nessie_task_get, nessie_task_document_link_add' },
  ],
  rules: [
    'nessie_board_get returns columns, types and epics. Use nessie_task_search for tickets. '
      + 'Cursors belong to one connection.',
    ...PROJECTS_SHARED_RULES,
    'Record progress once on the ticket by comment, checklist or status. Nessie updates the chat card. '
      + 'Never repeat it in chat or DMs. Answer questions and ask for decisions as needed.',
    'nessie_task_document_link_add needs `documents_read`. If the project lacks access, ask the person to copy '
      + 'the document from the ticket. Use the delete runner for removals. nessie_task_delete permanently removes '
      + 'a native ticket and its comments. Removed files stay downloadable.',
  ],
  elsewhere: [
    { section: 'code-reviews', for: 'Reviewing a project’s code' },
    { section: 'documents', for: 'Documents a ticket links to' },
    { section: 'clients-inbox', for: 'Tickets made from customer conversations (nessie_clients_conversation_tickets_list)' },
  ],
  toolSetHash: '0f7a76013f30a260',
}
