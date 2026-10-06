import { useTranslation } from 'react-i18next'

import { nodeThemes } from '../../../lib/workflow-designer/constants'
import type { StepMenuGroup, WorkflowCanvasNodeType } from '../../../lib/workflow-designer/types'
import type { CanvasTool } from '../../../lib/workflow-designer/viewport'
import { Icon, type IconName } from '../../primitives/icons'

/**
 * The tool palette on the canvas's left edge (docs/standards/workflow-designer.md
 * → "Adding a step", "The canvas moves"): first the two pointer tools — the
 * arrow that selects and drags steps, the hand that moves the canvas — then
 * the kinds of step, each a small tile in the colour its steps wear with its
 * name under it; pressing one opens a flyout of that kind's steps beside it.
 * The palette stands on the floor, outside the world layer, so it never
 * scales, and its tiles are 44 px under a finger (`.workflow-palette-item`
 * in `styles.css`).
 */

const KIND_FOR_GROUP: Record<string, WorkflowCanvasNodeType> = {
  agents: 'agent',
  classifier: 'classifier',
  tools: 'tool',
  transform: 'transform',
  trigger: 'trigger',
}

const TOOLS: Array<{ icon: IconName; key: CanvasTool; labelKey: string }> = [
  { icon: 'pointer', key: 'select', labelKey: 'selectTool' },
  { icon: 'hand', key: 'pan', labelKey: 'panTool' },
]

const tileClass = (pressed: boolean) =>
  [
    'workflow-palette-item flex flex-col items-center justify-center gap-1 rounded-md px-1',
    'text-[var(--ink)] transition-colors hover:bg-[var(--surface-inverse-2)]',
    pressed ? 'bg-[var(--surface-inverse-2)]' : '',
  ].join(' ')

export const WorkflowStepPalette = ({
  groups,
  onOpen,
  onToolChange,
  openGroup,
  tool,
}: {
  groups: StepMenuGroup[]
  onOpen: (group: StepMenuGroup, element: HTMLElement) => void
  onToolChange: (tool: CanvasTool) => void
  /** The group whose flyout is open, so its tile reads as pressed. */
  openGroup: string | null
  /** The pointer tool in effect, Space held included. */
  tool: CanvasTool
}) => {
  const { t } = useTranslation('workflows')
  return (
    <div
      aria-label={t('tools')}
      aria-orientation="vertical"
      className="absolute left-3 top-3 flex flex-col gap-0.5 rounded-lg border border-[var(--line)] bg-[var(--surface-inverse)] p-0.5 shadow-[0_1px_2px_var(--scrim-weak)]"
      data-workflow-canvas-control
      role="toolbar"
    >
      {TOOLS.map((entry) => {
        const pressed = tool === entry.key
        return (
          <button
            aria-pressed={pressed}
            className={tileClass(pressed)}
            data-workflow-tool={entry.key}
            key={entry.key}
            onClick={() => onToolChange(entry.key)}
            title={t(entry.labelKey)}
            type="button"
          >
            <span
              className="flex h-7 w-7 items-center justify-center rounded-md"
              style={pressed ? { backgroundColor: 'var(--accent)', color: 'var(--on-accent)' } : undefined}
            >
              <Icon name={entry.icon} size="md" />
            </span>
            <span className="text-[10px] font-medium leading-3">{t(entry.labelKey).replace(/\s*\(.\)$/, '')}</span>
          </button>
        )
      })}

      <span aria-hidden="true" className="mx-2 my-1 h-px bg-[var(--line)]" />

      {groups.map((group) => {
        const theme = nodeThemes[KIND_FOR_GROUP[group.key] ?? 'tool']
        const pressed = openGroup === group.key
        return (
          <button
            aria-expanded={pressed}
            aria-haspopup="menu"
            className={tileClass(pressed)}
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
