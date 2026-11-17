import { useTranslation } from 'react-i18next'

import { TabBar } from '../../components/primitives/TabBar'
import { familyViewer } from '../../navigation/family-sections'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/auth-session-context'
import { FamilyPage } from '../shell'
import { AddHelper } from './AddHelper'
import { useFamilyHelpers, YourHelpers, YourHelpersState } from './YourHelpers'
import './family-helpers.css'

const TABS = ['mine', 'add'] as const

/**
 * Helpers (docs/plans/2026-11-17-family-teams/build.md → "As built: Helpers"):
 * the family's agents under family words. "Your helpers" is the person's own
 * Nessie and every helper the family has; "Add a helper" is the store, where a
 * grown-up adds what Nessie provides for a family. Everyone can chat with every
 * helper; only a parent renames or removes one, and allows what the person who
 * added it could not.
 */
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
        {tab === 'add'
          // A grown-up adds a helper, as in a work team any member may; a child does not.
          ? <AddHelper canAdd={!supervised} onAdded={() => setTab('mine')} />
          : agents.isError
            ? <YourHelpersState onRetry={() => void agents.refetch()} />
            : agents.isPending
              ? <p className="family-helpers-status" role="status">{t('loading')}</p>
              : <YourHelpers helpers={helpers} parent={parent} />}
      </div>
    </FamilyPage>
  )
}
