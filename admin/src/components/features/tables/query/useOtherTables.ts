import { useMemo } from 'react'
import { useTablesList } from '../api'
import type { OtherTable } from './fields'

/**
 * The team's other tables this person can see, for "is in another table's
 * column" and for naming one in a sentence. The list is the person's own
 * entitled read, so a project's table they cannot use is not in it.
 */
export const useOtherTables = (tableId: string): OtherTable[] => {
  const list = useTablesList()
  const tables = list.data?.tables
  return useMemo(() => (tables ?? []).filter((table) => table.id !== tableId && !table.deletedAt)
    .map((table) => ({ id: table.id, key: table.key, name: table.name })), [tableId, tables])
}
