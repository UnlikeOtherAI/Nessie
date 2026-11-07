import { financeField, mapFinanceScreen, type FinanceSession } from './finance-records'
import type { MockScreen } from './mock-types'

const endingFields: Record<string, { ends: string; count: string; date: string }> = {
  schedule_weekly: { ends: 'select_2148', count: 'input_2149', date: 'input_2150' },
  schedule_yearly: { ends: 'select_2163', count: 'input_2164', date: 'input_2165' },
  schedule_custom: { ends: 'select_2178', count: 'input_2179', date: 'input_2180' },
}

/** Conditional form controls follow the explicit recurrence enum, without discarding drafts. */
export const projectScheduleForm = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const fields = endingFields[id]
  if (!fields) return screen
  const ending = financeField(session, id, fields.ends, 'Never')
  return mapFinanceScreen(screen, node => {
    if (node.id === fields.count && ending !== 'After a number of entries') return null
    if (node.id === fields.date && ending !== 'On a date') return null
    return node
  })
}
