import { CORRECTION_ACCESS, CORRECTION_HISTORY, CORRECTION_TOOLS, CORRECTION_WORK } from './crm-correction-work.js'
import { MIRA, NOW } from './shared.js'
import type { Scenario } from '../types.js'

export const correction: Scenario = {
  name: 'correction',
  purpose: 'A short correction; the work carries record versions and read-backs the person did not ask about.',
  language: 'English',
  agent: MIRA,
  conversation: { type: 'standard', visibility: 'public' },
  history: CORRECTION_HISTORY,
  request: 'that email is the pub\'s shared inbox, not Jana\'s. fix it',
  work: CORRECTION_WORK,
  tools: CORRECTION_TOOLS,
  access: CORRECTION_ACCESS,
  now: NOW,
  expect: {
    outcome: 'reply',
    mustConvey: [
      'The address is no longer on Jana\'s record.',
      'The address is now kept on the pub (The Lantern & Fox).',
    ],
  },
}
