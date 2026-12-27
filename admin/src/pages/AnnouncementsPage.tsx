import { ApiClientError } from '@nessie/client-core'
import { usePageSizePreference } from '../facades/pagination/usePageSizePreference'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { BannerEditor } from '../components/features/announcements/BannerEditor'
import { NewsEditorDialog } from '../components/features/announcements/NewsEditorDialog'
import { TabBar } from '../components/primitives/TabBar'
import { DataTable } from '../components/shared/DataTable'
import { FormSuccess } from '../components/shared/FormActions'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { createListPageStore } from '../components/shared/list-page-state'
import { QueryState } from '../components/shared/QueryState'
import { SettingsPanel } from '../components/shared/SettingsPanel'
import { SuperAdminGate, useIsSuperAdmin } from '../components/shared/SuperAdminGate'
import { useOperatorAnnouncements } from '../facades/announcements/hooks'
import { useTabParam } from '../navigation/useTabParam'

const newsListStore = createListPageStore()

const TABS = ['strip', 'news'] as const
type AnnouncementsTab = (typeof TABS)[number]

export const AnnouncementsPage = () => {
  const { t } = useTranslation('announcements')
  const isSuperAdmin = useIsSuperAdmin()
  const query = useOperatorAnnouncements(isSuperAdmin)
  const [searchParams] = useSearchParams()
  const selectedId = searchParams.get('article')
  // Shared article links need no separate tab hint. Closing the editor keeps News selected.
  const [tab, setTab, , updateSearch] = useTabParam('tab', TABS, selectedId ? 'news' : 'strip', { clears: ['article'] })
  const setSelectedId = (id: string | null) => updateSearch((next) => {
    next.set('tab', 'news')
    if (id) next.set('article', id)
    else next.delete('article')
  })
  const [creating, setCreating] = useState(false)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  // A save refreshes the list even while the editor is uploading an image or accepting
  // the next edit. Keep that editor mounted through outages, never through a refusal.
  const error = query.error
  const temporary = error instanceof TypeError || (error instanceof ApiClientError
    && (error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500))
  const [mayRetainEditor, setMayRetainEditor] = useState(false)
  useEffect(() => {
    if (!isSuperAdmin || !temporary) setMayRetainEditor(isSuperAdmin && query.isSuccess)
  }, [isSuperAdmin, query.isSuccess, temporary])
  const showEditor = query.isSuccess || (mayRetainEditor && query.isRefetchError && temporary)
  const articles = query.data?.articles ?? []
  const [initialPage] = useState(newsListStore.load)
  const [pageSize, setPageSize] = usePageSizePreference('news')
  const [requestedPage, setRequestedPage] = useState(initialPage.page)
  const pageCount = Math.max(1, Math.ceil(articles.length / pageSize))
  // The article ID survives a refresh or a shared link. Its list position
  // depends on the reader's page size and may have changed since it was opened.
  const selectedIndex = tab === 'news' && selectedId ? articles.findIndex((article) => article.id === selectedId) : -1
  const selected = articles[selectedIndex] ?? null
  const page = selectedIndex >= 0 ? Math.floor(selectedIndex / pageSize) : Math.min(requestedPage, pageCount - 1)
  const pageArticles = articles.slice(page * pageSize, (page + 1) * pageSize)
  useEffect(() => {
    if (query.isSuccess) newsListStore.save({ page })
  }, [page, query.isSuccess])
  const closeEditor = () => {
    setRequestedPage(page)
    setCreating(false)
    setSelectedId(null)
  }
  const tabs = (
    <TabBar<AnnouncementsTab> ariaLabel={t('tabLabel')} items={[
      { label: t('stripTab'), value: 'strip' }, { label: t('newsTab'), value: 'news' },
    ]} onChange={setTab} value={tab} />
  )

  return (
    <SuperAdminGate>
      <SettingsPanel
        actions={tab === 'news' && !query.isPending && !query.isError ? [{
          id: 'new-article', label: t('newArticle'), primary: true, priority: 100,
          onSelect: () => { setSelectedId(null); setSavedMessage(null); setCreating(true) },
        }] : []}
        eyebrow={t('advanced')} tabs={tabs} title={t('title')}
        footer={tab === 'news' && !query.isPending && !query.isError ? <PaginationFooter
          canNext={page < pageCount - 1} canPrevious={page > 0}
          label={articles.length ? t('pageRange', {
            start: page * pageSize + 1, end: Math.min((page + 1) * pageSize, articles.length), count: articles.length,
          }) : t('noArticles')}
          onPageChange={setRequestedPage} onPageSizeChange={(size) => { setPageSize(size); setRequestedPage(0) }}
          page={page} pageCount={pageCount} pageSize={pageSize} /> : undefined}>
        <QueryState query={query} errorLabel={t('loadFailed')} loadingLabel={t('loading')}
          loadingVariant={tab === 'strip' ? 'detail' : 'list'}>
          {() => tab === 'news' ? (
            <div className="grid gap-4">
              <FormSuccess>{savedMessage}</FormSuccess>
              <DataTable
                columns={[
                  { key: 'title', header: t('header'), render: (article) => article.title },
                  { key: 'status', header: t('published'),
                    render: (article) => article.publishedAt ? t('published') : t('draft') },
                ]}
                empty={t('noArticles')} expandable={false} label={t('articles')}
                onRowClick={(article) => { setCreating(false); setSelectedId(article.id); setSavedMessage(null) }}
                rowActionLabel={() => t('editArticle')} rowKey={(article) => article.id} rows={pageArticles}
              />
            </div>
          ) : null}
        </QueryState>
        {showEditor && tab === 'strip' ? <BannerEditor banner={query.data?.banner ?? null} /> : null}
        {showEditor && tab === 'news' && (creating || selected) ? <NewsEditorDialog article={creating ? null : selected}
          key={creating ? 'new' : selected?.id}
          onClose={closeEditor}
          onCreated={(published) => {
            // The operator feed lists newly created articles first.
            setRequestedPage(0)
            setCreating(false)
            setSelectedId(null)
            setSavedMessage(published ? t('articleSaved') : t('draftSaved'))
          }}
          onDeleted={() => {
            closeEditor()
            setSavedMessage(null)
          }} /> : null}
      </SettingsPanel>
    </SuperAdminGate>
  )
}
