import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useOperatorAnnouncements, useSaveBanner, type Banner } from '../../../facades/announcements/hooks'
import { usePageSizePreference } from '../../../facades/pagination/usePageSizePreference'
import { useAutosave } from '../../../hooks/useAutosave'
import type { AdminItem, AdminPublisher, FormValues } from '../../../lib/native-admin-presentation'
import { useTabParam } from '../../../navigation/useTabParam'
import { AdminContent, useAdminList } from './AdminContent'
import { NewsArticleEditor } from './NewsArticleEditor'

const TABS = ['strip', 'news'] as const

export default function Announcements({ publish }: AdminPublisher) {
  const { t } = useTranslation('announcements')
  const { state, footer } = useAdminList()
  const query = useOperatorAnnouncements(true)
  const [tab, setTab, , updateSearch] = useTabParam('tab', TABS, 'strip', { clears: ['article'] })
  const [params] = useSearchParams()
  const [creating, create] = useState(false)
  const [saved, report] = useState<string>()
  const [pageSize, setPageSize] = usePageSizePreference('news')
  const [requestedPage, setPage] = useState(0)
  const select = (id?: string) => {
    if (params.get('article') !== (id ?? null)) updateSearch(next => {
      if (id) next.set('article', id)
      else next.delete('article')
    })
    create(false)
    report(undefined)
  }
  const title = t('title')
  const items: AdminItem[] = [{ kind: 'tabs', id: 'tabs', selected: tab, label: t('tabLabel'),
    choices: TABS.map(id => ({ id, label: t(id === 'news' ? 'newsTab' : 'stripTab'), run: () => setTab(id) })) }]
  const progress = state(query, t('loadFailed'))
  if (progress) return <AdminContent publish={publish} title={title} items={[...items, ...progress]} />
  if (tab === 'strip') return <Strip publish={publish} items={items} banner={query.data?.banner ?? null} />
  const articles = query.data?.articles ?? []
  const selected = articles.find(article => article.id === params.get('article'))
  const pageCount = Math.max(1, Math.ceil(articles.length / pageSize))
  const page = Math.min(requestedPage, pageCount - 1)
  const start = page * pageSize
  items.push({ id: 'new', kind: 'button', primary: true, label: t('newArticle'),
    run: () => { select(); create(true) } })
  if (saved) items.push({ id: 'saved', kind: 'notice', tone: 'success', label: saved })
  if (!articles.length) items.push({ id: 'empty', kind: 'empty', label: t('noArticles') })
  for (const article of articles.slice(start, start + pageSize)) {
    items.push({ id: article.id, kind: 'row', label: article.title,
      detail: article.publishedAt ? t('published') : t('draft'), run: () => select(article.id) })
  }
  items.push(...footer({ page, pageCount, pageSize, canNext: page + 1 < pageCount, canPrevious: page > 0,
    onPageChange: setPage, onPageSizeChange: size => { setPageSize(size); setPage(0) },
    label: t('pageRange', { start: start + 1, end: Math.min(start + pageSize, articles.length), count: articles.length }),
  }))
  if (creating || selected) return <NewsArticleEditor key={creating ? 'new' : selected?.id} items={items}
    publish={publish} article={creating ? undefined : selected} finish={published => {
      select()
      if (published !== undefined) report(t(published ? 'articleSaved' : 'draftSaved'))
    }} />
  return <AdminContent title={title} items={items} publish={publish} />
}

function Strip({ publish, items: tabs, banner }: AdminPublisher & { items: AdminItem[]; banner: Banner | null }) {
  const { t } = useTranslation('announcements')
  const { t: common } = useTranslation('common')
  const [draft, set] = useState({ text: banner?.text ?? '', link: banner?.linkUrl ?? '', active: !!banner?.active })
  const [touched, touch] = useState(false)
  const mutation = useSaveBanner()
  const save = useAutosave<typeof draft>(async ({ text, link, active }) => {
    if (!text.trim()) return false
    await mutation.mutateAsync({ text: text.trim(), linkUrl: link.trim() || null, active })
  })
  const change = (values: FormValues) => {
    const next = { text: values.text!, link: values.link!, active: draft.active }
    set(next)
    touch(true)
    save.saveAfterRest(next)
  }
  const missing = touched && !draft.text.trim()
  const items = [...tabs]
  const form = 'strip'
  items.push(
    { id: 'intro', kind: 'row', label: t('stripDescription') },
    { id: 'text', kind: 'field', label: t('stripText'), value: draft.text, required: true, limit: 240,
      error: missing ? t('stripTextRequired') : undefined, form, run: change },
    { id: 'link', kind: 'field', label: t('linkOptional'), detail: t('linkHelp'), value: draft.link, form, run: change },
    { id: 'active', kind: 'switchRow', label: t('showEveryone'), checked: draft.active, run: () => {
      touch(true)
      if (!draft.text.trim()) return
      const next = { ...draft, active: !draft.active }
      set(next)
      save.saveAfterRest(next)
      save.flush()
    } },
  )
  if (save.state === 'failed') items.push(
    { id: 'failure', kind: 'notice', label: t('stripSaveFailed'), tone: 'danger' },
    { id: 'retry', kind: 'button', label: common('retry'), run: save.retry })
  else if (!missing && save.state !== 'idle') items.push({ id: 'status', kind: 'notice',
    label: common(save.state === 'saved' ? 'autosave.saved' : 'autosave.saving') })
  return <AdminContent title={t('title')} publish={publish} items={items} />
}
