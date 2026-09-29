import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import type { TaskTypeSummary } from '@nessie/schemas'

import { Icon } from '../primitives/icons'
import { TASK_TYPE_ICON_MARKS } from './task-type-icon-marks'
import { taskTypeName } from './task-type-presentation'

/** A colour the stylesheet may mix; anything else falls back to the text grey. */
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

type TaskTypeMarkProps = {
  className?: string
  type: Pick<TaskTypeSummary, 'color' | 'icon' | 'name' | 'systemNameKey'>
  /** Draw the name beside the mark (the dialog, settings, the filter). */
  withName?: boolean
}

/**
 * The one drawing of a ticket type, wherever one appears — cards, lines, the
 * Backlog, search, the dialog, the board's settings and its filter.
 *
 * The type's icon on a small rounded square: its hex rides in as `--type`
 * and `.admin-type-mark` mixes it into the surface tokens, as a label's does,
 * while the glyph is drawn in `--tx`, so the mark reads on every theme. The
 * colour is never the only signal — a Bug and a Feature differ in shape —
 * and the name is the mark's accessible name and its tooltip. An untyped
 * ticket draws nothing, so callers render this only for a type.
 */
export const TaskTypeMark = ({ className, type, withName = false }: TaskTypeMarkProps) => {
  const { t } = useTranslation('projects')
  const name = taskTypeName(type, t)
  const style = (HEX_COLOR.test(type.color) ? { '--type': type.color } : {}) as CSSProperties
  const mark = (
    <span
      aria-hidden={withName || undefined}
      aria-label={withName ? undefined : name}
      className={['admin-type-mark', withName ? '' : className ?? ''].filter(Boolean).join(' ')}
      data-type-icon={type.icon}
      role={withName ? undefined : 'img'}
      style={style}
      title={withName ? undefined : name}
    >
      <Icon name={TASK_TYPE_ICON_MARKS[type.icon]} size="sm" />
    </span>
  )
  if (!withName) return mark
  return (
    <span className={['admin-type-mark-named', className ?? ''].filter(Boolean).join(' ')}>
      {mark}
      <span className="admin-type-mark-name">{name}</span>
    </span>
  )
}
