import type { SectionSkill } from './skill.js'

export const devWorkSkill: SectionSkill = {
  id: 'dev-work', section: 'dev-work', title: 'Dev · Work and CI',
  when: 'Check tickets, logs, token use, placement, environments, GitHub CI and Builderella fleets.',
  scopes: { read: ['coding_sessions_read'], change: ['coding_sessions_execute'] },
  things: [
    'ticket `taskId` ← nessie_dev_work_list',
    'T3 link `sessionId` ← nessie_dev_work_get',
    'computer `pinnedMachineId` ← nessie_dev_placement_get',
    'registration `environmentId` and connection `instanceId` ← nessie_dev_environments_list',
  ],
  rules: [
    'Read a ticket before its log. Missing counters are unknown. Incomplete usage is a lower bound.',
    'A pin overrides the platform even while the computer is offline. Placement changes need board edit access.',
    'Registering a connection also grants preapproved team agents access. Use the delete runner to disconnect.',
    'For GitHub CI check the connection, search repositories, then read pull requests for selected repositories.',
    'The person opens the Builderella controller and confirms build stops in Nessie.',
  ],
  elsewhere: [
    { section: 'computers', for: 'Availability and computer settings' },
    { section: 'builds', for: 'Build details' },
    { section: 'coding-sessions', for: 'Organise sessions and preview model preferences' },
  ],
  toolSetHash: '654efe598fc22668',
}
