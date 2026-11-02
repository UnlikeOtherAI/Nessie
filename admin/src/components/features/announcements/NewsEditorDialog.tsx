import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useDeleteArticle,
  useSaveArticle,
  useUploadNewsImage,
  type ArticleInput,
  type NewsArticle,
} from '../../../facades/announcements/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { SwitchRow } from '../../shared/SwitchRow'

const EMPTY_ARTICLE: ArticleInput = {
  title: '', body: '', imageUrl: null, youtubeUrl: null, published: false,
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024

const inputOf = (article: NewsArticle): ArticleInput => ({
  title: article.title,
  body: article.body,
  imageUrl: article.imageUrl,
  youtubeUrl: article.youtubeUrl,
  published: article.publishedAt !== null,
})

/**
 * One news article. An article that exists saves as it changes
 * (docs/standards/design-system.md → "Settings save as they change"): its
 * header, text and links when they are left, an image when it is picked, and
 * Published when it is pressed — the whole article each time — and the
 * dialog only closes. A new article does not exist until **Create article**,
 * which sends any picked image after it and publishes once that lands.
 */
export const NewsEditorDialog = ({ article, onClose, onCreated, onDeleted }: {
  article: NewsArticle | null
  onClose: () => void
  onCreated: (published: boolean) => void
  onDeleted: () => void
}) => {
  const { t } = useTranslation('announcements')
  const { t: commonT } = useTranslation('common')
  const [draft, setDraft] = useState<ArticleInput>(() => article ? inputOf(article) : EMPTY_ARTICLE)
  // The article as last written, so a field left unchanged sends nothing.
  const [stored, setStored] = useState<ArticleInput>(() => article ? inputOf(article) : EMPTY_ARTICLE)
  const [error, setError] = useState<string | null>(null)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [fileInputVersion, setFileInputVersion] = useState(0)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [creating, setCreating] = useState(false)
  const [titleError, setTitleError] = useState<string | undefined>()
  const save = useSaveArticle()
  const uploadImage = useUploadNewsImage()
  const remove = useDeleteArticle()
  const id = article?.id ?? null

  const autosave = useAutosave<{ input: ArticleInput }>(async (patch) => {
    await save.mutateAsync({ id, input: patch.input })
    setStored(patch.input)
  }, () => {
    setError(t('articleSaveFailed'))
    // Refused: the fields go back to the article as it is stored.
    setDraft(stored)
  })
  const patch = (next: Partial<ArticleInput>) => setDraft((current) => ({ ...current, ...next }))
  /** Sends the whole article as it now stands, when it is one that exists and something changed. */
  const commit = (next: ArticleInput = draft) => {
    if (!id || !next.title.trim()) return
    if (JSON.stringify(next) === JSON.stringify(stored) && autosave.state !== 'failed') return
    setError(null)
    autosave.save({ input: next })
  }
  const leave = { onBlur: () => commit() }

  const pickImage = (file: File | null) => {
    if (file && file.size > MAX_IMAGE_BYTES) {
      setImageFile(null)
      setError(t('imageTooLarge'))
      setFileInputVersion((version) => version + 1)
      return
    }
    setError(null)
    if (!id || !file) {
      setImageFile(file)
      return
    }
    // A picked image is the change: it is uploaded, and the article then points at it.
    uploadImage.mutateAsync({ id, file }).then((uploaded) => {
      const next = { ...draft, imageUrl: uploaded.imageUrl }
      setDraft(next)
      setFileInputVersion((version) => version + 1)
      commit(next)
    }, () => setError(t('articleSaveFailed')))
  }

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (id || creating) return
    if (!draft.title.trim()) {
      setTitleError(commonT('required'))
      return
    }
    setTitleError(undefined)
    setCreating(true)
    setError(null)
    try {
      // An article with an image is published once the image is on it, never before.
      const publishAfterUpload = Boolean(imageFile && draft.published)
      const created = await save.mutateAsync({
        id: null,
        input: publishAfterUpload ? { ...draft, published: false } : draft,
      })
      if (imageFile) {
        const uploaded = await uploadImage.mutateAsync({ id: created.id, file: imageFile })
        if (publishAfterUpload) {
          await save.mutateAsync({ id: created.id, input: { ...draft, imageUrl: uploaded.imageUrl } })
        }
      }
      onCreated(draft.published)
    } catch {
      setError(t('articleSaveFailed'))
      setCreating(false)
    }
  }

  const deleteArticle = async () => {
    if (!id) return
    try {
      await remove.mutateAsync(id)
      setConfirmDelete(false)
      onDeleted()
    } catch {
      setConfirmDelete(false)
      setError(t('articleDeleteFailed'))
    }
  }

  return (
    <Dialog dismissDisabled={creating || remove.isPending} onClose={onClose} open size="lg"
      title={id ? t('editArticle') : t('newArticle')}>
      <form className="grid min-w-0 gap-4" noValidate onSubmit={(event) => void create(event)}>
        <FormField error={titleError} label={t('header')} required>
          <Input maxLength={180} onChange={(event) => patch({ title: event.target.value })}
            onInput={() => setTitleError(undefined)} value={draft.title} {...leave} />
        </FormField>
        <FormField help={t('textHelp')} label={t('text')}>
          <Textarea onChange={(event) => patch({ body: event.target.value })}
            rows={9} value={draft.body} {...leave} />
        </FormField>
        <FormField help={t('imageUrlHelp')} label={t('imageUrl')}>
          <Input onChange={(event) => patch({ imageUrl: event.target.value || null })}
            value={draft.imageUrl ?? ''} {...leave} />
        </FormField>
        <FormField help={t('imageHelp')} label={t('imageFile')}>
          <Input accept="image/png,image/jpeg,image/webp,image/gif" disabled={uploadImage.isPending}
            key={fileInputVersion} onChange={(event) => pickImage(event.target.files?.[0] ?? null)} type="file" />
        </FormField>
        <FormField help={t('youtubeHelp')} label={t('youtube')}>
          <Input onChange={(event) => patch({ youtubeUrl: event.target.value || null })}
            value={draft.youtubeUrl ?? ''} {...leave} />
        </FormField>
        <SwitchRow checked={draft.published} label={t('published')} onChange={(published) => {
          const next = { ...draft, published }
          setDraft(next)
          commit(next)
        }} />
        {id ? (
          <>
            <SaveStatus error={error} onRetry={autosave.retry} state={uploadImage.isPending ? 'saving' : autosave.state} />
            <FormActions destructive={
              <button className="admin-button admin-button-danger" disabled={remove.isPending}
                onClick={() => setConfirmDelete(true)} type="button">{t('delete')}</button>
            }>
              <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('close')}</button>
            </FormActions>
          </>
        ) : (
          <>
            <FormError>{error}</FormError>
            <FormActions>
              <button className="admin-button admin-button-primary" disabled={creating}
                type="submit">
                {creating ? t('creating') : t('createArticle')}
              </button>
            </FormActions>
          </>
        )}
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
