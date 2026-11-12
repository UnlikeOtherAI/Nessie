import { DashboardPresentationSchema } from '@nessie/schemas'
import { assertDashboardSourceReadable } from './dashboard-source-access.js'
import { DashboardServiceError, type DashboardContext } from './dashboards.js'

/** Filter labels are published chrome. Predicate values belong to source authoring. */
export const dashboardPresentationForReader = async (context: DashboardContext, stored: unknown) => {
  const presentation = DashboardPresentationSchema.parse(stored)
  const filters = []
  for (const filter of presentation.filters) {
    try {
      await assertDashboardSourceReadable(context, filter.sourceId)
      filters.push(filter)
    } catch (error) {
      if (!(error instanceof DashboardServiceError) || error.httpStatus !== 404) throw error
      // An empty values array is intentionally invalid as an authoring filter.
      // A reader cannot round-trip this display-only representation into a widened query.
      filters.push({ ...filter, values: [] })
    }
  }
  return { ...presentation, filters }
}
