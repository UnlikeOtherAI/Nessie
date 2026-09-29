import type { TFunction } from 'i18next'
import type { TaskTypeSummary } from '@nessie/schemas'

import { ICONS } from '../../components/primitives/icons'
import type { PageHeaderMenuAction, PageHeaderMenuItem } from '../../components/shared/page-header-action-types'
import { TASK_TYPE_ICON_MARKS } from '../../components/shared/task-type-icon-marks'
import { taskTypeName } from '../../components/shared/task-type-presentation'
import { ALL_TYPES, NO_TYPE, type TypeFilter } from '../../components/features/projects/kanban/board-type-filter'

/**
 * The board's type filter — *show me the bugs* — as a header menu rather than
 * a pinned control. A pinned control is for a picker a menu row cannot stand
 * in for (whose cards, with avatars and a search); a handful of types can be
 * rows. So on a phone the filter folds into More instead of taking the width
 * the board's own name needs, and on a desktop it is a button naming the type
 * the board is narrowed to. Rows are radios over `?type=`; the last one goes
 * to where the types are defined.
 */
export const boardTypeFilterAction = (input: {
  onChange: (next: TypeFilter) => void
  onManage: (() => void) | null
  t: TFunction<'projects'>
  types: readonly TaskTypeSummary[]
  value: TypeFilter
}): PageHeaderMenuAction => {
  const { onChange, onManage, t, types, value } = input
  const selectedType = types.find((type) => type.id === value) ?? null
  const label = selectedType
    ? taskTypeName(selectedType, t)
    : value === NO_TYPE ? t('boardTypeFilter.noType') : t('boardTypeFilter.allTypes')
  const items: PageHeaderMenuItem[] = [
    {
      checked: value === ALL_TYPES,
      id: 'type-filter-all',
      label: t('boardTypeFilter.allTypes'),
      onSelect: () => onChange(ALL_TYPES),
      outlineIcon: ICONS.layers,
    },
    {
      checked: value === NO_TYPE,
      id: 'type-filter-none',
      label: t('boardTypeFilter.noType'),
      onSelect: () => onChange(NO_TYPE),
      outlineIcon: ICONS.minus,
    },
    ...types.map((type) => ({
      checked: value === type.id,
      id: `type-filter-${type.id}`,
      label: taskTypeName(type, t),
      onSelect: () => onChange(type.id),
      outlineIcon: ICONS[TASK_TYPE_ICON_MARKS[type.icon]],
    })),
    ...(onManage
      ? [
          { id: 'type-filter-manage-separator', kind: 'separator' } as const,
          { id: 'type-filter-manage', label: t('boardTypeFilter.manage'), onSelect: onManage },
        ]
      : []),
  ]
  return {
    id: 'board-type',
    items,
    kind: 'menu',
    // The button names what the board is narrowed to, so a narrowed board
    // says so in its own header rather than only inside a menu.
    label,
    // Rows without a heading: the heading would only repeat the label.
    menuStyle: 'sidebar',
    outlineIcon: selectedType ? ICONS[TASK_TYPE_ICON_MARKS[selectedType.icon]] : ICONS.layers,
    priority: 85,
    selected: value !== ALL_TYPES,
    title: t('boardTypeFilter.label'),
  }
}
