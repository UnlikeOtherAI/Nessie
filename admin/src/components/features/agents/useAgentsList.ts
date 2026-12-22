import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentList } from '../../../facades/agents/hooks'
import { useTabParam } from '../../../navigation/useTabParam'
import { AGENT_LIST_TABS } from './agents-list-tabs'
import { loadAgentsListState, saveAgentsListState } from './agents-list-state'

export const useAgentsList = () => {
  const { t } = useTranslation('agents')
  const [initialState] = useState(loadAgentsListState)
  // `scope` in the URL, seeded from the session ledger: a pasted
  // `/admin/agents?scope=mine` opens on Mine, and arriving with no param
  // restores the tab this reader left on (docs/navigation/overview.md §1, "Tab hosts").
  const [activeTab, setActiveTab] = useTabParam(
    'scope',
    AGENT_LIST_TABS,
    initialState.activeTab,
    { clears: ['cursor', 'direction', 'page', 'trail'] },
  )
  const scope = activeTab
  const list = useAgentList(scope)
  useEffect(() => {
    saveAgentsListState({ activeTab, pageByTab: initialState.pageByTab, pageSize: list.pageSize })
  }, [activeTab, initialState.pageByTab, list.pageSize])
  const tabCopy = (tab: typeof activeTab) => ({
    description: t(`list.tabs.${tab}.description`), empty: t(`list.tabs.${tab}.empty`),
    label: t(`list.tabs.${tab}.label`),
  })

  return { list, scope, setActiveTab, tabCopy }
}
