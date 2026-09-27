import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { TabBar } from '../components/primitives/TabBar'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { FormActions, FormError, FormSuccess } from '../components/shared/FormActions'
import { FormField } from '../components/shared/FormField'
import { Input, Textarea } from '../components/shared/FormControls'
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
    <form className="grid max-w-2xl gap-5" onSubmit={(event) => void submit(event)}>
      <p className="text-sm text-[color:var(--tx2)]">
        {t('stripDescription')}
      </p>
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
  )
}

const EMPTY_ARTICLE: ArticleInput = {
  title: '', body: '', imageUrl: null, youtubeUrl: null, published: false,
}

const NewsEditor = ({
  article,
  onDeleted,
  onSaved,
  successMessage,
}: {
  article: NewsArticle | null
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

  return (
    <>
      <form className="grid min-w-0 gap-4" onSubmit={(event) => void submit(event)}>
        <h2 className="text-lg font-semibold text-[color:var(--tx)]">
          {currentId ? t('editArticle') : t('newArticle')}
        </h2>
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
          <button className="admin-button admin-button-danger" onClick={() => setConfirmDelete(true)}
            type="button">{t('delete')}</button>
        ) : undefined}>
          <button className="admin-button admin-button-primary"
            disabled={save.isPending || uploadImage.isPending} type="submit">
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
    </>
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
  const [newArticleVersion, setNewArticleVersion] = useState(0)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const articles = query.data?.articles ?? []
  const selected = articles.find((article) => article.id === selectedId) ?? null
  const tabs = (
    <TabBar<AnnouncementsTab> ariaLabel={t('tabLabel')} items={[
      { label: t('stripTab'), value: 'strip' }, { label: t('newsTab'), value: 'news' },
    ]} onChange={setTab} value={tab} />
  )

  return (
    <SuperAdminGate>
      <SettingsPanel eyebrow={t('advanced')} tabs={tabs} title={t('title')}>
        {query.isPending ? <p>{t('loading')}</p>
          : query.isError ? <p role="alert">{t('loadFailed')}</p>
            : tab === 'strip' ? (
              <BannerEditor banner={query.data?.banner ?? null} />
            ) : (
              <div className="grid gap-6 lg:grid-cols-[minmax(180px,0.7fr)_minmax(0,1.3fr)]">
                <div className="min-w-0">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className="font-semibold text-[color:var(--tx)]">{t('articles')}</h2>
                    <button className="admin-button admin-button-secondary admin-button-compact"
                      onClick={() => {
                        setSelectedId(null)
                        setSavedMessage(null)
                        setNewArticleVersion((version) => version + 1)
                      }} type="button">{t('newArticle')}</button>
                  </div>
                  {articles.length === 0 ? <p className="text-sm text-[color:var(--tx3)]">{t('noArticles')}</p> : (
                    <ul className="divide-y divide-[color:var(--sep)]">
                      {articles.map((article) => (
                        <li key={article.id}>
                          <button aria-current={selectedId === article.id ? 'true' : undefined}
                            className="w-full py-3 text-left hover:text-[color:var(--accent)]"
                            onClick={() => {
                              setSelectedId(article.id)
                              setSavedMessage(null)
                            }} type="button">
                            <span className="block font-medium">{article.title}</span>
                            <span className="text-xs text-[color:var(--tx3)]">
                              {article.publishedAt ? t('published') : t('draft')}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="min-w-0 border-t border-[color:var(--sep)] pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                  <NewsEditor article={selected} key={selected?.id ?? `new-${newArticleVersion}`}
                    onSaved={(id, published) => {
                      setSelectedId(id)
                      setSavedMessage(published ? t('articleSaved') : t('draftSaved'))
                    }}
                    onDeleted={() => {
                      setSelectedId(null)
                      setSavedMessage(null)
                      setNewArticleVersion((version) => version + 1)
                    }} successMessage={savedMessage} />
                </div>
              </div>
            )}
      </SettingsPanel>
    </SuperAdminGate>
  )
}
