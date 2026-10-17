import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { useNewsletterCampaigns } from '../../../../facades/comms-newsletter/hooks'
import { useSignupForms } from '../../../../facades/comms-newsletter/signup-hooks'
import { useConsumedIntents } from '../../../../navigation/intent'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { EmptyState } from '../../../shared/EmptyState'
import { HelpButton, HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { ListToolbar } from '../../../shared/ListToolbar'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { QueryState } from '../../../shared/QueryState'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { CampaignsTable } from './CampaignsTable'
import { DeleteCampaignDialog, DuplicateCampaignDialog } from './CampaignDialogs'
import { NewCampaignDialog } from './NewCampaignDialog'
import { NewsletterHelpRail } from './NewsletterHelpRail'
import { NewsletterSettingsTab } from './NewsletterSettingsTab'
import { PerformanceTab } from './PerformanceTab'
import { NewSignupFormDialog } from './signup/NewSignupFormDialog'
import { DeleteSignupFormDialog } from './signup/SignupFormDialogs'
import { SignupFormsTab } from './signup/SignupFormsTab'
import { CAMPAIGN_FILTERS, matchesFilter, matchesSearch, sortCampaigns, type CampaignFilter } from './newsletter-model'

const TABS = ['campaigns', 'performance', 'forms', 'settings'] as const
type Tab = (typeof TABS)[number]

/**
 * A list's "Send a newsletter to this list" arrives as `?new=1&list=<id>` and
 * its "Signup form" as `?newForm=1&list=<id>`, each once.
 */
const NEW_INTENT = ['new', 'newForm', 'list'] as const

/**
 * Clients › Newsletter: the campaigns, how they did, and the few settings
 * that are not one campaign's — three rows of the Newsletter section in the
 * Clients menu, one page under a `tab` param. A person with no campaign yet
 * reads what a campaign is and the one button that starts it; everyone else
 * lands on the list. Which of the two it is is not known until the campaigns
 * are in, so until then the page shows rows arriving, never "nothing yet".
 * The help rail is open by default and folds to one button.
 */
export const NewsletterHome = ({ initialHelpOpen, now, onOpenCampaign, onOpenForm }: {
  /** Open or closed to start; absent, open on a wide screen and closed where it would be a drawer. */
  initialHelpOpen?: boolean
  /** A fixed clock, so the pictures of this page do not change by the minute. */
  now: number
  onOpenCampaign: (id: string) => void
  onOpenForm: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const campaignsQuery = useNewsletterCampaigns()
  const listsQuery = useContactLists()
  const help = useHelpRail('newsletter', initialHelpOpen)
  const [tab] = useTabParam<Tab>('tab', TABS, 'campaigns', { clears: ['status', 'q', 'range'] })
  const formsQuery = useSignupForms(tab === 'forms')
  const [filter, setFilter] = useTabParam<CampaignFilter>('status', CAMPAIGN_FILTERS, 'all')
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const setQuery = (value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    if (value.trim()) next.set('q', value)
    else next.delete('q')
    return next
  }, { replace: true })
  const [creating, setCreating] = useState<{ listId: string | null } | null>(null)
  const [creatingForm, setCreatingForm] = useState<{ listId: string | null } | null>(null)
  const [deletingForm, setDeletingForm] = useState<string | null>(null)
  const arrival = useConsumedIntents(NEW_INTENT)
  useEffect(() => {
    // Keyed on the arrival, not its value: each link opens the dialog once, and closing it stays closed.
    if (arrival.serial > 0 && arrival.values.new === '1') setCreating({ listId: arrival.values.list })
    if (arrival.serial > 0 && arrival.values.newForm === '1') setCreatingForm({ listId: arrival.values.list })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the values belong to the arrival `serial` counts.
  }, [arrival.serial])
  const [duplicating, setDuplicating] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)

  const lists = listsQuery.data ?? []
  const campaigns = sortCampaigns(campaignsQuery.data ?? [])
  const loaded = campaignsQuery.data !== undefined
  const firstTime = loaded && campaigns.length === 0
  const shown = campaigns.filter((campaign) => matchesFilter(campaign, filter) && matchesSearch(campaign, query))
  const counts = Object.fromEntries(CAMPAIGN_FILTERS.map((value) =>
    [value, campaigns.filter((campaign) => matchesFilter(campaign, value)).length])) as Record<CampaignFilter, number>
  const actions: PageHeaderAction[] = !loaded || firstTime ? [] : [
    { icon: 'plus', id: 'new-campaign', label: t('home.newCampaign'), onSelect: () => setCreating({ listId: null }),
      primary: true, priority: 100 },
  ]
  const formsLoaded = formsQuery.data !== undefined
  const formActions: PageHeaderAction[] = !formsLoaded || formsQuery.data.length === 0 ? [] : [
    { icon: 'plus', id: 'new-form', label: t('forms.newForm'), onSelect: () => setCreatingForm({ listId: null }),
      primary: true, priority: 100 },
  ]
  const formToDelete = deletingForm ? formsQuery.data?.find((form) => form.id === deletingForm) ?? null : null
  const toDuplicate = duplicating ? campaigns.find((campaign) => campaign.id === duplicating) ?? null : null
  const toDelete = deleting ? campaigns.find((campaign) => campaign.id === deleting) ?? null : null
  const helpButton = help.open ? null : <HelpButton onClick={() => help.setOpen(true)} />

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)}
      open={help.open}
      rail={<NewsletterHelpRail onClose={() => help.setOpen(false)} topic={tab === 'forms' ? 'forms' : 'campaigns'} />}
      wide={help.wide}
    >
      <ScreenHeader actions={tab === 'campaigns' ? actions : tab === 'forms' ? formActions : []}
        title={tab === 'campaigns' ? t('home.title') : t(`home.titles.${tab}`)} />
      <PageBody className="gap-5">
        {/* The sidebar is the way between the three pages; the help button keeps its place at the row's end. */}
        {help.open || (tab === 'campaigns' && loaded && !firstTime) || tab === 'forms' ? null : (
          <div className="flex justify-end">{helpButton}</div>
        )}
        {tab === 'forms' ? (
          <>
            {helpButton ? <div className="flex justify-end">{helpButton}</div> : null}
            <SignupFormsTab forms={formsQuery} lists={lists} onCreate={() => setCreatingForm({ listId: null })}
              onDelete={setDeletingForm} onOpen={onOpenForm} />
          </>
        ) : tab === 'settings' ? <NewsletterSettingsTab /> : tab === 'campaigns' && !loaded && !campaignsQuery.isError ? (
          // Rows arriving, in the table's own frame: the page does not yet know whether there is anything to list.
          <CampaignsTable campaigns={[]} lists={lists} loading onDelete={setDeleting} onDuplicate={setDuplicating}
            onOpen={onOpenCampaign} />
        ) : (
          <QueryState errorLabel={t('home.loadFailed')} loadingLabel={t('home.loading')} query={campaignsQuery}>
            {() => tab === 'performance' ? (
              <PerformanceTab campaigns={campaigns} lists={lists} now={now} onOpen={onOpenCampaign} />
            ) : firstTime ? (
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
                  {helpButton ? <span className="ml-auto">{helpButton}</span> : null}
                </ListToolbar>
                <CampaignsTable
                  campaigns={shown}
                  lists={lists}
                  onDelete={setDeleting}
                  onDuplicate={setDuplicating}
                  onOpen={onOpenCampaign}
                />
                {shown.length === 0 ? <EmptyState>{t('home.noMatch')}</EmptyState> : null}
              </>
            )}
          </QueryState>
        )}
      </PageBody>
      {creating ? (
        <NewCampaignDialog
          initialListId={creating.listId}
          lists={lists}
          onClose={() => setCreating(null)}
          onCreated={(id) => { setCreating(null); onOpenCampaign(id) }}
          pastCampaigns={campaigns.filter((campaign) => campaign.hasContent)}
        />
      ) : null}
      <DuplicateCampaignDialog
        campaign={toDuplicate}
        onClose={() => setDuplicating(null)}
        onDuplicated={(id) => { setDuplicating(null); onOpenCampaign(id) }}
      />
      <DeleteCampaignDialog campaign={toDelete} onClose={() => setDeleting(null)} onDeleted={() => setDeleting(null)} />
      {creatingForm ? (
        <NewSignupFormDialog
          initialListId={creatingForm.listId}
          lists={lists}
          onClose={() => setCreatingForm(null)}
          onCreated={(id) => { setCreatingForm(null); onOpenForm(id) }}
        />
      ) : null}
      <DeleteSignupFormDialog form={formToDelete} onClose={() => setDeletingForm(null)}
        onDeleted={() => setDeletingForm(null)} />
    </HelpRailLayout>
  )
}
