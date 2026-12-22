import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useDeleteArticle, useSaveArticle, type ArticleInput, type NewsArticle,
} from '../../../facades/announcements/hooks'
import { announcementKeys } from '../../../facades/announcements/keys'
import { useAutosave } from '../../../hooks/useAutosave'
import type { AdminItem, AdminPublisher, FormValues } from '../../../lib/native-admin-presentation'
import { EMPTY_ARTICLE, inputOf } from '../../../components/features/announcements/article-input'
import { AdminContent } from './AdminContent'

type Props = AdminPublisher & {
  items: AdminItem[]
  article?: NewsArticle
  finish: (published?: boolean) => void
}

export function NewsArticleEditor({ article, items, finish, publish }: Props) {
  const { t } = useTranslation('announcements')
  const { t: common } = useTranslation('common')
  const [draft, set] = useState(() => article ? inputOf(article) : EMPTY_ARTICLE)
  const [confirm, ask] = useState(false)
  const [failure, fail] = useState<string>()
  const [missing, requireTitle] = useState(false)
  const latest = useRef(draft)
  const [dirty, changed] = useState(false)
  const [invalid, reject] = useState(false)
  const [picked, pick] = useState(false)
  const [uploaded, markUploaded] = useState(0)
  const [createdId, retain] = useState<string>()
  const [attempt, upload] = useState<string>()
  const [creating, lock] = useState(false)
  const cache = useQueryClient()
  const mutation = useSaveArticle()
  const remove = useDeleteArticle()
  const autosave = useAutosave<ArticleInput>(async input => {
    if (!article || !input.title.trim()) return false
    await mutation.mutateAsync({ id: article.id, input })
    if (JSON.stringify(input) === JSON.stringify(latest.current)) changed(false)
  })
  const id = article?.id ?? createdId
  const busy = creating || !!attempt || remove.isPending
  const close = () => {
    if (busy) return
    if (confirm) ask(false)
    else finish()
  }
  const change = (next: ArticleInput, immediate = false) => {
    set(next)
    fail(undefined)
    requireTitle(!next.title.trim())
    if (!article) return
    latest.current = next
    changed(true)
    autosave.saveAfterRest(next)
    if (immediate) autosave.flush()
  }
  const urlField = 'imageUrl-' + uploaded
  const from = (values: FormValues): ArticleInput => ({
    title: values.header!, body: values.body!, imageUrl: values[urlField] || null,
    youtubeUrl: values.youtube || null, published: values.published === 'true',
  })
  const create = async (values: FormValues) => {
    if (article || busy || invalid) return
    const input = from(values)
    set(input)
    if (!input.title.trim()) { requireTitle(true); return }
    lock(true)
    fail(undefined)
    try {
      // Keep the draft id across failed uploads and failed publish requests.
      const saved = await mutation.mutateAsync({
        id: createdId ?? null, input: picked ? { ...input, published: false } : input,
      })
      if (!picked) return finish(input.published)
      retain(saved.id)
      upload(crypto.randomUUID())
    } catch {
      fail(t('articleSaveFailed'))
    } finally {
      lock(false)
    }
  }
  const receipt = async (result: unknown) => {
    if (!result || typeof result !== 'object') return
    if (!attempt) {
      if (busy || !('picked' in result) || typeof result.picked !== 'boolean') return
      reject(!result.picked)
      if (!result.picked) { pick(false); return }
      pick(true)
      fail(undefined)
      if (article) upload(crypto.randomUUID())
      return
    }
    if (!id || !('attempt' in result) || result.attempt !== attempt) return
    upload(undefined)
    if (!('imageUrl' in result) || result.imageUrl !== '/api/news/' + id + '/image') {
      fail(t('articleSaveFailed'))
      return
    }
    const next = { ...draft, imageUrl: String(result.imageUrl) }
    set(next)
    pick(false)
    markUploaded(value => value + 1)
    for (const queryKey of [announcementKeys.operator, announcementKeys.news]) {
      void cache.invalidateQueries({ queryKey })
    }
    if (article) return
    lock(true)
    try {
      if (next.published) await mutation.mutateAsync({ id, input: next })
      finish(next.published)
    } catch {
      fail(t('articleSaveFailed'))
    } finally {
      lock(false)
    }
  }
  const erase = async () => {
    if (!article || busy) return
    try {
      await remove.mutateAsync(article.id)
      finish()
    } catch {
      ask(false)
      fail(t('articleDeleteFailed'))
    }
  }
  const controls: AdminItem[] = []
  const base = { form: 'article', disabled: busy, run: (values: FormValues) => change(from(values)) }
  if (confirm) {
    controls.push(
      { id: 'warning', kind: 'notice', tone: 'warning', label: t('deleteBody') },
      { id: 'confirm', kind: 'button', danger: true, primary: true, disabled: busy,
        label: t('deleteConfirm'), run: () => void erase() },
      { id: 'cancel', kind: 'button', label: common('cancel'), disabled: busy, run: close })
  } else {
    controls.push(
      { ...base, id: 'header', kind: 'field', label: t('header'), required: true, value: draft.title, limit: 180,
        error: missing ? common('required') : undefined },
      { ...base, id: 'body', kind: 'area', label: t('text'), detail: t('textHelp'), value: draft.body },
      { ...base, id: urlField, kind: 'field', label: t('imageUrl'), detail: t('imageUrlHelp'),
        value: draft.imageUrl ?? '' },
      { id: 'image-' + uploaded, kind: 'newsImage', label: t('imageFile'), detail: t('imageHelp'),
        disabled: busy || dirty, error: t('imageTooLarge'), fileId: id, selected: attempt, run: receipt },
      { ...base, id: 'youtube', kind: 'field', label: t('youtube'), detail: t('youtubeHelp'),
        value: draft.youtubeUrl ?? '' },
      { ...base, id: 'published', kind: 'toggle', label: t('published'), value: String(draft.published),
        run: values => change(from(values), true) })
    if (failure) controls.push({ id: 'failure', kind: 'notice', tone: 'danger', label: failure })
    if (article) {
      if (autosave.state === 'failed') controls.push(
        { id: 'save-failed', kind: 'notice', tone: 'danger', label: t('articleSaveFailed') },
        { id: 'retry', kind: 'button', label: common('retry'), run: autosave.retry })
      else if (busy || autosave.state === 'saving' || (autosave.state === 'saved' && !dirty)) {
        controls.push({ id: 'status', kind: 'notice',
          label: common(busy || dirty ? 'autosave.saving' : 'autosave.saved') })
      }
      if (picked && !attempt) controls.push({ id: 'retry-image', kind: 'button', label: common('retry'),
        disabled: dirty || busy, run: () => upload(crypto.randomUUID()) })
      controls.push({ id: 'delete', kind: 'button', label: t('delete'), danger: true,
        disabled: busy || autosave.state === 'saving', run: () => { autosave.flush(); ask(true) } })
    } else {
      controls.push({ id: 'create', kind: 'submit', primary: true, form: 'article', disabled: busy || invalid,
        label: t(busy ? 'creating' : 'createArticle'), run: values => void create(values) })
    }
    controls.push({ id: 'close', kind: 'button', label: t('close'), run: close, disabled: busy })
  }
  const title = confirm ? t('deleteTitle') : article ? t('editArticle') : t('newArticle')
  return <AdminContent title={t('title')} publish={publish} items={items} sheet={{ title, items: controls, close }} />
}
