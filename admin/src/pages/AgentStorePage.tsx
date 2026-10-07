import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentStoreCatalogue } from '../components/features/agent-store/AgentStoreCatalogue'
import { AgentStoreMine } from '../components/features/agent-store/AgentStoreMine'
import { PublishAgentPicker } from '../components/features/agent-store/PublishAgentPicker'
import { AGENT_STORE_VIEWS } from '../components/features/agent-store/agent-store-view'
import { TabBar } from '../components/primitives/TabBar'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useTabParam } from '../navigation/useTabParam'

/**
 * `/admin/agent-store` — agents people have published, to add to a team
 * (docs/plans/2026-10-05-agent-store/04-ui.md §1). Browse is the store;
 * Yours is what this person has published or is publishing. The view is
 * `?view=`; Browse keeps its own `?audience=`, which a view change clears.
 */
export const AgentStorePage = () => {
  const { t } = useTranslation('agentStore')
  const [view, selectView] = useTabParam('view', AGENT_STORE_VIEWS, 'browse', { clears: ['audience'] })
  const [pickerOpen, setPickerOpen] = useState(false)
  const openPicker = () => setPickerOpen(true)

  return (
    <div className="flex h-full flex-col" data-testid="agent-store-page">
      <ScreenHeader
        actions={[{
          icon: 'plus',
          id: 'agent-store-publish',
          label: t('store.publishAgent'),
          onSelect: openPicker,
          primary: true,
          priority: 100,
        }]}
        tabs={(
          <TabBar
            ariaLabel={t('store.viewsLabel')}
            items={[
              { label: t('store.browse'), value: 'browse' },
              { label: t('store.yours'), value: 'yours' },
            ]}
            onChange={selectView}
            value={view}
          />
        )}
        title={t('store.title')}
      />
      {view === 'yours'
        ? <AgentStoreMine onPublishAgent={openPicker} />
        : <AgentStoreCatalogue onPublishAgent={openPicker} />}
      <PublishAgentPicker onClose={() => setPickerOpen(false)} open={pickerOpen} />
    </div>
  )
}
