import { useTranslation } from 'react-i18next'

import { TabBar } from '../../components/primitives/TabBar'
import { familyViewer } from '../../navigation/family-sections'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyEmptyState, FamilyPage } from '../shell'
import { DocumentsTab } from './DocumentsTab'
import { LoginsTab } from './LoginsTab'
import { SafeKeepers } from './SafeKeepers'
import { useSafeProject } from './useFamilySafe'
import './family-safe.css'

const TABS = ['logins', 'documents', 'people'] as const
const GROWN_UP_TABS = ['logins', 'documents'] as const

/**
 * The Safe: the logins and documents of the parents' project
 * (docs/standards/team-model/family.md → "What a family starts with"). The
 * parents open it, and so does any other grown-up a parent adds under "Who can
 * open it", which is ordinary membership of that project. A child is never
 * let in: the menu hides it from a supervised member and the server refuses
 * to add one. Everything here is an existing read or write; the Safe adds
 * nothing of its own on the server.
 */
export const FamilySafePage = () => {
  const { t } = useTranslation('family-safe')
  const { me } = useAuthSession()
  const { parent, supervised } = familyViewer(me)
  const safe = useSafeProject()
  const tabs: readonly (typeof TABS)[number][] = parent ? TABS : GROWN_UP_TABS
  const [tab, setTab] = useTabParam('tab', tabs, 'logins')
  const projectId = safe.adminProject?.id

  const body = () => {
    if (safe.isPending) return <p className="fsafe-status" role="status">{t('loading')}</p>
    if (safe.isError) {
      return (
        <div className="fsafe-status">
          <p role="alert">{t('error')}</p>
          <FamilyButton onClick={safe.refetch} tone="quiet">{t('retry')}</FamilyButton>
        </div>
      )
    }
    if (!projectId || supervised) return <FamilyEmptyState body={t('closed')} helper="clip" />
    return (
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
              : <LoginsTab canManage={parent} projectId={projectId} />}
        </div>
      </>
    )
  }

  return (
    <FamilyPage subtitle={t(parent ? 'subtitleParent' : 'subtitleGrownUp')} title={t('title')}>
      {body()}
    </FamilyPage>
  )
}
