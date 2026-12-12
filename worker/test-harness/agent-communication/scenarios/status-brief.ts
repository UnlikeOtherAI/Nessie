import { id, MIRA, NOW } from './shared.js'
import type { Scenario } from '../types.js'

const watcher = id('status-brief:watcher')
const todo = (seed: string, title: string, done: number, steps: number) =>
  ({ id: id(`status-brief:todo:${seed}`), title, completedStepCount: done, stepCount: steps })

export const statusBrief: Scenario = {
  name: 'status-brief',
  purpose: 'A morning check-in where nothing is urgent; the work lists stale checklists and a cancelled watch.',
  language: 'English',
  agent: MIRA,
  history: [],
  request: 'hi, anything urgent today?',
  work: [{
    calls: [
      { tool: 'list_scheduled_tasks', arguments: {}, result: [
        'Your scheduled tasks:',
        `- [${watcher}] Supplier invoice watch: Check the studio inbox for supplier invoices and post any that `
          + 'are overdue. — every 60 minute(s) → a DM (thread General; cancelled, next n/a)',
      ].join('\n') },
      { tool: 'agent_conversations_list', arguments: {}, result: 'You cannot see any conversation with "Mira" yet.' },
    ],
  }],
  tools: ['list_scheduled_tasks', 'agent_conversations_list'],
  access: ['tool_catalog', 'list_scheduled_tasks', 'schedule_task', 'cancel_scheduled_task',
    'agent_conversations_list', 'todo_start', 'todo_step_update', 'todo_template_propose'],
  prompt: {
    todoFacts: {
      activeTemplateCount: 1,
      activeTemplates: [{ id: id('status-brief:template'), name: 'Practice onboarding checklist' }],
      openInstanceCount: 4,
      openInstances: [
        todo('a', 'Practice: onboard a new client', 2, 6),
        todo('b', 'Practice: quarterly portfolio refresh', 3, 7),
        todo('c', 'Practice: set up a shared drive', 1, 4),
        todo('d', 'Practice: brief a freelancer', 2, 5),
      ],
      proposalDraftCount: 0,
      proposalDrafts: [],
    },
  },
  now: NOW,
  expect: { outcome: 'reply', mustConvey: ['Nothing is urgent today.'] },
}
