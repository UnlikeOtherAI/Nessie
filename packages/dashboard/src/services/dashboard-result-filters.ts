import { DashboardPresentationSchema } from '@nessie/schemas'

export const applyPresentationFilters = (
  dataset: import('@nessie/schemas').DashboardDataset,
  sourceId: string,
  presentation: unknown,
) => {
  const parsed = DashboardPresentationSchema.parse(presentation ?? {})
  const filters = parsed.filters.filter((filter) => filter.sourceId === sourceId)
  if (filters.length === 0) return dataset
  // Values are scalar cells validated in the delta. Exact comparison avoids
  // implicit parsing ("01" never becomes 1) and makes a filter auditable.
  return {
    ...dataset,
    rows: dataset.rows.filter((row) => filters.every((filter) =>
      filter.values.some((value) => Object.is(row[filter.column], value)),
    )),
  }
}

