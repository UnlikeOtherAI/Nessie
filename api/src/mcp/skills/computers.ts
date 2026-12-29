import type { SectionSkill } from './skill.js'

export const computersSkill: SectionSkill = {
  id: 'computers', section: 'computers', title: 'Computers',
  when: 'Find computers, monitor usage, read sessions, manage availability, sharing and conversation leases.',
  scopes: { read: ['coding_sessions_read'], change: ['coding_sessions_execute'] },
  things: [
    'computer `executorId` ← nessie_computers_list',
    'native session `sessionId` ← nessie_computer_sessions_list',
    'conversation lease `leaseId` ← nessie_computers_list with view leases and the Nessie conversation threadId',
  ],
  rules: [
    'Use the directory for access, dev_machines for capacity and drafts for workspace reviews.',
    'Use the monitor for current load and subscription usage. Missing readings are unknown.',
    'Pausing interrupts running work. Sharing changes may end active leases. Only end the person’s own leases.',
    'Sharing applies immediately. Use the delete runner to remove sharing, turn off T3 lists or end a lease.',
    'Pairing, identity checks and access changes that need confirmation stay in Nessie.',
  ],
  elsewhere: [
    { section: 'dev-work', for: 'Tickets and placement' },
    { section: 'coding-sessions', for: 'Page T3 sessions on personal computers with nessie_t3_session_list' },
    { section: 'agents', for: 'Assign computers with nessie_agent_computer_access_set' },
  ],
  toolSetHash: '6759c206e9b291b6',
}
