import type { AppSummaryRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { nessieAppsTotal, useAppShelfPages, useNessieApps } from '../../../facades/apps/hooks'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import { appText } from '../../../i18n/apps'
import type { AdminItem, AdminPublisher, AdminScreen, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { ALL_CATEGORIES_VALUE } from '../../../components/shared/catalogue/CatalogueCategorySelect'
import {
  appCardAction, appCardMeta, appCardStatus, appCategoryLabel, appDetailHref, appKindPill, appOpenHref,
} from '../../../components/features/apps/app-card-presentation'
import {
  appCategoryOptions, appFilterOptions, sectionOffersShowAll, sectionRemainingLabel, sectionToggleLabel,
  sectionVisibleApps, shelfKey, type AppShelfModel,
} from '../../../components/features/apps/app-catalogue-view'
import { searchResultsLabel } from '../../../components/features/apps/app-search'
import { appTrustBadge, appTrustOrigin, appTrustState, showsTrustBadgeOnCard } from '../../../components/features/apps/app-trust'
import { integrationPath } from '../../../components/features/apps/integrations-shelf'
import { CONNECTOR_ICONS, INTEGRATION_GLYPHS } from '../../../components/features/apps/integration-glyphs'
import { useAddAppForm } from '../../../components/features/apps/useAddAppForm'
import { useAppCatalogue } from '../../../components/features/apps/useAppCatalogue'
import { useIntegrationCards } from '../../../components/features/apps/useIntegrationCards'
import { AdminContent, useAdminList } from './AdminContent'

const tiers = ['integrations', 'all'] as const
type Catalogue = AdminScreen & AdminPublisher & { query: string; add: () => void }

export default function Apps({ publish }: AdminPublisher) {
  const { t } = useTranslation('apps')
  const [tier, select] = useTabParam('tier', tiers, 'integrations', { clears: ['filter'] })
  const [query, search] = useState('')
  const [revision, reset] = useState(0)
  const [custom, show] = useState(false)
  const open = useOpenRoute()
  const form = useAddAppForm(app => void open(appDetailHref(app) + '?connect=true'), () => show(false))
  const add = () => show(true)
  const title = appText('catalogue.title')
  const id = 'search-' + revision
  const items: AdminItem[] = [
    { kind: 'field', form: 'search', id, label: appText('catalogue.search'), value: query,
      placeholder: appText('catalogue.searchPlaceholder'), run: values => search(values[id] ?? '') },
  ]
  if (query) items.push({ id: 'clear', kind: 'button', label: appText('catalogue.clearSearch'),
    run: () => { search(''); reset(current => current + 1) } })
  items.push({ kind: 'tabs', id: 'tier', label: title, selected: tier, choices: [
    { id: 'integrations', label: t('page.integrations'), run: () => select('integrations') },
    { id: 'all', label: t('page.allApps'), run: () => select('all') },
  ] })
  if (tier === 'integrations') return <Verified title={title} items={items} publish={publish} query={query}
    browse={() => select('all')} />
  items.push({ id: 'add', kind: 'button', label: appText('catalogue.addCustom'), primary: true, run: add })
  let sheet: AdminSheet | undefined
  if (custom) {
    const body: AdminItem[] = [
      { id: 'help', kind: 'notice', label: appText('custom.description') },
      { id: 'url', kind: 'field', form: 'new', label: appText('custom.address'), required: true,
        placeholder: 'https://example.com/mcp', value: '', error: form.errors.fieldErrors.url },
      { id: 'name', kind: 'field', form: 'new', value: '', error: form.errors.fieldErrors.name,
        label: appText('custom.name') + ' (' + appText('custom.optional') + ')', placeholder: appText('custom.namePlaceholder') },
    ]
    if (form.errors.formError) body.push({ id: 'error', kind: 'notice', tone: 'danger', label: form.errors.formError })
    const busy = form.addCustomApp.isPending
    body.push({ id: 'discover', kind: 'submit', form: 'new', disabled: busy, primary: true,
      label: appText(busy ? 'custom.adding' : 'custom.addApp'),
      run: values => void form.submit(values.url ?? '', values.name ?? '') },
    { id: 'cancel', kind: 'button', label: appText('connect.cancel'), disabled: busy, run: form.close })
    sheet = { title: appText('custom.addApp'), items: body, close: form.close }
  }
  return <AllApps title={title} items={items} publish={publish} query={query} add={add} sheet={sheet} />
}

function useAppRow() {
  const open = useOpenRoute()
  return (app: AppSummaryRecord, prefix: string, provenance?: string | null): AdminItem => {
    const action = appCardAction(app)
    const href = appOpenHref(app)
    const status = appCardStatus(app)
    const trust = appTrustState(app)
    const badge = showsTrustBadgeOnCard(trust) ? appTrustBadge(trust, appTrustOrigin(app)) : null
    const destination = action.kind === 'link' || action.kind === 'open' ? action.href
      : action.kind === 'connect' ? appDetailHref(app) + '?connect=true' : null
    const choices = []
    if (destination && destination !== href && action.kind !== 'none' && action.kind !== 'disabled') {
      choices.push({ id: 'action', label: action.label, run: () => void open(destination) })
    }
    return { id: prefix + '-' + app.id, kind: 'row', label: app.displayName, avatar: true,
      portrait: app.iconUrl?.startsWith('/api/') ? app.iconUrl : undefined,
      detail: [app.shortDescription, provenance, appKindPill(app)?.label, badge?.label,
        status.kind === 'indicator' && status.description, action.kind === 'disabled' && action.title].filter(Boolean).join('\n'),
      meta: [appCategoryLabel(app), appCardMeta(app), status.kind !== 'none' && status.label].filter(Boolean).join(' · '),
      choices: choices.length ? choices : undefined, run: () => void open(href) }
  }
}

function Verified({ query, browse, ...screen }: AdminPublisher & AdminScreen & { query: string; browse: () => void }) {
  const open = useOpenRoute()
  const row = useAppRow()
  const { state } = useAdminList()
  const cards = useIntegrationCards(query)
  const term = useDebouncedValue(query, 150)
  const pages = useNessieApps(term)
  const items = [...screen.items]
  for (const card of cards) {
    // The service's own mark where it brings one, else the mark the web's shelf draws for it.
    const glyph = INTEGRATION_GLYPHS[card.slug]
    const portrait = CONNECTOR_ICONS[card.slug]
    const mark = portrait || glyph.kind !== 'brand' ? undefined : glyph.name
    items.push({ id: card.slug, kind: 'row', label: card.name, detail: card.description,
      meta: card.category + ' · ' + appText('integrations.verified'),
      ...(portrait ? { avatar: true, portrait } : {}), ...(mark ? { mark } : {}),
      run: () => void open(integrationPath(card.slug)) })
  }
  const first = pages.data?.pages[0]
  const apps = pages.data?.pages.flatMap(page => page.apps) ?? []
  const total = first ? nessieAppsTotal(first) : 0
  if (!first) items.push(...(state(pages, appText('integrations.moreAppsError')) ?? []))
  else if (total > 0 || (!cards.length && term.trim())) {
    items.push({ id: 'more', kind: 'row', label: appText('integrations.moreApps'),
      detail: appText('integrations.moreAppsCount', { count: total }) })
    if (!apps.length && !pages.isPlaceholderData) items.push({ id: 'empty', kind: 'empty',
      label: appText('integrations.moreAppsEmpty', { query: term.trim() }) })
    for (const app of apps) items.push(row(app, 'verified'))
    if (pages.isFetchNextPageError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: appText('integrations.moreAppsError') })
    if (pages.hasNextPage) items.push({ id: 'next', kind: 'button', disabled: pages.isFetchingNextPage,
      label: pages.isFetchingNextPage ? appText('catalogue.loading') : sectionRemainingLabel(apps.length, total),
      run: () => void pages.fetchNextPage() })
  }
  items.push({ id: 'browse', kind: 'button', label: appText('catalogue.browseAll'), run: browse })
  return <AdminContent {...screen} items={items} />
}

function AllApps({ query, add, ...screen }: Catalogue) {
  const model = useAppCatalogue(query)
  const { activeCategory, setActiveCategory, filter, setFilter, response, sections, shownFilter } = model
  const row = useAppRow()
  const { state } = useAdminList()
  const [expanded, expand] = useState<string | null>(null)
  const groups = model.flatInstalled ? [model.installedFlatShelf] : model.shelves
  const current = groups.find(group => model.flatInstalled || activeCategory || shelfKey(group) === expanded)
  const pages = useAppShelfPages({ category: current?.category ?? null, installed: shownFilter === 'installed',
    enabled: !model.searching && !!current && current.total > current.apps.length })
  const items = [...screen.items]
  items.push({ id: 'filter', kind: 'chips', label: appText('catalogue.filter'), selected: filter,
    choices: appFilterOptions(response ?? { installedCount: 0, totalCount: 0 }).map(({ value, label, count }) => ({
      id: value, label: label + ' (' + count + ')', run: () => { expand(null); setFilter(value) },
    })) })
  if (!model.searching || activeCategory) {
    const options = appCategoryOptions(sections)
    if (activeCategory && !options.some(entry => entry.value === activeCategory)) {
      options.push({ label: model.catalogue.data?.response.categories.find(c => c.category === activeCategory)?.label
        ?? appText('catalogue.filterCategory'), value: activeCategory })
    }
    items.push({ id: 'category', kind: 'select', label: appText('catalogue.filterCategory'),
      selected: activeCategory ?? ALL_CATEGORIES_VALUE, choices: options.map(({ label, value }) => ({
        id: value, label, run: () => { expand(null); setActiveCategory(value === ALL_CATEGORIES_VALUE ? null : value) },
      })) })
  }
  const shelf = (group: AppShelfModel) => {
    const key = shelfKey(group)
    const opened = group === current
    const paged = opened && group.total > group.apps.length
    const loaded = paged ? pages.data?.pages.flatMap(page => page.apps) ?? [] : []
    const cards = loaded.length ? loaded : sectionVisibleApps(group, 4, opened)
    items.push({ id: key, kind: 'row', label: group.label, meta: String(group.total) })
    for (const card of cards) items.push(row(card, key))
    if (paged && pages.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: appText('catalogue.loadShelfError', { category: group.label }) })
    if (paged && (pages.hasNextPage || !loaded.length)) items.push({ id: 'next', kind: 'button',
      label: pages.isFetching ? appText('catalogue.loading') : sectionRemainingLabel(cards.length, group.total),
      disabled: pages.isFetching,
        run: () => { if (loaded.length) void pages.fetchNextPage(); else void pages.refetch() } })
    if (!model.flatInstalled && !activeCategory && sectionOffersShowAll(group, 4)) {
      items.push({ id: key + '-expand', kind: 'button', label: sectionToggleLabel(group, opened),
        run: () => expand(opened ? null : key) })
    }
  }
  const pending = state(model.catalogue, appText('catalogue.loadError'))
  if (pending) items.push(...pending)
  else if (model.empty) {
    items.push({ id: 'empty', kind: 'empty', label: model.emptyModel.message })
    for (const action of model.emptyModel.actions) if (action.id === 'browse-all') {
      items.push({ id: 'browse', kind: 'button', label: action.label, run: () => setFilter('all') })
    }
  } else if (model.searching) {
    items.push({ id: 'results', kind: 'row', label: searchResultsLabel(model.matchTotal, model.shownQuery) })
    for (const result of model.results) items.push(row(result.app, 'result', result.provenance))
    if (model.truncation) items.push({ id: 'capped', kind: 'notice', label: model.truncation })
  } else {
    if (model.featured.length) items.push({ id: 'featured', kind: 'row', label: appText('app.featured') })
    for (const app of model.featured) items.push(row(app, 'featured'))
    for (const group of groups) shelf(group)
  }
  if (!pending && !model.empty) items.push({ id: 'custom', kind: 'button', label: appText('catalogue.addCustom'), run: add })
  return <AdminContent {...screen} items={items} />
}
