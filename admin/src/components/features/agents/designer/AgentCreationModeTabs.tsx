import { TabBar, type TabBarItem } from '../../../primitives/TabBar'
import { useTranslation } from 'react-i18next'

export type CreationMode = 'create' | 'configure'

export const CREATION_MODE_VALUES: CreationMode[] = ['create', 'configure']

type AgentCreationModeTabsProps = {
  onChange: (mode: CreationMode) => void
  value: CreationMode
}

/** New agent's two ways in, as the header's one strip. */
export const AgentCreationModeTabs = ({
  onChange,
  value,
}: AgentCreationModeTabsProps) => {
  const { t } = useTranslation('agents')
  const items: ReadonlyArray<TabBarItem<CreationMode>> = [
    { label: t('designer.mode.create'), title: t('designer.mode.createTitle'), value: 'create' },
    { label: t('designer.mode.configure'), title: t('designer.mode.configureTitle'), value: 'configure' },
  ]
  return (
    <TabBar
      ariaLabel={t('designer.mode.ariaLabel')}
      idPrefix="agent-creation-mode"
      items={items}
      onChange={onChange}
      value={value}
    />
  )
}
