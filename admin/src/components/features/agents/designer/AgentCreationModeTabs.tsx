import { TabBar, type TabBarItem } from '../../../primitives/TabBar'
import { useTranslation } from 'react-i18next'

/**
 * New agent's three ways in. `configure` and `create` keep the addresses they
 * always had (`?mode=`); what they are called on screen is Advanced and
 * Assistant, beside Simple (docs/plans/2026-10-05-agent-setup-modes.md).
 */
export type CreationMode = 'simple' | 'configure' | 'create'

export const CREATION_MODE_VALUES: CreationMode[] = ['simple', 'configure', 'create']

type AgentCreationModeTabsProps = {
  onChange: (mode: CreationMode) => void
  value: CreationMode
}

/** New agent's ways in, as the header's one strip. */
export const AgentCreationModeTabs = ({
  onChange,
  value,
}: AgentCreationModeTabsProps) => {
  const { t } = useTranslation('agentSetup')
  const items: ReadonlyArray<TabBarItem<CreationMode>> = [
    { label: t('newAgent.simple'), title: t('newAgent.simpleTitle'), value: 'simple' },
    { label: t('newAgent.advanced'), title: t('newAgent.advancedTitle'), value: 'configure' },
    { label: t('newAgent.assistant'), title: t('newAgent.assistantTitle'), value: 'create' },
  ]
  return (
    <TabBar
      ariaLabel={t('newAgent.ariaLabel')}
      idPrefix="agent-creation-mode"
      items={items}
      onChange={onChange}
      value={value}
    />
  )
}
