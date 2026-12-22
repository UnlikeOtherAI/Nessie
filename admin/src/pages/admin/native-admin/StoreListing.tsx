import type { AgentListingDetail, AgentListingManage } from '@nessie/schemas'
import { AGENT_STORE_LIMITS } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAgentListing, useAgentListingItems, useAgentListingItemText } from '../../../facades/agent-store/hooks'
import { useRemoveAgentListing, useWithdrawAgentListing } from '../../../facades/agent-store/publish-hooks'
import type { AdminItem, AdminPublisher, AdminScreen, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useStoreDates } from '../../../components/features/agent-store/agent-store-dates'
import { agentStoreErrorCode, agentStoreErrorMessage } from '../../../components/features/agent-store/agent-store-errors'
import { listingTabs } from '../../../components/features/agent-store/listing-view'
import { useListingManagement } from '../../../components/features/agent-store/ListingManageTab'
import { useListingInstallRoute } from '../../../components/features/agent-store/useInstallDialogRoute'
import { AdminContent, useAdminList } from './AdminContent'
import { StoreInstall } from './StoreInstall'
import { useListingReader } from './useListingReader'

export default function StoreListing({ publish }: AdminPublisher) {
  const { t } = useTranslation('agentStore')
  const slug = useLocation().pathname.split('/').at(-1)
  const query = useAgentListing(slug)
  const [install, showInstall] = useListingInstallRoute(slug)
  const { state } = useAdminList()
  const pending = state(query, t('listing.loadError'))
  if (!pending && query.data && !query.isPlaceholderData && query.data.slug === slug) {
    return <Listing key={slug} publish={publish} listing={query.data}
      install={install} add={() => void showInstall(true)} />
  }
  const missing = agentStoreErrorCode(query.error) === 'AGENT_STORE_LISTING_NOT_FOUND'
  return <AdminContent publish={publish} title={t('listing.fallbackTitle')} items={missing
    ? [{ id: 'missing', kind: 'empty', label: t('listing.notFound') }]
    : pending ?? [{ id: 'loading', kind: 'loading' }]} />
}

function Listing({ publish, listing, install, add }: AdminPublisher & {
  listing: AgentListingDetail; install: boolean; add: () => void
}) {
  const { t } = useTranslation('agentStore')
  const { t: common } = useTranslation('common')
  const dates = useStoreDates()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const tabs = listingTabs(listing)
  const [tab, select, , update] = useTabParam('tab', tabs, 'about', { clears: ['group', 'item'] })
  const params = new URLSearchParams(useLocation().search)
  const reader = useListingReader(listing, focus => update(search => {
    search.set('tab', 'inside')
    search.delete('item')
    search.delete('group')
    if ('item' in focus) search.set('item', focus.item)
    else search.set('group', focus.group)
  }))
  const contents = useAgentListingItems(listing.slug, tab === 'inside')
  const entries = !contents.isError && !contents.isPlaceholderData ? contents.data?.items : undefined
  const selected = tab === 'inside' ? entries?.find(entry => entry.id === params.get('item')) : undefined
  const text = useAgentListingItemText(listing.slug, selected?.id)
  const items = [...reader.header]
  const screen: AdminScreen = { title: listing.name, items }
  const byline = [
    listing.publisherName && t('listing.publishedBy', { name: listing.publisherName }),
    listing.version !== null && listing.publishedAt
      && t('listing.versionLine', { date: dates.date(listing.publishedAt), number: listing.version }),
  ].filter(Boolean).join(' · ')
  if (byline) items.push({ id: 'byline', kind: 'row', label: byline })
  const canAdd = listing.status === 'listed' && listing.viewer.canInstall
  if (listing.status !== 'listed') {
    items.push({ id: 'unlisted', kind: 'notice', label: t('listing.notListedNotice') })
  } else {
    if (listing.installs.length) items.push({ id: 'installed', kind: 'row', label: t('listing.inTeamAs') })
    for (const agent of listing.installs) items.push({ id: 'agent-' + agent.agentId, kind: 'row',
      label: agent.agentName, run: () => void open('/admin/agents/' + agent.agentId) })
    items.push({ id: 'add', kind: 'button', label: t(listing.installs.length ? 'listing.addAnother' : 'listing.addToTeam'),
      disabled: !canAdd, primary: !listing.installs.length, run: add })
    if (!canAdd) items.push({ id: 'refused', kind: 'notice', label: t('listing.cannotCreate') })
  }
  if (listing.installCount !== null) items.push({ id: 'count', kind: 'row',
    label: t('card.addedBy', { count: listing.installCount }) })
  const labels = {
    about: t('listing.tabAbout'), inside: t('listing.tabInside'), checks: t('listing.tabChecks'),
    versions: t('listing.tabVersions'), manage: t('listing.tabManage'),
  }
  items.push({ kind: 'tabs', id: 'tabs', label: t('listing.tabsLabel'), selected: tab,
    choices: tabs.map(id => ({ id, label: labels[id], run: () => select(id) })) })
  if (tab === 'inside') {
    const loading = state(contents, t('listing.insideLoadError'))
    if (loading) items.push(...loading)
    else if (!entries) items.push({ id: 'loading', kind: 'loading' })
    else if (!entries.length) items.push({ id: 'empty', kind: 'empty', label: t('listing.insideEmpty') })
    else items.push(...reader.inside(entries, params.get('group')))
    if (selected) {
      const body = state(text, t('listing.itemLoadError'))
      const loaded = !text.isPlaceholderData && text.data?.id === selected.id
      screen.sheet = { title: selected.title, close: () => update(search => search.delete('item')),
        items: body ?? (loaded && text.data ? [{ id: 'text', kind: 'code', label: selected.title,
          value: text.data.text, copy: common('copy'), copied: common('copied') }]
          : [{ kind: 'loading', id: 'loading', label: t('listing.itemLoading') }]) }
    }
  } else if (tab === 'versions') {
    for (const version of [...listing.versions].sort((a, b) => b.number - a.number)) {
      items.push({ id: 'version-' + version.number, kind: 'row',
        label: t('listing.versionRow', { date: dates.date(version.publishedAt), number: version.number }),
        meta: t(version.current ? 'listing.versionCurrent' : 'listing.versionReplaced'),
        detail: version.changeNote ?? undefined })
    }
  } else if (tab === 'checks') items.push(...reader.checkItems())
  else if (tab === 'about') items.push(...reader.about())
  if (install && canAdd) return <StoreInstall slug={listing.slug} screen={screen} publish={publish} />
  if (tab === 'manage' && listing.manage) {
    return <ManageListing listing={listing} manage={listing.manage} screen={screen} publish={publish} />
  }
  return <AdminContent publish={publish} {...screen} />
}

function ManageListing({ publish, listing, manage, screen }: AdminPublisher & {
  listing: AgentListingDetail; manage: AgentListingManage; screen: AdminScreen
}) {
  const { t } = useTranslation('agentStore')
  const navigate = useOpenRoute()
  const { open, state, openLine, decisionLabel, publishHref } = useListingManagement(listing, manage)
  const withdraw = useWithdrawAgentListing(listing.slug)
  const remove = useRemoveAgentListing(listing.slug)
  const [dialog, setDialog] = useState<'withdraw' | 'remove'>()
  const [missing, setMissing] = useState(false)
  const items: AdminItem[] = [...screen.items,
    { id: 'status', kind: 'row', label: state, detail: openLine ?? undefined },
    { id: 'publish', kind: 'button', primary: true, disabled: !publishHref || (!open && !manage.canPublishVersion),
      label: open ? t(open.status === 'in_review' ? 'listing.openSubmission' : 'listing.continueDraft')
        : t('listing.publishVersion'), run: () => { if (publishHref) void navigate(publishHref) } },
  ]
  if (!manage.sourceAgentId) items.push({ id: 'gone', kind: 'notice', label: t('listing.sourceGone') })
  if (decisionLabel && manage.lastDecision) items.push({ id: 'decision', kind: 'row',
    label: decisionLabel, detail: manage.lastDecision.note })
  if (manage.installCount > 0) items.push({ id: 'installs', kind: 'row',
    label: t('listing.installCount', { count: manage.installCount }) })
  if (manage.canWithdraw) items.push({ id: 'withdraw', kind: 'button', danger: true, label: t('listing.withdraw'),
    run: () => { withdraw.reset(); setDialog('withdraw') } })
  if (manage.canRemove) items.push({ id: 'remove', kind: 'button', danger: true, label: t('listing.remove'),
    run: () => { remove.reset(); setMissing(false); setDialog('remove') } })
  const removing = dialog === 'remove'
  const { isPending: disabled, error } = removing ? remove : withdraw
  const done = () => setDialog(undefined)
  const close = () => { if (!disabled) done() }
  let sheet: AdminSheet | undefined
  if (dialog && (removing ? manage.canRemove : manage.canWithdraw)) {
    const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning',
      label: removing ? t('listing.removeBody') : t('listing.withdrawBody', { name: listing.name }) }]
    if (removing) body.push({ id: 'reason', kind: 'area', form: 'removal', value: '', required: true,
      label: t('listing.removeReason'), limit: AGENT_STORE_LIMITS.noteChars, disabled,
      error: missing ? t('publish.required') : undefined })
    if (error) body.push({ id: 'failure', kind: 'notice', tone: 'danger',
      label: agentStoreErrorMessage(error, t, t(removing ? 'listing.removeError' : 'listing.withdrawError')) })
    if (removing) body.push({ id: 'confirm', kind: 'submit', form: 'removal', danger: true, disabled,
      label: t(disabled ? 'listing.removing' : 'listing.remove'), run: values => {
        const reason = values.reason?.trim()
        setMissing(!reason)
        if (reason) remove.mutate(reason, { onSuccess: done })
      } })
    else body.push({ id: 'confirm', kind: 'button', danger: true, disabled,
      label: t(disabled ? 'listing.withdrawing' : 'listing.withdraw'),
      run: () => withdraw.mutate(undefined, { onSuccess: done }) })
    body.push({ id: 'cancel', kind: 'button', label: t('install.cancel'), run: close, disabled })
    sheet = { title: t(removing ? 'listing.removeTitle' : 'listing.withdrawTitle', { name: listing.name }),
      items: body, close }
  }
  return <AdminContent publish={publish} title={screen.title} items={items} sheet={sheet} />
}
