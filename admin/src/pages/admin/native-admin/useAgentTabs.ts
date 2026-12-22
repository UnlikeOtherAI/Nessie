import { useAgentsHomeTabs } from '../../../components/features/agents/AgentsHomeTabs'
import type { AdminItem } from '../../../lib/native-admin-presentation'

export function useAgentTabs(): AdminItem {
  const { items, label, pathname, onChange } = useAgentsHomeTabs()
  return {
    id: 'home', kind: 'tabs', label, selected: pathname,
    choices: items.map(item => ({ id: item.value, label: item.label, run: () => onChange(item.value) })),
  }
}
