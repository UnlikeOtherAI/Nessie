import { Skeleton } from '../components/primitives/Skeleton'
import { usePageSizePreference } from '../facades/pagination/usePageSizePreference'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { BannerEditor } from '../components/features/announcements/BannerEditor'
import { NewsEditorDialog } from '../components/features/announcements/NewsEditorDialog'
import { TabBar } from '../components/primitives/TabBar'
import { DataTable } from '../components/shared/DataTable'
import { FormSuccess } from '../components/shared/FormActions'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { createListPageStore } from '../components/shared/list-page-state'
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
  const [tab, setTab] = useTabParam('tab', TABS, 'strip', { clears: ['article'] })
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const selectedId = searchParams.get('article')
  const setSelectedId = (id: string | null) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (id) next.set('article', id)
      else next.delete('article')
      return next
    }, { replace: true, state: location.state })
  }
  const [creating, setCreating] = useState(false)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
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
        {query.isPending ? <Skeleton label={t('loading')} variant={tab === 'strip' ? 'detail' : 'list'} />
          : query.isError ? <p role="alert">{t('loadFailed')}</p>
            : tab === 'strip' ? (
              <BannerEditor banner={query.data?.banner ?? null} />
            ) : (
              <div className="grid gap-4">
                <FormSuccess>{savedMessage}</FormSuccess>
                <DataTable
                  columns={[
                    { key: 'title', header: t('header'), render: (article) => article.title },
                    { key: 'status', header: t('published'), render: (article) => article.publishedAt ? t('published') : t('draft') },
                  ]}
                  empty={t('noArticles')} expandable={false} label={t('articles')}
                  onRowClick={(article) => { setCreating(false); setSelectedId(article.id); setSavedMessage(null) }}
                  rowActionLabel={() => t('editArticle')} rowKey={(article) => article.id} rows={pageArticles}
                />
                {creating || selected ? <NewsEditorDialog article={creating ? null : selected}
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
              </div>
            )}
      </SettingsPanel>
    </SuperAdminGate>
  )
}
