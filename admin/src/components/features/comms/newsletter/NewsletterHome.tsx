import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { EmptyState } from '../../../shared/EmptyState'
import { HelpButton, HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { ListToolbar } from '../../../shared/ListToolbar'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { CampaignsTable } from './CampaignsTable'
import { DuplicateCampaignDialog } from './CampaignDialogs'
import { NewCampaignDialog } from './NewCampaignDialog'
import { NewsletterHelpRail } from './NewsletterHelpRail'
import { NewsletterSettingsTab } from './NewsletterSettingsTab'
import { PerformanceTab } from './PerformanceTab'
import { CAMPAIGN_FILTERS, matchesFilter, matchesSearch, sortCampaigns, type CampaignFilter } from './newsletter-model'
import { newsletterActions, useNewsletterState } from './newsletter-store'

const TABS = ['campaigns', 'performance', 'settings'] as const
type Tab = (typeof TABS)[number]

/**
 * Clients › Newsletter: the campaigns, how they did, and the few settings
 * that are not one campaign's — three rows of the Newsletter section in the
 * Clients menu, one page under a `tab` param. A person with no campaign yet
 * reads what a campaign is and the one button that starts it; everyone else
 * lands on the list. The help rail is open by default and folds to one button.
 */
export const NewsletterHome = ({ initialHelpOpen, now, onOpenCampaign }: {
  /** Open or closed to start; absent, open on a wide screen and closed where it would be a drawer. */
  initialHelpOpen?: boolean
  /** A fixed clock, so the pictures of this page do not change by the minute. */
  now: number
  onOpenCampaign: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const state = useNewsletterState()
  const help = useHelpRail('newsletter', initialHelpOpen)
  const [tab] = useTabParam<Tab>('tab', TABS, 'campaigns', { clears: ['status', 'q', 'range'] })
  const [filter, setFilter] = useTabParam<CampaignFilter>('status', CAMPAIGN_FILTERS, 'all')
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const setQuery = (value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    if (value.trim()) next.set('q', value)
    else next.delete('q')
    return next
  }, { replace: true })
  // "New campaign" from a list's page arrives with the list chosen, once.
  const [creating, setCreating] = useState<{ listId: string | null } | null>(
    params.get('new') === '1' ? { listId: params.get('list') } : null,
  )
  const [duplicating, setDuplicating] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  const campaigns = sortCampaigns(state.campaigns)
  const firstTime = campaigns.length === 0
  const shown = campaigns.filter((campaign) => matchesFilter(campaign, filter) && matchesSearch(campaign, query))
  const counts = Object.fromEntries(CAMPAIGN_FILTERS.map((value) =>
    [value, campaigns.filter((campaign) => matchesFilter(campaign, value)).length])) as Record<CampaignFilter, number>
  const actions: PageHeaderAction[] = firstTime ? [] : [
    { icon: 'plus', id: 'new-campaign', label: t('home.newCampaign'), onSelect: () => setCreating({ listId: null }),
      primary: true, priority: 100 },
  ]
  const toDuplicate = duplicating ? campaigns.find((campaign) => campaign.id === duplicating) ?? null : null
  const toDelete = deleting ? campaigns.find((campaign) => campaign.id === deleting) ?? null : null

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)}
      open={help.open}
      rail={<NewsletterHelpRail onClose={() => help.setOpen(false)} />}
      wide={help.wide}
    >
      <ScreenHeader actions={tab === 'campaigns' ? actions : []}
        title={tab === 'campaigns' ? t('home.title') : t(`home.titles.${tab}`)} />
      <PageBody className="gap-5">
        {/* The sidebar is the way between the three pages; the help button keeps its place at the row's end. */}
        {help.open || (tab === 'campaigns' && !firstTime) ? null : (
          <div className="flex justify-end"><HelpButton onClick={() => help.setOpen(true)} /></div>
        )}
        {tab === 'campaigns' ? (
          firstTime ? (
            <EmptyState
              action={(
                <button className="admin-button admin-button-primary admin-button-compact"
                  onClick={() => setCreating({ listId: null })} type="button">{t('home.newCampaign')}</button>
              )}
              title={t('home.firstTime.title')}
            >
              {t('home.firstTime.body')}
            </EmptyState>
          ) : (
            <>
              <ListToolbar search={{ label: t('home.search'), onChange: setQuery, value: query }}>
                <TabBar
                  ariaLabel={t('home.filterLabel')}
                  items={CAMPAIGN_FILTERS.map((value) => ({
                    count: value === 'all' ? undefined : counts[value], label: t(`home.filters.${value}`), value,
                  }))}
                  onChange={setFilter}
                  role="radiogroup"
                  size="sm"
                  value={filter}
                />
                {help.open ? null : <span className="ml-auto"><HelpButton onClick={() => help.setOpen(true)} /></span>}
              </ListToolbar>
              <CampaignsTable
                campaigns={shown}
                lists={state.lists}
                onDelete={setDeleting}
                onDuplicate={setDuplicating}
                onOpen={onOpenCampaign}
              />
              {shown.length === 0 ? <EmptyState>{t('home.noMatch')}</EmptyState> : null}
            </>
          )
        ) : tab === 'performance' ? (
          <PerformanceTab campaigns={state.campaigns} lists={state.lists} now={now} onOpen={onOpenCampaign} />
        ) : (
          <NewsletterSettingsTab
            agents={state.agents}
            folders={state.folders}
            lists={state.lists}
            onChangeAddress={newsletterActions.setPostalAddress}
            onChangeFolder={newsletterActions.setPicturesFolder}
            onChangeFollowUp={newsletterActions.setFollowUp}
            settings={state.settings}
          />
        )}
      </PageBody>
      {creating ? (
        <NewCampaignDialog
          initialListId={creating.listId}
          lists={state.lists}
          onClose={() => setCreating(null)}
          onCreate={(input) => {
            const campaign = newsletterActions.createCampaign(input)
            setCreating(null)
            onOpenCampaign(campaign.id)
          }}
          open
          pastCampaigns={campaigns.filter((campaign) => campaign.content.blocks.length > 0)}
          templates={state.templates}
        />
      ) : null}
      <DuplicateCampaignDialog
        campaign={toDuplicate}
        onClose={() => setDuplicating(null)}
        onDuplicate={(name) => {
          if (!toDuplicate) return
          const copy = newsletterActions.duplicateCampaign(toDuplicate.id, name)
          setDuplicating(null)
          if (copy) onOpenCampaign(copy.id)
        }}
      />
      <ConfirmDialog
        body={t('delete.body')}
        cancelLabel={t('actions.cancel')}
        confirmLabel={t('actions.delete')}
        destructive
        onCancel={() => setDeleting(null)}
        onConfirm={() => { if (toDelete) newsletterActions.deleteCampaign(toDelete.id); setDeleting(null) }}
        open={toDelete !== null}
        title={t('delete.title', { name: toDelete?.name ?? '' })}
      />
    </HelpRailLayout>
  )
}
