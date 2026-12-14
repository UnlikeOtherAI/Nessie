import { useOpenRoute } from '../navigation/useOpenRoute'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams, useSearchParams } from 'react-router-dom'
import { AgentListingHero } from '../components/features/agent-store/AgentListingHero'
import { useInstallDialogRoute } from '../components/features/agent-store/useInstallDialogRoute'
import { InstallListingDialog } from '../components/features/agent-store/InstallListingDialog'
import { ListingAboutTab } from '../components/features/agent-store/ListingAboutTab'
import { ListingChecksTab } from '../components/features/agent-store/ListingChecksTab'
import { ListingInsideTab } from '../components/features/agent-store/ListingInsideTab'
import { ListingManageTab } from '../components/features/agent-store/ListingManageTab'
import { ListingVersionsTab } from '../components/features/agent-store/ListingVersionsTab'
import { agentStoreErrorCode } from '../components/features/agent-store/agent-store-errors'
import { AGENT_STORE_PATH } from '../components/features/agent-store/agent-store-view'
import {
  isListingGroup,
  listingTabs,
  type ListingGroup,
  type ListingTab,
} from '../components/features/agent-store/listing-view'
import { Skeleton } from '../components/primitives/Skeleton'
import { TabBar } from '../components/primitives/TabBar'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useAgentListing } from '../facades/agent-store/hooks'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { useConsumedIntents } from '../navigation/intent'
import { useTabParam } from '../navigation/useTabParam'

const INSTALL_INTENT = ['add'] as const

/**
 * One listing, as a full page at `/admin/agent-store/:slug`: About · What's
 * inside · Checks · Versions, and Manage for the people who manage it
 * (docs/plans/2026-10-05-agent-store/04-ui.md §2).
 *
 * A page rather than a drawer: a listing is something a person sends a
 * colleague, so every tab survives a reload and works in history.
 */
export const AgentListingPage = () => {
  const { t } = useTranslation('agentStore')
  const navigate = useOpenRoute()
  const phoneNavigation = usePhoneNavigation()
  const { slug } = useParams<{ slug?: string }>()
  const { data: listing, error, isPending } = useAgentListing(slug)
  const [installOpen, setInstallOpen, openInstallFromIntent] = useInstallDialogRoute(slug)
  const [searchParams, setSearchParams] = useSearchParams()
  const tabs = useMemo<ListingTab[]>(() => (listing ? listingTabs(listing) : []), [listing])
  const [tab, selectTab] = useTabParam('tab', tabs, 'about')
  const groupParam = searchParams.get('group')
  const group: ListingGroup | null = isListingGroup(groupParam) ? groupParam : null

  // Consume the legacy instruction first, then retain the modal as route state
  // so an account-setup detour can return to the same install form.
  const addIntent = useConsumedIntents(INSTALL_INTENT)
  const handledAdd = useRef(-1)
  useEffect(() => {
    if (addIntent.values.add !== 'true' || addIntent.pending || handledAdd.current === addIntent.serial) return
    handledAdd.current = addIntent.serial
    openInstallFromIntent()
  }, [addIntent, openInstallFromIntent])

  const openGroup = (next: ListingGroup) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      params.set('tab', 'inside')
      params.set('group', next)
      params.delete('item')
      return params
    }, { replace: true })
  }
  const openItem = (itemId: string) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      params.set('tab', 'inside')
      params.set('item', itemId)
      params.delete('group')
      return params
    }, { replace: true })
  }

  // The store owns this page's parent, and every layout resolves Back through
  // the shell's one ledger-aware action, so a pop returns to the store entry
  // the person left — filters and all — rather than a bare address.
  const back = () => {
    if (phoneNavigation) {
      phoneNavigation.performBack()
      return
    }
    void navigate(AGENT_STORE_PATH)
  }

  const header = (
    <ScreenHeader
      backLabel={t('listing.back')}
      eyebrow={t('store.title')}
      onBack={back}
      title={listing?.name ?? t('listing.fallbackTitle')}
    />
  )

  if (!listing) {
    return (
      <div className="flex h-full min-w-0 flex-col overflow-x-hidden" data-testid="agent-listing-page">
        {header}
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-[var(--page-gutter)] pb-8">
          {isPending ? (
            <Skeleton variant="detail" />
          ) : (
            <div
              className="flex flex-1 items-center justify-center py-16 text-sm text-[color:var(--tx3)]"
              data-testid="agent-listing-missing"
            >
              {error && agentStoreErrorCode(error) !== 'AGENT_STORE_LISTING_NOT_FOUND'
                ? t('listing.loadError')
                : t('listing.notFound')}
            </div>
          )}
        </div>
      </div>
    )
  }

  const tabLabel: Record<ListingTab, string> = {
    about: t('listing.tabAbout'),
    checks: t('listing.tabChecks'),
    inside: t('listing.tabInside'),
    manage: t('listing.tabManage'),
    versions: t('listing.tabVersions'),
  }

  return (
    <div className="flex h-full min-w-0 flex-col overflow-x-hidden" data-testid="agent-listing-page">
      {header}
      <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="grid min-w-0 w-full gap-6 px-[var(--page-gutter)] pb-10">
          <AgentListingHero listing={listing} onInstall={() => setInstallOpen(true)} />
          <div className="grid min-w-0 gap-5">
            <TabBar
              ariaLabel={t('listing.tabsLabel')}
              idPrefix="agent-listing"
              items={tabs.map((value) => ({ label: tabLabel[value], value }))}
              onChange={selectTab}
              value={tab}
            />
            <div
              aria-labelledby={`agent-listing-tab-${tab}`}
              className="min-w-0"
              data-testid={`agent-listing-panel-${tab}`}
              id={`agent-listing-tabpanel-${tab}`}
              role="tabpanel"
            >
              {tab === 'inside' ? (
                <ListingInsideTab group={group} itemId={searchParams.get('item')} slug={listing.slug} />
              ) : tab === 'checks' ? (
                <ListingChecksTab
                  listing={listing}
                  onOpenItem={openItem}
                  onReadInstructions={() => openGroup('instructions')}
                />
              ) : tab === 'versions' ? (
                <ListingVersionsTab versions={listing.versions} />
              ) : tab === 'manage' && listing.manage ? (
                <ListingManageTab listing={listing} manage={listing.manage} />
              ) : (
                <ListingAboutTab listing={listing} onOpenGroup={openGroup} />
              )}
            </div>
          </div>
        </div>
      </div>
      <InstallListingDialog listing={listing} onClose={() => setInstallOpen(false)} open={installOpen} />
    </div>
  )
}
