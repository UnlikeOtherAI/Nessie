import type { SectionSkill } from './skill.js'

export const clientsFollowupsSkill: SectionSkill = {
  id: 'clients-followups',
  section: 'clients-followups',
  title: 'Clients · Follow-ups',
  when: 'Search CRM targets and list, read, create, update, complete or remove client follow-up tasks.',
  scopes: { read: ['clients_read'], change: ['clients_write'] },
  things: [
    'follow-up `taskId` ← nessie_clients_task_list, nessie_clients_task_create',
    'CRM reference `clientReference` ← nessie_clients_task_search',
    'assignee `assigneeUserId` ← nessie_clients_task_people',
  ],
  rules: [
    'Find the target CRM reference with nessie_clients_task_search before creating a follow-up.',
    'Find eligible owners with nessie_clients_task_people.',
    'Use a stable caller-generated `requestId` on nessie_clients_task_create for safe retries.',
  ],
  elsewhere: [
    { section: 'clients-crm', for: 'CRM records behind follow-ups' },
    { section: 'clients-inbox', for: 'Customer conversations' },
    { section: 'projects', for: 'Project board tickets' },
  ],
  toolSetHash: '1a8b4c3213925c33',
}
