import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { TabBar } from '../components/primitives/TabBar'
import { DataTable } from '../components/shared/DataTable'
import { Dialog } from '../components/shared/Dialog'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { FormActions, FormError, FormSuccess } from '../components/shared/FormActions'
import { FormField } from '../components/shared/FormField'
import { Input, Textarea } from '../components/shared/FormControls'
import { Card } from '../components/shared/Card'
import { Section } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { createListPageStore } from '../components/shared/list-page-state'
import { SettingsPanel } from '../components/shared/SettingsPanel'
import { SuperAdminGate, useIsSuperAdmin } from '../components/shared/SuperAdminGate'
import {
  useDeleteArticle,
  useOperatorAnnouncements,
  useSaveArticle,
  useSaveBanner,
  useUploadNewsImage,
  type ArticleInput,
  type Banner,
  type NewsArticle,
} from '../facades/announcements/hooks'
import { useTabParam } from '../navigation/useTabParam'

const newsListStore = createListPageStore()

const TABS = ['strip', 'news'] as const
type AnnouncementsTab = (typeof TABS)[number]

const BannerEditor = ({ banner }: { banner: Banner | null }) => {
  const { t } = useTranslation('announcements')
  const [text, setText] = useState(banner?.text ?? '')
  const [linkUrl, setLinkUrl] = useState(banner?.linkUrl ?? '')
  const [active, setActive] = useState(banner?.active ?? false)
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({})
  const save = useSaveBanner()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFeedback({})
    try {
      await save.mutateAsync({ text, linkUrl: linkUrl.trim() || null, active })
      setFeedback({ success: t('stripSaved') })
    } catch {
      setFeedback({ error: t('stripSaveFailed') })
    }
  }

  return (
    <Section description={t('stripDescription')} title={t('stripTab')}>
      <Card className="grid max-w-2xl gap-4">
        <form className="grid min-w-0 gap-3" onSubmit={(event) => void submit(event)}>
          <FormField label={t('stripText')} required>
            <Input maxLength={240} onChange={(event) => setText(event.target.value)} value={text} />
          </FormField>
          <FormField help={t('linkHelp')} label={t('linkOptional')}>
            <Input onChange={(event) => setLinkUrl(event.target.value)} type="text" value={linkUrl} />
          </FormField>
          <label className="flex items-center gap-2 text-sm text-[color:var(--tx)]">
            <input checked={active} onChange={(event) => setActive(event.target.checked)} type="checkbox" />
            {t('showEveryone')}
          </label>
          <FormError>{feedback.error}</FormError>
          <FormSuccess>{feedback.success}</FormSuccess>
          <FormActions>
            <button className="admin-button admin-button-primary" disabled={save.isPending} type="submit">
              {save.isPending ? t('saving') : t('saveStrip')}
            </button>
          </FormActions>
        </form>
      </Card>
    </Section>
  )
}

const EMPTY_ARTICLE: ArticleInput = {
  title: '', body: '', imageUrl: null, youtubeUrl: null, published: false,
}

const NewsEditorDialog = ({
  article,
  onClose,
  onDeleted,
  onSaved,
  successMessage,
}: {
  article: NewsArticle | null
  onClose: () => void
  onDeleted: () => void
  onSaved: (id: string, published: boolean) => void
  successMessage: string | null
}) => {
  const { t } = useTranslation('announcements')
  const [currentId, setCurrentId] = useState(article?.id ?? null)
  const [draft, setDraft] = useState<ArticleInput>(() => article ? {
    title: article.title,
    body: article.body,
    imageUrl: article.imageUrl,
    youtubeUrl: article.youtubeUrl,
    published: article.publishedAt !== null,
  } : EMPTY_ARTICLE)
  const [feedback, setFeedback] = useState<{ error?: string }>({})
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [fileInputVersion, setFileInputVersion] = useState(0)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const save = useSaveArticle()
  const uploadImage = useUploadNewsImage()
  const remove = useDeleteArticle()
  const patch = (next: Partial<ArticleInput>) => setDraft((current) => ({ ...current, ...next }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFeedback({})
    try {
      let input = draft
      let uploadAfterCreate = imageFile
      if (currentId && imageFile) {
        const uploaded = await uploadImage.mutateAsync({ id: currentId, file: imageFile })
        input = { ...draft, imageUrl: uploaded.imageUrl }
        setDraft(input)
        setImageFile(null)
        setFileInputVersion((version) => version + 1)
        uploadAfterCreate = null
      }
      const publishAfterUpload = Boolean(uploadAfterCreate && input.published)
      const saved = await save.mutateAsync({
        id: currentId,
        input: publishAfterUpload ? { ...input, published: false } : input,
      })
      setCurrentId(saved.id)
      if (uploadAfterCreate) {
        const uploaded = await uploadImage.mutateAsync({ id: saved.id, file: uploadAfterCreate })
        const completedDraft = { ...input, imageUrl: uploaded.imageUrl }
        setDraft(completedDraft)
        setImageFile(null)
        setFileInputVersion((version) => version + 1)
        if (publishAfterUpload) {
          await save.mutateAsync({ id: saved.id, input: completedDraft })
        }
      }
      onSaved(saved.id, draft.published)
    } catch {
      setFeedback({ error: t('articleSaveFailed') })
    }
  }

  const deleteArticle = async () => {
    if (!currentId) return
    try {
      await remove.mutateAsync(currentId)
      setConfirmDelete(false)
      onDeleted()
    } catch {
      setConfirmDelete(false)
      setFeedback({ error: t('articleDeleteFailed') })
    }
  }

  const pending = save.isPending || uploadImage.isPending || remove.isPending
  return (
    <Dialog dismissDisabled={pending} onClose={onClose} open size="lg" title={currentId ? t('editArticle') : t('newArticle')}>
      <form className="grid min-w-0 gap-4" onSubmit={(event) => void submit(event)}>
        <FormField label={t('header')} required>
          <Input maxLength={180} onChange={(event) => patch({ title: event.target.value })}
            required value={draft.title} />
        </FormField>
        <FormField help={t('textHelp')} label={t('text')}>
          <Textarea onChange={(event) => patch({ body: event.target.value })}
            rows={9} value={draft.body} />
        </FormField>
        <FormField help={t('imageUrlHelp')} label={t('imageUrl')}>
          <Input onChange={(event) => patch({ imageUrl: event.target.value || null })}
            value={draft.imageUrl ?? ''} />
        </FormField>
        <FormField help={t('imageHelp')} label={t('imageFile')}>
          <Input accept="image/png,image/jpeg,image/webp,image/gif" key={fileInputVersion}
            onChange={(event) => {
              const file = event.target.files?.[0] ?? null
              if (file && file.size > 5 * 1024 * 1024) {
                setImageFile(null)
                setFeedback({ error: t('imageTooLarge') })
                event.target.value = ''
                return
              }
              setImageFile(file)
            }} type="file" />
        </FormField>
        <FormField help={t('youtubeHelp')} label={t('youtube')}>
          <Input onChange={(event) => patch({ youtubeUrl: event.target.value || null })}
            value={draft.youtubeUrl ?? ''} />
        </FormField>
        <label className="flex items-center gap-2 text-sm text-[color:var(--tx)]">
          <input checked={draft.published} onChange={(event) => patch({ published: event.target.checked })}
            type="checkbox" />
          {t('published')}
        </label>
        <FormError>{feedback.error}</FormError>
        <FormSuccess>{successMessage}</FormSuccess>
        <FormActions destructive={currentId ? (
          <button className="admin-button admin-button-danger" onClick={() => setConfirmDelete(true)} disabled={pending}
            type="button">{t('delete')}</button>
        ) : undefined}>
          <button className="admin-button admin-button-primary"
            disabled={pending} type="submit">
            {save.isPending || uploadImage.isPending ? t('saving') : t('saveArticle')}
          </button>
        </FormActions>
      </form>
      <ConfirmDialog
        body={t('deleteBody')}
        confirmLabel={t('deleteConfirm')}
        destructive
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void deleteArticle()}
        open={confirmDelete}
        pending={remove.isPending}
        title={t('deleteTitle')}
      />
    </Dialog>
  )
}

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
  const [pageSize, setPageSize] = useState(initialPage.pageSize)
  const [requestedPage, setRequestedPage] = useState(initialPage.page)
  const pageCount = Math.max(1, Math.ceil(articles.length / pageSize))
  const page = Math.min(requestedPage, pageCount - 1)
  const pageArticles = articles.slice(page * pageSize, (page + 1) * pageSize)
  useEffect(() => { newsListStore.save({ page, pageSize }) }, [page, pageSize])
  const selected = articles.find((article) => article.id === selectedId) ?? null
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
        {query.isPending ? <p>{t('loading')}</p>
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
                  onClose={() => { setCreating(false); setSelectedId(null) }}
                  onSaved={(_id, published) => {
                    setCreating(false)
                    setSelectedId(null)
                    setSavedMessage(published ? t('articleSaved') : t('draftSaved'))
                  }}
                  onDeleted={() => {
                    setCreating(false)
                    setSelectedId(null)
                    setSavedMessage(null)
                  }} successMessage={null} /> : null}
              </div>
            )}
      </SettingsPanel>
    </SuperAdminGate>
  )
}
