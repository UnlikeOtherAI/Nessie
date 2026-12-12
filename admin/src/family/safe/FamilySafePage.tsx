import { useTranslation } from 'react-i18next'

import { TabBar } from '../../components/primitives/TabBar'
import { QueryState } from '../../components/shared/QueryState'
import { familyViewer } from '../../navigation/family-sections'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyEmptyState, FamilyPage } from '../shell'
import { DocumentsTab } from './DocumentsTab'
import { LoginsTab } from './LoginsTab'
import { SafeKeepers } from './SafeKeepers'
import { useSafeProject } from './useFamilySafe'
import './family-safe.css'

const TABS = ['logins', 'documents', 'people'] as const
const GROWN_UP_TABS = ['logins', 'documents'] as const

export const FamilySafePage = () => {
  const { t } = useTranslation('family-safe')
  const { me } = useAuthSession()
  const { parent, supervised } = familyViewer(me)
  const safe = useSafeProject()
  const tabs: readonly (typeof TABS)[number][] = parent ? TABS : GROWN_UP_TABS
  const [tab, setTab] = useTabParam('tab', tabs, 'logins')
  const projectId = safe.adminProject?.id

  return (
    <FamilyPage subtitle={t(parent ? 'subtitleParent' : 'subtitleGrownUp')} title={t('title')}>
      <QueryState
        errorLabel={t('error')}
        loadingLabel={t('loading')}
        query={{ isError: safe.isError, isLoading: safe.isPending, refetch: safe.refetch }}
      >
        {() => !projectId || supervised ? <FamilyEmptyState body={t('closed')} helper="clip" /> : (
          <>
            <TabBar
              ariaLabel={t('tabs.label')}
              collapse="never"
              idPrefix="family-safe"
              items={tabs.map((value) => ({ label: t(`tabs.${value}`), testId: `family-safe-tab-${value}`, value }))}
              onChange={setTab}
              value={tab}
            />
            <div aria-labelledby={`family-safe-tab-${tab}`} id={`family-safe-tabpanel-${tab}`} role="tabpanel">
              {tab === 'documents' ? <DocumentsTab projectId={projectId} />
                : tab === 'people' && parent ? <SafeKeepers projectId={projectId} />
                  : <LoginsTab projectId={projectId} />}
            </div>
          </>
        )}
      </QueryState>
    </FamilyPage>
  )
}
