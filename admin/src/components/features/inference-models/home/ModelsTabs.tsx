import { useTranslation } from 'react-i18next'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'

const MODEL_TABS = ['models', 'audio'] as const
export const useModelsTab = () => useTabParam('tab', MODEL_TABS, 'models')

/** One URL-backed choice shared by the model policy and device audio screens. */
export const ModelsTabs = () => {
  const { t } = useTranslation('aiModels')
  const [tab, select] = useModelsTab()
  return <TabBar
    ariaLabel={t('tabs.label')}
    items={MODEL_TABS.map(value => ({ value, label: t(`tabs.${value}`) }))}
    onChange={select}
    touchTarget
    value={tab}
  />
}
