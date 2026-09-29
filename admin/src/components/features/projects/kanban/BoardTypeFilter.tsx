import { useTranslation } from 'react-i18next'
import type { TaskTypeSummary } from '@nessie/schemas'

import { taskTypeName } from '../../../shared/task-type-presentation'
import { ALL_TYPES, NO_TYPE, type TypeFilter } from './board-type-filter'
import { TaskTypeMenu, type TaskTypeMenuOption } from './TaskTypeMenu'

type BoardTypeFilterProps = {
  /** One square mark in the single-column header, as the assignee filter does. */
  compact?: boolean
  /** Board → Settings → Types, the last row. */
  manageHref: string | null
  onChange: (next: TypeFilter) => void
  types: readonly TaskTypeSummary[]
  value: TypeFilter
}

/**
 * Narrow the board to one kind of ticket — the control types exist to serve.
 * *All types*, *No type*, then each of the board's types with its mark, and
 * *Manage types…* to where they are defined. Drawn only when the board has a
 * type; the host decides that.
 */
export const BoardTypeFilter = ({ compact = false, manageHref, onChange, types, value }: BoardTypeFilterProps) => {
  const { t } = useTranslation('projects')
  const options: TaskTypeMenuOption[] = [
    { glyph: 'layers', label: t('boardTypeFilter.allTypes'), value: ALL_TYPES },
    { glyph: 'minus', label: t('boardTypeFilter.noType'), value: NO_TYPE },
    ...types.map((type) => ({ label: taskTypeName(type, t), type, value: type.id })),
  ]
  return (
    <div className={compact ? 'w-fit' : 'w-[min(13rem,100%)]'} data-board-type-filter>
      <TaskTypeMenu
        ariaLabel={t('boardTypeFilter.label')}
        compact={compact}
        manage={manageHref ? { href: manageHref, label: t('boardTypeFilter.manage') } : null}
        onChange={onChange}
        options={options}
        // It stands in the header's action row, so it takes the action height
        // from the same token rather than `admin-input`'s own padding box.
        triggerClassName="admin-page-custom-action"
        value={value}
      />
    </div>
  )
}
