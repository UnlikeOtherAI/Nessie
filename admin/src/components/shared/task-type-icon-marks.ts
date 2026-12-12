import type { TaskTypeIcon } from '@nessie/schemas'

import type { IconName } from '../primitives/icons'

/**
 * The drawing each ticket-type mark wears. `TASK_TYPE_ICONS` (@nessie/schemas)
 * names meanings, not drawings, because the schema package cannot see the icon
 * library and a meaning survives a change of drawing; this table is the one
 * place a meaning becomes a drawing. It is exhaustive by type, so a new mark
 * fails to compile rather than drawing nothing.
 */
export const TASK_TYPE_ICON_MARKS = {
  bug: 'debug',
  feature: 'sparkles',
  epic: 'zap',
  task: 'squareCheck',
  story: 'bookmark',
  chore: 'tools',
  improvement: 'trendingUp',
  question: 'circleHelp',
  risk: 'shieldAlert',
  research: 'flaskConical',
  design: 'penTool',
  release: 'rocket',
} as const satisfies Record<TaskTypeIcon, IconName>
