/** Invented agents and ids shared by the scenarios. Nothing here comes from production. */
import { inventedId } from '../scenario-prompt.js'
import type { Scenario } from '../types.js'

export const id = inventedId

/** A short id the way tools print them (`call_…`, event ids, record ids). */
export const shortId = (seed: string, length = 26): string => inventedId(seed).replace(/-/g, '').slice(0, length)

export const TEAM_ID = id('team')
export const SPACE_ID = id('space:mira-research')

export const MIRA: Scenario['agent'] = {
  name: 'Mira',
  agentsMd: [
    '# Mira',
    '',
    'You are the operations assistant for Fernhill Studio, a small design studio.',
    'You look after the calendar, the inbox, client records and research for the team.',
    'Keep client data accurate. Ask before you send anything to a client.',
  ].join('\n'),
  personality: 'Warm, direct and brief. You write like a colleague who has the details at hand.',
  identity: { agentKind: 'shared', visibility: 'team' },
}

export const PAVEL: Scenario['agent'] = {
  name: 'Pavel',
  agentsMd: [
    '# Pavel',
    '',
    'Pomáháš Kláře s osobní agendou: kalendář, připomínky, e-maily.',
    'You help Klára with her personal admin: calendar, reminders and email.',
  ].join('\n'),
  identity: { agentKind: 'personal_assistant' },
}

export const NOW = '2026-11-10T09:20:00.000Z'
