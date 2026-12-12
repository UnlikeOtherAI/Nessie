import { TabBar, type TabBarItem } from '../../../primitives/TabBar'
import { useTranslation } from 'react-i18next'

/**
 * New agent's two ways in. Create is the conversation: say what the agent is
 * for and the Agent Designer drafts it. Advanced is the same draft as fields.
 * Both keep the addresses they always had (`?mode=create|configure`).
 */
export type CreationMode = 'create' | 'configure'

export const CREATION_MODE_VALUES: CreationMode[] = ['create', 'configure']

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
    { label: t('newAgent.create'), title: t('newAgent.createTitle'), value: 'create' },
    { label: t('newAgent.advanced'), title: t('newAgent.advancedTitle'), value: 'configure' },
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
