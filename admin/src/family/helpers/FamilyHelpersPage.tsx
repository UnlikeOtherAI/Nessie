import { useTranslation } from 'react-i18next'

import { TabBar } from '../../components/primitives/TabBar'
import { QueryState } from '../../components/shared/QueryState'
import { familyViewer } from '../../navigation/family-sections'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/auth-session-context'
import { FamilyPage } from '../shell'
import { AddHelper } from './AddHelper'
import { useFamilyHelpers, YourHelpers } from './YourHelpers'
import './family-helpers.css'

const TABS = ['mine', 'add'] as const

export const FamilyHelpersPage = () => {
  const { t } = useTranslation('family-helpers')
  const { me } = useAuthSession()
  const { parent, supervised } = familyViewer(me)
  const [tab, setTab] = useTabParam('tab', TABS, 'mine')
  const { agents, helpers } = useFamilyHelpers()

  return (
    <FamilyPage
      subtitle={agents.isSuccess ? t('subtitle', { count: helpers.length + 1 }) : undefined}
      title={t('title')}
    >
      <TabBar
        ariaLabel={t('tabs.label')}
        collapse="never"
        idPrefix="family-helpers"
        items={[
          { label: t('tabs.mine'), testId: 'family-helpers-tab-mine', value: 'mine' },
          { label: t('tabs.add'), testId: 'family-helpers-tab-add', value: 'add' },
        ]}
        onChange={setTab}
        value={tab}
      />
      <div aria-labelledby={`family-helpers-tab-${tab}`} id={`family-helpers-tabpanel-${tab}`} role="tabpanel">
        {tab === 'add' ? (
          <AddHelper canAdd={!supervised} onAdded={() => setTab('mine')} />
        ) : (
          <QueryState
            errorLabel={t('error')}
            loadingLabel={t('loading')}
            query={{ isError: agents.isError, isLoading: agents.isPending, refetch: agents.refetch }}
          >
            {() => <YourHelpers helpers={helpers} parent={parent} />}
          </QueryState>
        )}
      </div>
    </FamilyPage>
  )
}
