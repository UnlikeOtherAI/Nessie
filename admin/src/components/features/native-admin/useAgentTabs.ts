import { useAgentsHomeTabs } from '../agents/AgentsHomeTabs'
import type { AdminItem } from './screen'

export function useAgentTabs(): AdminItem {
  const { items, label, pathname, onChange } = useAgentsHomeTabs()
  return {
    id: 'home', kind: 'tabs', label, selected: pathname,
    choices: items.map(item => ({ id: item.value, label: item.label, run: () => onChange(item.value) })),
  }
}
