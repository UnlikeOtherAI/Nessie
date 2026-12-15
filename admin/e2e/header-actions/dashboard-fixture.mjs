import { createDashboardFixture, dashboardPath, ids } from '../dashboard-designer/fixtures.mjs'

/** The existing real dashboard fixture, including its delete-entitlement branch. */
export const createDashboardHeaderFixture = ({ deleteAllowed = true } = {}) => {
  const fixture = createDashboardFixture()
  return {
    ...fixture, path: dashboardPath,
    respond: async (route, request = route.request()) => {
      if (!deleteAllowed && new URL(request.url()).pathname === `/api/v1/integrations/dashboards/${ids.dashboard}`) {
        return fixture.respond({ ...route, fulfill: options => route.fulfill({ ...options,
          json: { ...options.json, data: { ...options.json.data, viewerCanDelete: false } } }) })
      }
      return fixture.respond(route)
    },
  }
}
