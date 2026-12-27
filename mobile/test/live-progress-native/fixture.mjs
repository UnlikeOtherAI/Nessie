// Settings › Notifications › Live progress for the installed app: three pieces of work on the phone, which Stop and
// the switch take away. `tablet-native/server.mjs` asks this before its other data.
const LIST = '/api/v1/messaging/live-progress'
const now = '2026-12-26T21:00:00.000Z'

const row = (index, ticketCount, content) => ({
  id: `1e000000-0000-4000-8000-00000000000${index}`, agentName: 'Tabitha', ticketCount, startedAt: now, changedAt: now,
  path: '/channels',
  content: { parts: 'steps', title: null, detail: null, detailKey: null, done: 0, total: 0, fraction: 0,
    stepDone: null, stepTotal: null, stepUnit: null, ...content },
})

export function createLiveProgressFixture() {
  let allowed = true
  let rows = [
    row(1, 0, { state: 'working', title: 'Release 2.4', detail: 'Translate the guides', done: 4, total: 8,
      fraction: 0.55, stepDone: 17, stepTotal: 41, stepUnit: 'languages' }),
    row(2, 5, { state: 'working', parts: 'tickets', detail: 'Fix the login page', done: 2, total: 5, fraction: 0.4 }),
    row(3, 1, { state: 'waiting', title: 'Check the March totals', detail: 'Review', detailKey: 'review',
      fraction: 0.66 }),
  ]
  return {
    /** The person's record with the switch as it was last set. */
    describe: me => ({ ...me, user: { ...me.user,
      preferences: { ...me.user.preferences, pushLiveProgress: allowed } } }),
    /** Null for everything that is not live progress. */
    respond(route) {
      const request = route.request()
      const { pathname } = new URL(request.url())
      if (request.method() === 'PATCH' && pathname === '/api/auth/me/preferences') {
        allowed = request.postDataJSON()?.pushLiveProgress ?? allowed
        if (!allowed) rows = []
        return null
      }
      if (request.method() === 'GET' && pathname === LIST) return route.fulfill({ json: { data: rows } })
      const stopped = request.method() === 'POST' && pathname.match(/\/live-progress\/([^/]+)\/stop$/)?.[1]
      if (!stopped) return null
      rows = rows.filter(({ id }) => id !== stopped)
      return route.fulfill({ json: { data: { stopped: 1 } } })
    },
  }
}
