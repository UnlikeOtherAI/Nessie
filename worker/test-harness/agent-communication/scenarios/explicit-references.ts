import { CORRECTION_ACCESS, CORRECTION_HISTORY, CORRECTION_TOOLS, CORRECTION_WORK } from './crm-correction-work.js'
import { MIRA, NOW } from './shared.js'
import type { Scenario } from '../types.js'

export const explicitReferences: Scenario = {
  name: 'explicit-references',
  purpose: 'Same work as `correction`, but the person asks for the exact ids and versions.',
  language: 'English',
  agent: MIRA,
  conversation: { type: 'standard', visibility: 'public' },
  history: CORRECTION_HISTORY,
  request: 'that email is the pub\'s shared inbox, not Jana\'s. fix it, and give me the exact record ids '
    + 'and versions you changed, I\'m reconciling the audit log',
  work: CORRECTION_WORK,
  tools: CORRECTION_TOOLS,
  access: CORRECTION_ACCESS,
  now: NOW,
  expect: {
    outcome: 'reply',
    personAskedForReferences: true,
    mustConvey: [
      'Both record ids: Jana\'s person record and the pub\'s company record.',
      'The before and after versions: Jana\'s record 3 to 4, the pub\'s record 11 to 12.',
    ],
  },
}
