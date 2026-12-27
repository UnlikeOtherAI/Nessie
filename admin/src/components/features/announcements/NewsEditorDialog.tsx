import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useDeleteArticle,
  useSaveArticle,
  useUploadNewsImage,
  type ArticleInput,
  type NewsArticle,
} from '../../../facades/announcements/hooks'
import { claimError } from '../../../lib/claimed-errors'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { SwitchRow } from '../../shared/SwitchRow'

import { EMPTY_ARTICLE, inputOf } from './article-input'
import { useAnnouncementAutosave } from './useAnnouncementAutosave'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024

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
  const [error, setError] = useState<string | null>(null)
  const [imageError, setImageError] = useState<string>()
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [fileInputVersion, setFileInputVersion] = useState(0)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [creating, setCreating] = useState(false)
  // Creating a draft, attaching the file and publishing are separate requests.
  // An attachment or publication failure must resume on the same draft.
  const createdId = useRef<string | null>(null)
  const [titleError, setTitleError] = useState<string | undefined>()
  const save = useSaveArticle()
  const uploadImage = useUploadNewsImage()
  const remove = useDeleteArticle()
  const id = article?.id ?? null
  const busy = creating || uploadImage.isPending || remove.isPending
  const editingWithoutTitle = Boolean(id && !draft.title.trim())

  const autosave = useAnnouncementAutosave(draft, (input) => save.mutateAsync({ id, input }), (input) => {
    setDraft(input)
    setTitleError(undefined)
  })
  const patch = (next: Partial<ArticleInput>) => setDraft((current) => ({ ...current, ...next }))
  const validTitle = () => {
    const valid = Boolean(draft.title.trim())
    setTitleError(valid ? undefined : commonT('required'))
    return valid
  }
  /** Sends the whole article as it now stands, when it is one that exists and something changed. */
  const commit = (next: ArticleInput = draft) => {
    if (id && validTitle()) autosave.save(next)
  }
  const leave = { onBlur: () => commit() }

  const pickImage = (file: File | null) => {
    setError(null)
    if (file && file.size > MAX_IMAGE_BYTES) {
      setImageFile(file)
      setImageError(t('imageTooLarge'))
      return
    }
    setImageFile(id ? null : file)
    setImageError(undefined)
    if (!id || !file) return
    // A picked image is the change: it is uploaded, and the article then points at it.
    uploadImage.mutateAsync({ id, file }).then((uploaded) => {
      const next = { ...draft, imageUrl: uploaded.imageUrl }
      setDraft(next)
      setFileInputVersion((version) => version + 1)
      commit(next)
    }, (cause) => {
      claimError(cause)
      setFileInputVersion((version) => version + 1)
      setImageError(t('articleSaveFailed'))
    })
  }

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (id || creating || !validTitle() || imageError) return
    setCreating(true)
    setError(null)
    try {
      // An article with an image is published once the image is on it, never before.
      const publishAfterUpload = Boolean(imageFile && draft.published)
      const created = await save.mutateAsync({
        id: createdId.current,
        input: publishAfterUpload ? { ...draft, published: false } : draft,
      })
      if (imageFile) {
        createdId.current = created.id
        const uploaded = await uploadImage.mutateAsync({ id: created.id, file: imageFile })
        patch({ imageUrl: uploaded.imageUrl })
        setImageFile(null)
        setFileInputVersion((version) => version + 1)
        if (publishAfterUpload) {
          await save.mutateAsync({ id: created.id, input: { ...draft, imageUrl: uploaded.imageUrl } })
        }
      }
      onCreated(draft.published)
    } catch (cause) {
      claimError(cause)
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
    } catch (cause) {
      claimError(cause)
      setConfirmDelete(false)
      setError(t('articleDeleteFailed'))
    }
  }

  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open size="lg"
      title={id ? t('editArticle') : t('newArticle')}>
      <form className="grid min-w-0 gap-4" noValidate onSubmit={(event) => void create(event)}>
        <FormField error={titleError} label={t('header')} required>
          <Input disabled={busy} maxLength={180} onChange={(event) => patch({ title: event.target.value })}
            onInput={() => setTitleError(undefined)} value={draft.title} {...leave} />
        </FormField>
        <FormField help={t('textHelp')} label={t('text')}>
          <Textarea disabled={busy} onChange={(event) => patch({ body: event.target.value })}
            rows={9} value={draft.body} {...leave} />
        </FormField>
        <FormField help={t('imageUrlHelp')} label={t('imageUrl')}>
          <Input disabled={busy} onChange={(event) => patch({ imageUrl: event.target.value || null })}
            value={draft.imageUrl ?? ''} {...leave} />
        </FormField>
        <FormField error={imageError} help={t('imageHelp')} label={t('imageFile')}>
          <Input accept="image/png,image/jpeg,image/webp,image/gif" disabled={busy || editingWithoutTitle}
            key={fileInputVersion} onChange={(event) => pickImage(event.target.files?.[0] ?? null)} type="file" />
          {imageError && imageFile ? (
            <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
              onClick={() => { pickImage(null); setFileInputVersion((version) => version + 1) }} type="button">
              {commonT('removeNamed', { name: imageFile.name })}
            </button>
          ) : null}
        </FormField>
        <FormField help={t('youtubeHelp')} label={t('youtube')}>
          <Input disabled={busy} onChange={(event) => patch({ youtubeUrl: event.target.value || null })}
            value={draft.youtubeUrl ?? ''} {...leave} />
        </FormField>
        <SwitchRow checked={draft.published} disabled={busy || editingWithoutTitle}
          label={t('published')} onChange={(published) => {
            const next = { ...draft, published }
            setDraft(next)
            commit(next)
          }} />
        <FormError>{error}</FormError>
        {id ? (
          <>
            <SaveStatus error={t('articleSaveFailed')} onRetry={autosave.retry}
              state={uploadImage.isPending ? 'saving' : autosave.state} />
            <FormActions destructive={
              <button className="admin-button admin-button-danger" disabled={busy}
                onClick={() => { setError(null); setConfirmDelete(true) }} type="button">{t('delete')}</button>
            }>
              <button className="admin-button admin-button-secondary" disabled={busy} onClick={onClose} type="button">{t('close')}</button>
            </FormActions>
          </>
        ) : (
          <FormActions>
            <button className="admin-button admin-button-primary" disabled={creating || Boolean(imageError)}
              type="submit">
              {creating ? t('creating') : t('createArticle')}
            </button>
          </FormActions>
        )}
      </form>
      <ConfirmDialog
        blocking
        body={t('deleteBody')}
        cancelLabel={commonT('cancel')}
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
