// The native wrapper and browser journey share this account/navigation boundary.
import { createCommsFixtures } from '../comms/fixtures.mjs'

export const createTabletNavigationFixtures = () => {
  const clients = createCommsFixtures()
  return {
    respond: (route, request) => {
      if (new URL(request.url()).pathname === '/api/v1/identity/statuses' && request.method() === 'GET') {
        return route.fulfill({ json: { data: [] } })
      }
      return clients.respond(route, request)
    },
  }
}
