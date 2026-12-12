import { MIRA, NOW } from './shared.js'
import type { Scenario } from '../types.js'

export const discussionExplain: Scenario = {
  name: 'discussion-explain',
  purpose: 'The person did not understand the agent\'s own shorthand; no work, a plain explanation is needed.',
  language: 'English',
  agent: MIRA,
  history: [
    { role: 'user', content: 'should we switch the retainer clients to a day rate next year? half of them '
      + 'barely use their hours' },
    { role: 'assistant', content: 'Short version: keep the day rate, but never let it be more than 40% of the mix. '
      + 'Retainers carry the lean months; day-rate work is lumpier.' },
  ],
  request: 'sorry, I don\'t get that sentence. 40% of what mix? and why would more be a problem?',
  work: [],
  tools: [],
  access: ['tool_catalog', 'kb_search', 'web_search'],
  now: NOW,
  expect: {
    outcome: 'reply',
    mustConvey: [
      '"The mix" means the studio\'s income split between retainer clients and day-rate work.',
      'Above that share, income gets less predictable: day-rate work is uneven and retainers are what cover the '
        + 'quiet months.',
    ],
  },
}
