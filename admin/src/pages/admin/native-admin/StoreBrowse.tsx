import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentListingSummary, AgentStoreCategory } from '@nessie/schemas'
import { agentDisplayName, agentDisplayRole } from '../../../facades/agents/agent-display-name'
import { useAgentList } from '../../../facades/agents/queries'
import { useAgentStoreListings, useAgentStoreShelfPages } from '../../../facades/agent-store/hooks'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTabParam } from '../../../navigation/useTabParam'
import {
  AGENT_STORE_AUDIENCE_ORDER, agentListingHref, agentStoreEmptyKind, agentStoreMatchTotal,
  buildAgentStoreShelves, isAgentStoreSearchActive, listingTrust, visibleAgentStoreShelves,
} from '../../../components/features/agent-store/agent-store-view'
import { useListingKnowledge } from '../../../components/features/agent-store/AgentListingCard'
import { AdminContent, useAdminList } from './AdminContent'
import { useRecruits } from './useRecruits'
import { StoreInstall } from './StoreInstall'

type BrowseProps = AdminPublisher & { screen: AdminScreen; slug: string | null }

export function StoreBrowse({ screen, publish, slug }: BrowseProps) {
  const { t } = useTranslation('agentStore')
  const { t: agents } = useTranslation('agents')
  const { me } = useAuthSession()
  const builtIn = useAgentList('built-in').items
  const open = useOpenRoute()
  const [audience, select, , update] = useTabParam('audience', AGENT_STORE_AUDIENCE_ORDER, 'all')
  const [category, setCategory] = useState<AgentStoreCategory | null>(null)
  const [query, setQuery] = useState('')
  const [revision, setRevision] = useState(0)
  const { state } = useAdminList()
  const listing = useAgentStoreListings({ audience, category: category ?? undefined,
    query: isAgentStoreSearchActive(query) ? query : undefined })
  const response = listing.data?.response
  const applied = listing.data?.applied.query ?? ''
  const searching = isAgentStoreSearchActive(applied)
  const shelves = buildAgentStoreShelves(response?.listings ?? [], response?.categories ?? [])
  const visible = visibleAgentStoreShelves(shelves, category)
  const focused = category && !searching ? visible[0] : undefined
  const pages = useAgentStoreShelfPages({
    audience, category: focused?.category ?? shelves[0]?.category ?? 'other',
    enabled: !!focused && focused.total > focused.listings.length && !listing.isPlaceholderData,
  })
  const provided = useRecruits(applied)
  const knows = useListingKnowledge()
  const clear = () => { setQuery(''); setRevision(value => value + 1) }
  const reset = () => { clear(); setCategory(null); select('all') }
  const audienceNames = { all: t('store.audienceAll'), global: t('store.audienceGlobal'),
    organization: t('store.audienceOrganization'), team: t('store.audienceTeam') }
  const items: AdminItem[] = [...screen.items,
    { id: 'audience', kind: 'chips', label: t('store.audienceLabel'), selected: audience,
      choices: AGENT_STORE_AUDIENCE_ORDER.map(id => {
        const count = response?.audienceCounts[id]
        return { id, label: audienceNames[id] + (count == null ? '' : ' (' + count + ')'), run: () => select(id) }
      }) },
    { id: 'category', kind: 'select', label: t('store.categoryLabel'), selected: category ?? 'all',
      choices: [{ id: 'all', label: t('store.allCategories'), run: () => setCategory(null) },
        ...shelves.map(row => ({ id: row.category, label: t(`category.${row.category}`) + ' (' + row.total + ')',
          run: () => setCategory(row.category) }))] },
    { id: 'search-' + revision, kind: 'field', label: t('store.search'), value: query, form: 'search',
      placeholder: t('store.searchPlaceholder') },
    { id: 'submit', kind: 'submit', label: t('store.search'), form: 'search',
      run: values => setQuery(values['search-' + revision]?.trim() ?? '') },
  ]
  if (query) items.push({ id: 'clear', kind: 'button', label: t('store.clearSearch'), run: clear })
  const trust = { reviewed: t('trust.reviewed'), organization: t('trust.organization'), team: t('trust.team'),
    none: t('trust.notListed'), pending: t('trust.pendingFull') }
  const card = (entry: AgentListingSummary) => {
    const count = entry.installedHere ? t('card.inThisTeam')
      : entry.installCount === null ? null : t('card.addedBy', { count: entry.installCount })
    const detail = [entry.role, entry.summary, knows(entry), trust[listingTrust(entry.audience)], count]
      .filter(Boolean).join('\n')
    items.push({ id: entry.id, kind: 'row', label: entry.name, avatar: true, detail,
      run: () => void open(agentListingHref(entry.slug)), choices: entry.installedHere ? [] : [
        { id: 'install', label: t('card.add'), run: () => update(next => next.set('install', entry.slug)) },
      ] })
  }
  const pending = state(listing, t('store.loadError'))
  if (pending) items.push(...pending)
  else if (response) {
    const empty = searching ? !response.listings.length && !provided.matches.length : !visible.length
    if (empty) {
      const kind = agentStoreEmptyKind({ audience, category, query: applied,
        totalVisible: response.audienceCounts.all })
      const labels = {
        category: t('store.emptyCategory'), global: t('store.emptyGlobal'), nothing: t('store.emptyNothing'),
        organization: t('store.emptyOrganization'), query: t('store.emptyQuery', { query: applied.trim() }),
        team: t('store.emptyTeam'),
      }
      items.push({ id: 'empty', kind: 'empty', label: labels[kind] })
      if (kind !== 'nothing') items.push({ id: 'reset', kind: 'button', label: t('store.showEverything'), run: reset })
    }
    if (searching) {
      items.push(...provided.items)
      const count = agentStoreMatchTotal(response.categories)
      if (response.listings.length) items.push({ id: 'results', kind: 'row',
        label: t('store.results', { query: applied.trim(), count }) })
      response.listings.forEach(card)
      if (response.listings.length < count) items.push({ id: 'limit', kind: 'notice',
        label: t('store.truncated', { shown: response.listings.length }) })
    } else {
      for (const shelf of visible) {
        const label = t(`category.${shelf.category}`)
        items.push({ id: shelf.category, kind: 'row', label, meta: String(shelf.total) })
        const loaded = focused && pages.data?.pages.flatMap(page => page.listings)
        const rows = loaded?.length ? loaded : shelf.listings
        rows.forEach(card)
        if (focused) {
          if (pages.isError) items.push({ id: 'shelf-error', kind: 'notice', tone: 'danger',
            label: t('store.loadShelfError', { category: label }) })
          if (shelf.total > rows.length) items.push({ id: 'next', kind: 'button', disabled: pages.isFetching,
            label: t('store.loadMore', { count: shelf.total - rows.length }),
            run: () => void (pages.isError && !pages.data ? pages.refetch() : pages.fetchNextPage()) })
          items.push({ id: 'less', kind: 'button', label: t('store.showLess'), run: () => setCategory(null) })
        } else if (shelf.total > rows.length) items.push({ id: 'all-' + shelf.category, kind: 'button',
          label: t('store.showAll', { count: shelf.total }), run: () => setCategory(shelf.category) })
      }
      items.push(...provided.items)
    }
  }
  // The agents that come with Nessie, under the store as on the web: each row opens the agent's own page.
  if (!searching && !listing.isPending && builtIn.length) {
    items.push({ id: 'built-in', kind: 'row', label: t('store.builtInTitle'), detail: t('store.builtInDescription') })
    for (const agent of builtIn) items.push({ id: 'built-in-' + agent.id, kind: 'row', avatar: true,
      label: agentDisplayName(agent, agents), detail: agentDisplayRole(agent, agents),
      portrait: agent.avatarAttachmentId && (agent.agentKind !== 'personal_assistant' || agent.ownerUserId === me?.user.id)
        ? '/api/attachments/' + encodeURIComponent(agent.avatarAttachmentId) : undefined,
      run: () => void open('/admin/agents/' + agent.id) })
  }
  if (slug) return <StoreInstall key={slug} slug={slug} screen={{ ...screen, items }} publish={publish} />
  return <AdminContent {...screen} items={items} publish={publish} />
}
