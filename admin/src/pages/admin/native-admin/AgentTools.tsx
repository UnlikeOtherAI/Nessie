import { useState } from 'react'
import { groupKey, toolRowState, useToolPickerGroups, type ToolPickerProps }
  from '../../../components/features/agents/designer/ToolPicker'
import { groupSwitchChanges } from '../../../components/features/agents/designer/ToolGroupSwitch'
import { isToolEnabled, type DesignerToolGroup } from '../../../facades/designer/tool-catalog'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { textField } from './AdminFields'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

export function AgentTools({ frame, groups, query, readOnly = false, toolState, onToggle, footer = [] }:
  ToolPickerProps & { frame: AccountFrame; footer?: AdminItem[] }) {
  const { t, search, setSearch, normalizedQuery, visibleGroups, unfiltered } = useToolPickerGroups(groups)
  const { state } = useAdminList()
  const [opened, expand] = useState(new Set<string>())
  const items = [...frame.items]
  const groupItems = (group: DesignerToolGroup, parent: string) => {
    const whole = unfiltered.get(groupKey(group)) ?? group
    const id = parent + groupKey(group)
    const changes = groupSwitchChanges(whole.tools, toolState)
    const label = group.translationKey ? t('overhaul.toolCategories.' + group.translationKey + '.label') : group.name
    const description = group.descriptionKey ? t(group.descriptionKey)
      : group.translationKey && group.description ? t('overhaul.toolCategories.' + group.translationKey + '.description')
        : group.description
    const enabled = group.tools.filter(tool => isToolEnabled(tool, toolState)).length
    const count = t('designer.tools.enabledCount', { enabled, total: group.tools.length })
    const locked = group.tools.filter(tool => tool.locked).length
    const expanded = !!normalizedQuery || opened.has(id)
    items.push({ id, kind: 'row', label, meta: count, detail: description,
      run: normalizedQuery ? undefined : () => expand(old => {
        const next = new Set(old)
        if (expanded) next.delete(id)
        else next.add(id)
        return next
      }),
      choices: readOnly || !changes.length ? undefined : [{ id: 'toggle',
        label: t(changes[0]?.enabled ? 'designer.tools.enableSection' : 'designer.tools.disableSection',
          { section: label }),
        run: () => { for (const change of changes) onToggle(change.key, change.enabled) } }] })
    if (!expanded) return
    if (!readOnly && locked && group.id?.startsWith('deep-crm-')) items.push({ id: id + '-locked',
      kind: 'notice', label: t('deepCrm.groupOwnerOnly', { count: locked }) })
    if (group.subgroups) for (const child of group.subgroups) groupItems(child, id + '-')
    else for (const tool of group.tools) {
      const { enabled: checked, caption, inert } = toolRowState(tool, toolState, readOnly, t)
      const code = tool.kind === 'builtin' ? tool.key : tool.code
      items.push({ id: 'tool-' + tool.key, kind: 'switchRow', checked, label: tool.label,
        detail: [code, tool.description, tool.projectDelegatedOnly && t('overhaul.projectDelegatedOnly'), caption]
          .filter(Boolean).join('\n'), run: inert ? undefined : () => onToggle(tool.key, !checked) })
    }
  }
  const loading = state({ ...query, isPending: query.isLoading }, t('designer.tools.loadFailed'), 'tools-')
  if (loading) items.push(...loading)
  else if (!groups.length) items.push({ id: 'no-tools', kind: 'empty', label: t('designer.tools.noneRegistered') })
  else {
    items.push(textField('tool-filter', t('designer.tools.search'), search, setSearch))
    if (!visibleGroups.length) items.push({ id: 'none', kind: 'empty',
      label: t('designer.tools.noMatches', { query: search.trim() }) })
    for (const group of visibleGroups) groupItems(group, 'section-')
  }
  return <AdminContent {...frame} items={[...items, ...footer]} />
}
