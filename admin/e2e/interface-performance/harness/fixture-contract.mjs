// Committed synthetic fixture identities only. A real API fixture must publish
// its generated IDs and row counts, never its token, URL credentials or bodies.
export const fixtureContract = Object.freeze({
  version: 1,
  timestamp: '2026-10-16T09:00:00.000Z',
  roles: ['member', 'admin'],
  teams: ['performance-primary', 'performance-independent'],
  authorization: ['selected-team', 'restricted-readable', 'restricted-denied', 'uoa-subject'],
  scales: {
    threads: { rows: [1, 25], historyPages: [1, 5, 20], events: ['hidden-newest', 'timestamp-ties'] },
    documents: { pages: [100, 1000], revisions: [1, 20], variants: ['draft', 'published', 'restricted'] },
    boards: { cards: [50, 500], events: [1, 100], variants: ['default', 'explicit', 'sprint', 'epic', 'run-derived'] },
    shell: { products: [1, 20], largeNewsArticles: [1, 100], idleMs: 60_000 },
    pagination: { installations: 137, workflows: 137, spaces: 237 },
  },
})

export const validateScenario = (scenario) => {
  if (!/^perf-\d{2}-[a-z0-9-]+$/.test(scenario.id)) throw new Error('Scenario needs a unique perf-NN-name id')
  if (!/^PERF-\d{2}$/.test(scenario.ticket)) throw new Error('Scenario needs its PERF-NN owner')
  if (!['mock-http', 'real-api'].includes(scenario.fixtureMode)) throw new Error('Scenario must declare its fixtureMode')
  if (typeof scenario.prepare !== 'function' || typeof scenario.run !== 'function') {
    throw new Error('Scenario must provide prepare and run functions')
  }
  for (const [name, minimum] of [['samples', 1], ['warmups', 0]]) {
    if (scenario[name] !== undefined && (!Number.isInteger(scenario[name]) || scenario[name] < minimum)) {
      throw new Error(`Scenario ${name} must be an integer >= ${minimum}`)
    }
  }
  return scenario
}
