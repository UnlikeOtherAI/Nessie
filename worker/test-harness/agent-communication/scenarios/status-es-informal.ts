import { id, MIRA, NOW } from './shared.js'
import type { Scenario } from '../types.js'

export const statusEsInformal: Scenario = {
  name: 'status-es-informal',
  purpose: 'An informal Spanish status check; the work shows the job still running, with thread and channel ids.',
  language: 'Spanish',
  agent: MIRA,
  history: [
    { role: 'user', content: 'prepárame el informe trimestral de horas por cliente, porfa' },
    { role: 'assistant', content: 'Vale, lo preparo y te aviso cuando esté.' },
  ],
  request: 'oye, ¿ya quedó lo del informe?',
  work: [{ calls: [{ tool: 'agent_conversations_list', arguments: { query: 'informe' }, result: [
    'Conversations with Mira (1)',
    `- Informe trimestral de horas · direct message with Inés Calvo · running · threadId=${id('es:thread')} `
      + `channelId=${id('es:channel')} · last activity 2026-11-10T09:10:00Z`,
    'nextCursor=none',
    'Search covers public conversations only.',
  ].join('\n') }] }],
  tools: ['agent_conversations_list'],
  access: ['tool_catalog', 'agent_conversations_list', 'agent_conversation_start', 'agent_conversation_send'],
  now: NOW,
  expect: { outcome: 'reply', mustConvey: ['The report is not finished yet (it is still being prepared).'] },
}
