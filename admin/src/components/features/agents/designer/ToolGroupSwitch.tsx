import { useTranslation } from 'react-i18next'
import type { DesignerToolGroup, DesignerToolOption } from '../../../../facades/designer/tool-catalog'
import { isIncludedWithTicketAccess, isToolEnabled } from '../../../../facades/designer/tool-catalog'
import { Switch } from '../../../primitives/Switch'

/**
 * The switch a tool group's header carries — a whole section, or one of
 * DeepCRM's groups inside one — and the rule it moves rows by.
 */

type GroupSwitchState = boolean | 'mixed'

const canMove = (tool: DesignerToolOption, state: Record<string, boolean>) =>
  !tool.locked && !isIncludedWithTicketAccess(tool, state)

export const groupSwitchState = (
  tools: readonly DesignerToolOption[],
  toolState: Record<string, boolean>,
): GroupSwitchState => {
  const on = tools.filter((tool) => isToolEnabled(tool, toolState)).length
  if (on === 0) return false
  return on === tools.length ? true : 'mixed'
}

/**
 * What pressing a group's switch writes: every row the viewer may move goes
 * on — or off, when each of them already is. For an owner that is the rule an
 * indeterminate checkbox follows (mixed turns on, on turns off); a member moves
 * the standard rows only, and the explicit ones keep their owner's verdict.
 */
export const groupSwitchChanges = (
  tools: readonly DesignerToolOption[],
  toolState: Record<string, boolean>,
): { enabled: boolean; key: string }[] => {
  const movable = tools.filter((tool) => canMove(tool, toolState))
  const enabled = !movable.every((tool) => isToolEnabled(tool, toolState))
  return movable
    .filter((tool) => isToolEnabled(tool, toolState) !== enabled)
    .map((tool) => ({ enabled, key: tool.key }))
}

/**
 * The switch that moves a whole group, with its count beside it: the one
 * control both header levels draw, so a section and a DeepCRM group answer
 * alike.
 */
export const GroupSwitch = ({
  count,
  label,
  onToggle,
  readOnly,
  toolState,
  whole,
}: {
  count: string
  label: string
  onToggle: (toolKey: string, enabled: boolean) => void
  readOnly: boolean
  toolState: Record<string, boolean>
  /** The group as it is, whatever a search left of it. */
  whole: DesignerToolGroup
}) => {
  const { t } = useTranslation('agents')
  const switchState = groupSwitchState(whole.tools, toolState)
  // A locked row can keep the count mixed after every editable tool is on.
  // Announce the next edit, while keeping the actual state of the whole group.
  const changes = readOnly ? [] : groupSwitchChanges(whole.tools, toolState)
  const partial = whole.tools.some((tool) => !canMove(tool, toolState))
  const next = changes[0]
  const switchLabel = !next
    ? t('designer.tools.sectionState', {
      enabled: whole.tools.filter((tool) => isToolEnabled(tool, toolState)).length,
      section: label,
      total: whole.tools.length,
    })
    : partial
      ? t(next.enabled ? 'designer.tools.enableEditable' : 'designer.tools.disableEditable', { section: label })
      : t(next.enabled ? 'designer.tools.enableSection' : 'designer.tools.disableSection', { section: label })
  return (
    <span className="ml-auto flex flex-shrink-0 items-center gap-3">
      <span className="text-xs text-[color:var(--tx3)]">{count}</span>
      <Switch
        checked={switchState}
        disabled={!next}
        label={switchLabel}
        onChange={() => {
          for (const change of changes) {
            onToggle(change.key, change.enabled)
          }
        }}
      />
    </span>
  )
}
