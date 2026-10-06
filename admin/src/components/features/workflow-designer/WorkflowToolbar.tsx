import { useNavigate } from 'react-router-dom'
import { pageHeaderRenderProps } from '../../shared/screen-bar-actions'
import { useTranslation } from 'react-i18next'
import { ResponsivePageHeader, type PageHeaderAction } from '../../shared/ResponsivePageHeader'
import type { ToolbarAction, ToolbarMenuItem } from '../../../lib/workflow-designer/types'

type WorkflowToolbarProps = {
  onMenuItemClick: (item: ToolbarMenuItem) => void
  toolbarActions: ToolbarAction[]
}

// The designer's source menus use the same overflowable action model as every
// other header. Each category remains a menu, and its creation shortcut stays
// first, but low-priority categories now move into More when the canvas narrows.
export const WorkflowToolbar = ({ onMenuItemClick, toolbarActions }: WorkflowToolbarProps) => {
  const navigate = useNavigate()
  const { t } = useTranslation('workflows')
  const actions: PageHeaderAction[] = toolbarActions.map((action, index) => ({
    icon: action.icon,
    id: action.key,
    items: [
      ...(action.createItem ? [{
        icon: action.createItem.icon,
        id: `${action.key}:${action.createItem.key}`,
        label: t(action.createItem.key === 'new-trigger' ? 'newTrigger' : action.createItem.key === 'new-tool' ? 'newTool' : 'newAgent'),
        onSelect: () => onMenuItemClick(action.createItem!),
      }] : []),
      ...action.items.map((item) => ({
        icon: item.icon,
        id: `${action.key}:${item.key}`,
        label: item.key === 'transform' ? t('transform') : action.key === 'trigger' ? t(`triggerType.${item.key}`, { defaultValue: item.label }) : item.meta === 'safe' ? `${item.label} — ${t('safe')}` : item.meta === 'restricted' ? `${item.label} — ${t('restricted')}` : item.meta === 'Reshape an earlier step output (JMESPath)' ? `${item.label} — ${t('transformMeta')}` : item.meta ? `${item.label} — ${item.meta}` : item.label,
        onSelect: () => onMenuItemClick(item),
      })),
      ...(action.items.length === 0 ? [{
        disabled: true,
        id: `${action.key}:empty`,
        label: t(action.key === 'trigger' ? 'noTriggersShort' : action.key === 'tools' ? 'noTools' : action.key === 'agents' ? 'noAgents' : 'noItems'),
        onSelect: () => undefined,
      }] : []),
    ],
    kind: 'menu',
    label: t(action.key === 'trigger' ? 'triggers' : action.key === 'tools' ? 'tools' : action.key === 'transform' ? 'transform' : action.key === 'classifier' ? 'classifier' : 'agents'),
    priority: 100 - index,
    title: t(action.key === 'trigger' ? 'allTriggers' : action.key === 'tools' ? 'allTools' : action.key === 'transform' ? 'deterministicConverter' : action.key === 'classifier' ? 'classify.toolbarSection' : 'topLevelAgents'),
  }))

  return <ResponsivePageHeader {...pageHeaderRenderProps(actions, navigate)} title={t('addWorkflowNode')} titleTone="section" />
}
