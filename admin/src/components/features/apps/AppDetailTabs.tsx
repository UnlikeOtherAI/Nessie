import { useMemo } from 'react'
import type { AppConnectionSummaryRecord, AppDetailRecord } from '@nessie/schemas'
import { TabBar, type TabBarItem } from '../../primitives/TabBar'
import { AppAgentsWithAccess } from './AppAgentsWithAccess'
import { AppCapabilityList } from './AppCapabilityList'
import { AppConnectTab } from './AppConnectTab'
import { AppConnectionsList } from './AppConnectionsList'
import { AppManageTab } from './AppManageTab'
import { AppFinanceBooks } from './AppFinanceBooks'
import { AppOverviewTab } from './AppOverviewTab'
import type { AppConnectScopeChoice } from './app-connect-scope'
import { appDetailTabs, type AppDetailTab, type AppDetailViewer } from './app-detail-view'
import { appText } from '../../../i18n/apps'

type AppDetailTabsProps = {
  activeTab: AppDetailTab
  app: AppDetailRecord
  onConnect: (scope: AppConnectScopeChoice) => void
  onReconnect: (connection: AppConnectionSummaryRecord) => void
  /** Opens the confirmation for removing every account; absent when not all are the caller's. */
  onRemoveAll?: () => void
  onSelectTab: (tab: AppDetailTab) => void
  removing: boolean
  viewer: AppDetailViewer
}

/** Wires each tab to its panel: `app-detail-tab-*` ↔ `app-detail-tabpanel-*`. */
const TAB_ID_PREFIX = 'app-detail'

/**
 * Tabs rather than a drawer — the agent page settled the same question the
 * same way: a durable object with durable substates is a page whose every
 * substate stays linkable.
 *
 * The strip itself is the admin's one `TabBar`, so this page cannot drift from
 * the rest on shape, counts, or keyboard behaviour: a hand-rolled `role="tab"`
 * row looks right and is unusable without a mouse, because roving tabindex and
 * arrow/Home/End navigation are what a screen reader and keyboard expect of
 * anything announcing itself as a tablist.
 */
export const AppDetailTabs = ({
  activeTab,
  app,
  onConnect,
  onReconnect,
  onRemoveAll,
  onSelectTab,
  removing,
  viewer,
}: AppDetailTabsProps) => {
  // Memoised because `TabBar` observes its items to keep the sliding pill under
  // the selected one; a fresh array every render would re-subscribe each paint.
  const items = useMemo<ReadonlyArray<TabBarItem<AppDetailTab>>>(
    () =>
      appDetailTabs(app, viewer).map((tab) => ({
        // `null` is this view's "no number to show"; `TabBar` spells that
        // `undefined`, and `0` is a real count it renders.
        count: tab.count ?? undefined,
        label: tab.label,
        testId: `app-detail-tab-${tab.id}`,
        value: tab.id,
      })),
    [app, viewer],
  )

  return (
    <div className="grid min-w-0 gap-5">
      <div className="flex min-w-0 max-w-full items-center">
        <TabBar
          ariaLabel={appText('detail.tabsAria')}
          idPrefix={TAB_ID_PREFIX}
          items={items}
          onChange={onSelectTab}
          value={activeTab}
        />
      </div>

      <div
        aria-labelledby={`${TAB_ID_PREFIX}-tab-${activeTab}`}
        className="min-w-0"
        id={`${TAB_ID_PREFIX}-tabpanel-${activeTab}`}
        role="tabpanel"
      >
        {activeTab === 'about' ? (
          <div className="grid gap-8">
            <AppOverviewTab app={app} />
            {/* What it can do answers "is this worth connecting?", so it is
                read before connecting as well as after. */}
            <AppCapabilityList app={app} />
            <AppFinanceBooks app={app} onOpenAccounts={() => onSelectTab('accounts')}
              onOpenConnect={() => onSelectTab('connect')} />
          </div>
        ) : null}
        {activeTab === 'connect' ? <AppConnectTab app={app} onConnect={onConnect} /> : null}
        {activeTab === 'accounts' ? (
          <AppConnectionsList
            app={app}
            onConnectAnother={() => onConnect('user')}
            onReconnect={onReconnect}
            {...(onRemoveAll ? { onRemoveAll } : {})}
            removing={removing}
          />
        ) : null}
        {activeTab === 'agents' ? <AppAgentsWithAccess app={app} /> : null}
        {activeTab === 'manage' ? <AppManageTab administers={viewer.administers} app={app} /> : null}
      </div>
    </div>
  )
}
