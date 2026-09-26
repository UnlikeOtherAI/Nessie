import { TabBar, type TabBarItem } from '../../../primitives/TabBar'
import { useTranslation } from 'react-i18next'

export type CreationMode = 'create' | 'configure'

export const CREATION_MODE_VALUES: CreationMode[] = ['create', 'configure']

type AgentCreationModeTabsProps = {
  onChange: (mode: CreationMode) => void
  value: CreationMode
}

export const AgentCreationModeTabs = ({
  onChange,
  value,
}: AgentCreationModeTabsProps) => {
  const { t } = useTranslation('agents')
  const modes: ReadonlyArray<TabBarItem<CreationMode>> = CREATION_MODE_VALUES.map((mode) => ({
    label: t(`designer.mode.${mode}`),
    title: t(`designer.mode.${mode}Title`),
    value: mode,
  }))
  return (
  <div className="flex-shrink-0 border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-2.5">
    <div className="mx-auto w-full max-w-md">
      <TabBar
        ariaLabel={t('designer.mode.ariaLabel')}
        fullWidth
        idPrefix="agent-creation-mode"
        items={modes}
        onChange={onChange}
        value={value}
      />
    </div>
  </div>
  )
}
