import { useTranslation } from 'react-i18next'

import { nodeThemes } from '../../../lib/workflow-designer/constants'
import type { StepMenuGroup, WorkflowCanvasNodeType } from '../../../lib/workflow-designer/types'
import { Icon } from '../../primitives/icons'

/**
 * The palette on the canvas's left edge (docs/standards/workflow-designer.md
 * → "Adding a step"): the kinds of step, each a small tile in the colour
 * its steps wear on the canvas, with its name under it. Pressing one opens a
 * flyout of that kind's steps beside it. It stands on the floor, outside the
 * world layer, so it never scales, and its tiles are 44 px under a finger
 * (`.workflow-palette-item` in `styles.css`).
 */

const KIND_FOR_GROUP: Record<string, WorkflowCanvasNodeType> = {
  agents: 'agent',
  classifier: 'classifier',
  tools: 'tool',
  transform: 'transform',
  trigger: 'trigger',
}

export const WorkflowStepPalette = ({
  groups,
  openGroup,
  onOpen,
}: {
  groups: StepMenuGroup[]
  /** The group whose flyout is open, so its tile reads as pressed. */
  openGroup: string | null
  onOpen: (group: StepMenuGroup, element: HTMLElement) => void
}) => {
  const { t } = useTranslation('workflows')
  return (
    <div
      aria-label={t('addStep')}
      aria-orientation="vertical"
      className="absolute left-3 top-3 flex flex-col gap-0.5 rounded-lg border border-[var(--line)] bg-[var(--surface-inverse)] p-0.5 shadow-[0_1px_2px_var(--scrim-weak)]"
      data-workflow-canvas-control
      role="toolbar"
    >
      {groups.map((group) => {
        const theme = nodeThemes[KIND_FOR_GROUP[group.key] ?? 'tool']
        const pressed = openGroup === group.key
        return (
          <button
            aria-expanded={pressed}
            aria-haspopup="menu"
            className={[
              'workflow-palette-item flex flex-col items-center justify-center gap-1 rounded-md px-1',
              'text-[var(--ink)] transition-colors hover:bg-[var(--surface-inverse-2)]',
              pressed ? 'bg-[var(--surface-inverse-2)]' : '',
            ].join(' ')}
            data-workflow-palette={group.key}
            key={group.key}
            onClick={(event) => onOpen(group, event.currentTarget)}
            title={group.label}
            type="button"
          >
            <span
              className="flex h-7 w-7 items-center justify-center rounded-md"
              style={{ backgroundColor: theme.badgeBackground, color: theme.border }}
            >
              <Icon name={theme.icon} size="md" />
            </span>
            <span className="text-[10px] font-medium leading-3">{group.label}</span>
          </button>
        )
      })}
    </div>
  )
}
